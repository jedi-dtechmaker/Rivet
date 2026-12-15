'use server';
import { getServerSession } from 'next-auth';
import { revalidatePath } from 'next/cache';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { notificationMailConfig, notificationsEnabled, verifiedNotificationEmail } from '@/lib/notifications';

export type NotificationResult = { error: string; saved: boolean };
export async function saveNotifications(_: NotificationResult, form: FormData): Promise<NotificationResult> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.rivetUserId;
  if (!userId) return { error: 'Sign in before changing notifications.', saved: false };
  const backupFailed = form.get('backupFailed') === 'on';
  const recoverySucceeded = form.get('recoverySucceeded') === 'on';
  const staleBackup = form.get('staleBackup') === 'on';
  try {
    if (!backupFailed && !recoverySucceeded && !staleBackup) {
      await prisma.$executeRaw`UPDATE "NotificationPreference" SET "backupFailed" = false, "recoverySucceeded" = false, "staleBackup" = false, "updatedAt" = NOW() WHERE "userId" = ${userId}`;
    } else {
      if (!notificationsEnabled() || !notificationMailConfig() || !process.env.CRON_SECRET) return { error: 'Email notifications are not configured yet.', saved: false };
      const email = await verifiedNotificationEmail(userId, session.accessToken);
      if (!email) return { error: 'Connect GitHub and verify your primary email address on GitHub before enabling notifications.', saved: false };
      await prisma.$executeRaw`INSERT INTO "NotificationPreference" ("userId", "email", "backupFailed", "recoverySucceeded", "staleBackup") VALUES (${userId}, ${email}, ${backupFailed}, ${recoverySucceeded}, ${staleBackup}) ON CONFLICT ("userId") DO UPDATE SET "email" = EXCLUDED."email", "backupFailed" = EXCLUDED."backupFailed", "recoverySucceeded" = EXCLUDED."recoverySucceeded", "staleBackup" = EXCLUDED."staleBackup", "updatedAt" = NOW()`;
    }
    revalidatePath('/settings');
    return { error: '', saved: true };
  } catch { return { error: 'Notification preferences could not be saved. Please retry.', saved: false }; }
}
