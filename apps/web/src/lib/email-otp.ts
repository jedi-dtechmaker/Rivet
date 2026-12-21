import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/db';

export type EmailPurpose = 'signin' | 'link';
export const EMAIL_CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 254) return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
function keyedHash(value: string) {
  if (!process.env.NEXTAUTH_SECRET) throw new Error('Configure NEXTAUTH_SECRET before enabling email authentication.');
  return createHmac('sha256', process.env.NEXTAUTH_SECRET).update(value).digest('hex');
}
function codeHash(challengeId: string, email: string, purpose: EmailPurpose, userId: string | null, code: string) {
  return keyedHash(JSON.stringify([challengeId, email, purpose, userId, code]));
}

export async function issueEmailCode(email: string, purpose: EmailPurpose, userId: string | null, requester: string) {
  if (purpose === 'link' && !userId) throw new Error('An authenticated account is required.');
  const challengeId = randomBytes(32).toString('hex');
  const code = randomInt(0, 1000000).toString().padStart(6, '0');
  const digest = codeHash(challengeId, email, purpose, userId, code);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_MINUTES * 60000);
  const saved = await prisma.$transaction(async tx => {
    // Addresses and raw IPs are not used as request-limit keys.
    for (const [key, maximum] of [['global', 200], [`requester:${keyedHash(requester)}`, 20]] as const) {
      const allowed = await tx.$queryRaw<{ key: string }[]>`INSERT INTO "EmailOtpRequestLimit" ("key", "windowStart", "requests") VALUES (${key}, ${now}, 1)
        ON CONFLICT ("key") DO UPDATE SET "windowStart" = CASE WHEN "EmailOtpRequestLimit"."windowStart" <= ${new Date(now.getTime() - 3600000)} THEN EXCLUDED."windowStart" ELSE "EmailOtpRequestLimit"."windowStart" END,
        "requests" = CASE WHEN "EmailOtpRequestLimit"."windowStart" <= ${new Date(now.getTime() - 3600000)} THEN 1 ELSE "EmailOtpRequestLimit"."requests" + 1 END
        WHERE "EmailOtpRequestLimit"."windowStart" <= ${new Date(now.getTime() - 3600000)} OR "EmailOtpRequestLimit"."requests" < ${maximum} RETURNING "key"`;
      if (!allowed.length) return false;
    }
    const rows = await tx.$queryRaw<{ email: string }[]>`INSERT INTO "EmailOtpChallenge" ("email", "challengeId", "codeHash", "purpose", "userId", "expiresAt", "sentAt", "windowStart", "sends", "attempts")
      VALUES (${email}, ${challengeId}, ${digest}, ${purpose}, ${userId}, ${expiresAt}, ${now}, ${now}, 1, 0)
      ON CONFLICT ("email") DO UPDATE SET "challengeId" = EXCLUDED."challengeId", "codeHash" = EXCLUDED."codeHash", "purpose" = EXCLUDED."purpose", "userId" = EXCLUDED."userId", "expiresAt" = EXCLUDED."expiresAt", "sentAt" = EXCLUDED."sentAt", "attempts" = 0, "consumedAt" = NULL,
      "sends" = CASE WHEN "EmailOtpChallenge"."windowStart" <= ${new Date(now.getTime() - 3600000)} THEN 1 ELSE "EmailOtpChallenge"."sends" + 1 END,
      "windowStart" = CASE WHEN "EmailOtpChallenge"."windowStart" <= ${new Date(now.getTime() - 3600000)} THEN EXCLUDED."windowStart" ELSE "EmailOtpChallenge"."windowStart" END
      WHERE "EmailOtpChallenge"."sentAt" <= ${new Date(now.getTime() - 60000)} AND ("EmailOtpChallenge"."windowStart" <= ${new Date(now.getTime() - 3600000)} OR "EmailOtpChallenge"."sends" < 5) RETURNING "email"`;
    await tx.$executeRaw`DELETE FROM "EmailOtpRequestLimit" WHERE "windowStart" < ${new Date(now.getTime() - 86400000)}`;
    await tx.$executeRaw`DELETE FROM "EmailOtpChallenge" WHERE "expiresAt" < ${new Date(now.getTime() - 86400000)}`;
    return rows.length === 1;
  });
  return saved ? { challengeId, code } : null;
}

type Challenge = { email: string; challengeId: string; codeHash: string; purpose: EmailPurpose; userId: string | null; expiresAt: Date; attempts: number; consumedAt: Date | null };
type VerifiedUser = { id: string; email: string };
export async function verifyEmailCode(input: { email: unknown; challengeId: unknown; code: unknown; purpose: EmailPurpose; userId?: string }): Promise<{ user: VerifiedUser } | { error: string } | null> {
  const email = normalizeEmail(input.email);
  if (!email || typeof input.challengeId !== 'string' || !/^[a-f0-9]{64}$/.test(input.challengeId) || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) return null;
  const { challengeId, code } = input;
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Challenge[]>`SELECT "email", "challengeId", "codeHash", "purpose", "userId", "expiresAt", "attempts", "consumedAt" FROM "EmailOtpChallenge" WHERE "email" = ${email} FOR UPDATE`;
    const saved = rows[0];
    if (!saved || saved.challengeId !== challengeId || saved.purpose !== input.purpose || saved.consumedAt || saved.expiresAt <= new Date() || saved.attempts >= MAX_ATTEMPTS || (input.purpose === 'link' && (!input.userId || saved.userId !== input.userId))) return null;
    const expected = Buffer.from(saved.codeHash, 'hex');
    const provided = Buffer.from(codeHash(challengeId, email, input.purpose, saved.userId, code), 'hex');
    await tx.$executeRaw`UPDATE "EmailOtpChallenge" SET "attempts" = "attempts" + 1 WHERE "email" = ${email}`;
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null;
    await tx.$executeRaw`UPDATE "EmailOtpChallenge" SET "consumedAt" = NOW() WHERE "email" = ${email}`;
    if (input.purpose === 'link') {
      const owners = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "email" = ${email}`;
      const current = await tx.$queryRaw<{ id: string; email: string | null }[]>`SELECT "id", "email" FROM "User" WHERE "id" = ${input.userId!} FOR UPDATE`;
      if (!current[0] || (owners[0] && owners[0].id !== input.userId) || (current[0].email && current[0].email !== email)) return { error: 'This email cannot be linked to this account. Sign in with its existing account instead.' };
      const updated = await tx.$queryRaw<VerifiedUser[]>`UPDATE "User" SET "email" = ${email}, "updatedAt" = (NOW() AT TIME ZONE 'UTC') WHERE "id" = ${input.userId!} RETURNING "id", "email"`;
      return { user: updated[0] };
    }
    const users = await tx.$queryRaw<VerifiedUser[]>`INSERT INTO "User" ("id", "email", "updatedAt") VALUES (${randomUUID()}, ${email}, (NOW() AT TIME ZONE 'UTC')) ON CONFLICT ("email") DO UPDATE SET "email" = EXCLUDED."email" RETURNING "id", "email"`;
    return { user: users[0] };
  });
}
