import Link from 'next/link';
import { ArrowLeft, ArrowRight, Settings2 } from 'lucide-react';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db, prisma } from '@/lib/db';
import { notificationPreferences, notificationsEnabled, notificationMailConfig, type NotificationPreferences } from '@/lib/notifications';
import { SettingsWorkspace } from './SettingsWorkspace';
import styles from './page.module.css';

export const metadata = { title: 'Settings · Rivet' };

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  let user: Awaited<ReturnType<typeof db.findUserByGithubId>> = null;
  let preferences: NotificationPreferences | null = null;
  let notificationsAvailable = false;
  if (session?.user?.rivetUserId || session?.user?.id) {
    try {
      user = session.user.rivetUserId
        ? await prisma.user.findUnique({ where: { id: session.user.rivetUserId } })
        : await db.findUserByGithubId(session.user.id!);
    } catch { /* Render the account recovery state below. */ }
  }
  // Keep preferences visible when delivery is paused so users can still opt out.
  if (user) {
    try {
      preferences = await notificationPreferences(user.id);
      notificationsAvailable = notificationsEnabled() && Boolean(notificationMailConfig() && process.env.CRON_SECRET);
    } catch { /* Notification storage may not be installed yet. */ }
  }

  return <div className={styles.page}>
    <header className={styles.header}>
      <div>
        <div className={styles.eyebrow}><Settings2 size={13} aria-hidden="true" /> Your workspace</div>
        <h1>Settings</h1>
        <p>A few small choices. A workspace that feels like yours.</p>
      </div>
      <Link href="/dashboard" className={styles.backLink}><ArrowLeft size={15} aria-hidden="true" /> Back to repositories</Link>
    </header>
    {!session ? <section className={styles.empty}>
      <Settings2 size={28} aria-hidden="true" />
      <h2>Make yourself at home</h2>
      <p>Sign in to manage your account, backups, and notifications.</p>
      <Link href="/api/auth/signin" className="btn btn--primary">Sign in to Rivet <ArrowRight size={16} aria-hidden="true" /></Link>
    </section> : !user ? <section className={styles.empty}>
      <h2>We couldn’t load your settings</h2>
      <p>Try again in a moment. If this keeps happening, sign in again.</p>
      <Link href="/settings" className="btn btn--secondary">Try again</Link>
    </section> : <SettingsWorkspace
      account={{ name: session.user?.name || user.githubUsername || 'Your account', image: session.user?.image || null,
        username: user.githubUsername, email: user.email || session.user?.email || null, recoveryEmail: user.email,
        bio: user.bio || '', isProfilePublic: user.isProfilePublic, autoSync: user.autoSync,
        githubConnected: Boolean(session.accessToken), walletAddress: user.ckbAddress,
        walletVerified: Boolean(user.ckbAddressVerifiedAt) }}
      preferences={preferences} notificationsAvailable={notificationsAvailable}
    />}
  </div>;
}
