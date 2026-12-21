import { prisma } from '@/lib/db';
import { createTransport } from 'nodemailer';
import { mailConfig } from '@/lib/mail';
import { backupNotificationEmail } from '@/lib/email-templates';

export type NotificationKind = 'backupFailed' | 'recoverySucceeded' | 'staleBackup';
export type NotificationPreferences = { email: string; backupFailed: boolean; recoverySucceeded: boolean; staleBackup: boolean };

export function notificationsEnabled() { return process.env.RIVET_NOTIFICATIONS_ENABLED === 'true'; }

export const notificationMailConfig = mailConfig;

export async function verifiedNotificationEmail(userId: string, accessToken?: string): Promise<string | null> {
  const users = await prisma.$queryRaw<{ email: string | null }[]>`SELECT "email" FROM "User" WHERE "id" = ${userId}`;
  if (users[0]?.email) return users[0].email;
  if (!accessToken) return null;
  const response = await fetch('https://api.github.com/user/emails', { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) return null;
  const emails: unknown = await response.json();
  if (!Array.isArray(emails)) return null;
  const primary = emails.find((entry: any) => entry.primary === true && entry.verified === true && typeof entry.email === 'string');
  return primary?.email?.trim().toLowerCase() || null;
}

export async function notificationPreferences(userId: string) {
  const rows = await prisma.$queryRaw<NotificationPreferences[]>`SELECT "email", "backupFailed", "recoverySucceeded", "staleBackup" FROM "NotificationPreference" WHERE "userId" = ${userId}`;
  return rows[0] || null;
}

// Events are unique per job or per repository/week. An event is only recorded
// if the recipient explicitly opted in at the time it happened.
export async function queueNotification(id: string, userId: string, kind: NotificationKind, repository: string | null) {
  if (!notificationsEnabled()) return;
  await prisma.$executeRaw`INSERT INTO "NotificationEvent" ("id", "userId", "kind", "repository")
    SELECT ${id}, p."userId", ${kind}, ${repository} FROM "NotificationPreference" p
    WHERE p."userId" = ${userId} AND ((${kind} = 'backupFailed' AND p."backupFailed") OR (${kind} = 'recoverySucceeded' AND p."recoverySucceeded") OR (${kind} = 'staleBackup' AND p."staleBackup"))
    ON CONFLICT ("id") DO NOTHING`;
}

export async function queueStaleNotifications() {
  // createdAt on completed/unchanged jobs is a conservative start time for the
  // latest verified backup. An unchanged job counts as a fresh verification.
  await prisma.$executeRaw`INSERT INTO "NotificationEvent" ("id", "userId", "kind", "repository")
    SELECT 'stale:' || r."id" || ':' || to_char(NOW() AT TIME ZONE 'UTC', 'IYYY-IW'), r."userId", 'staleBackup', r."fullName"
    FROM "Repository" r JOIN "NotificationPreference" p ON p."userId" = r."userId" AND p."staleBackup" = TRUE
    WHERE r."isBackedUp" = TRUE AND r."isPrivate" = FALSE
      AND NOT EXISTS (SELECT 1 FROM "NotificationEvent" e WHERE e."userId" = r."userId" AND e."repository" = r."fullName" AND e."kind" = 'staleBackup' AND e."sentAt" IS NULL)
      AND (SELECT MAX(w."createdAt") FROM "WorkerDispatch" w WHERE w."userId" = r."userId" AND w."kind" = 'backup' AND w."repository" = lower(r."githubRepoId") AND w."state" IN ('completed', 'unchanged')) < NOW() - INTERVAL '30 days'
    ON CONFLICT ("id") DO NOTHING`;
}

type ClaimedEvent = { id: string; userId: string; kind: NotificationKind; repository: string | null; email: string; enabled: boolean };
export async function deliverNotifications() {
  const config = notificationMailConfig();
  if (!config) throw new Error('Notification email is not configured.');
  const from = config.from;
  const transport = createTransport({ ...config, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
  const events = await prisma.$queryRaw<ClaimedEvent[]>`WITH picked AS (
    SELECT e."id" FROM "NotificationEvent" e WHERE e."sentAt" IS NULL AND (e."claimedUntil" IS NULL OR e."claimedUntil" < NOW()) ORDER BY e."createdAt" LIMIT 25 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE "NotificationEvent" e SET "claimedUntil" = NOW() + INTERVAL '10 minutes' FROM picked WHERE e."id" = picked."id" RETURNING e.*
  ) SELECT e."id", e."userId", e."kind", e."repository", p."email", CASE e."kind" WHEN 'backupFailed' THEN p."backupFailed" WHEN 'recoverySucceeded' THEN p."recoverySucceeded" WHEN 'staleBackup' THEN p."staleBackup" AND EXISTS (SELECT 1 FROM "Repository" r WHERE r."userId" = e."userId" AND r."fullName" = e."repository" AND r."isBackedUp" = TRUE AND r."isPrivate" = FALSE AND (SELECT MAX(w."createdAt") FROM "WorkerDispatch" w WHERE w."userId" = r."userId" AND w."kind" = 'backup' AND w."repository" = lower(r."githubRepoId") AND w."state" IN ('completed', 'unchanged')) < NOW() - INTERVAL '30 days') ELSE FALSE END AND e."createdAt" >= p."updatedAt" AS enabled
  FROM claimed e JOIN "NotificationPreference" p ON p."userId" = e."userId"`;
  let sent = 0;
  const deadline = Date.now() + 40000;
  let cursor = 0;
  async function sendNext() {
    while (cursor < events.length && Date.now() < deadline) {
      const event = events[cursor++];
      try {
        if (event.enabled) {
          const base = process.env.NEXTAUTH_URL;
          if (!base) throw new Error('Configure the Rivet app URL.');
          await transport.sendMail({ from, to: event.email, ...backupNotificationEmail(event.kind, event.repository, base) });
          sent++;
        }
        await prisma.$executeRaw`UPDATE "NotificationEvent" SET "sentAt" = NOW(), "claimedUntil" = NULL WHERE "id" = ${event.id}`;
      } catch { console.error('[notifications] Delivery failed; it will be retried.'); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, events.length) }, () => sendNext()));
  // Any events not started before the deadline can be picked up by the next run.
  for (const event of events.slice(cursor)) await prisma.$executeRaw`UPDATE "NotificationEvent" SET "claimedUntil" = NULL WHERE "id" = ${event.id} AND "sentAt" IS NULL`;
  return { processed: cursor, sent };
}
