import { ConnectGitHub } from '@/components/ConnectGitHub';
import Link from 'next/link';
import RepoListClient from './RepoListClient';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { AlertCircle, ArrowUpRight } from 'lucide-react';
import { HelpButton } from '@/components/ActionDialog';
import { SyncButtonClient } from './SyncButtonClient';
import { db } from '@/lib/db';
import { sessionAccount } from '@/lib/session-account';
import type { Repository } from '@prisma/client';
import styles from './page.module.css';

export default async function Dashboard() {
  const session = await getServerSession(authOptions);

  if (!session) {
    return (
      <div className={styles.dashboard} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
        <AlertCircle size={48} style={{ color: 'var(--color-primary)', marginBottom: '1rem' }} />
        <h2 style={{ marginBottom: '1rem' }}>Sign in to Rivet</h2>
        <p style={{ color: 'var(--color-text-dim)', marginBottom: '2rem' }}>Sign in to explore your dashboard and manage your repositories.</p>
        <Link href="/api/auth/signin" className="btn btn--primary">Sign in</Link>
      </div>
    );
  }

  let githubRepos: any[] = [];
  let githubError: string | null = null;

  if (session.accessToken) {
    try {
      const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=100', {
        headers: { Authorization: `Bearer ${session.accessToken}`, Accept: 'application/vnd.github.v3+json' },
        signal: AbortSignal.timeout(15000), next: { revalidate: 60 },
      });
      if (res.ok) githubRepos = await res.json();
      else githubError = 'GitHub is unavailable. Your saved Rivet backups are still listed below.';
    } catch { githubError = 'Could not reach GitHub. Your saved Rivet backups are still listed below.'; }
  }
  const dbUser = await sessionAccount(session);
  const dbRepos = dbUser ? await db.findReposByUserId(dbUser.id) : [];

  const dbRepoMap = new Map<string, Repository>(
    dbRepos.map((r: Repository) => [r.fullName, r] as [string, Repository])
  );

  // Map them to our UI format
  const repos = Array.isArray(githubRepos) ? githubRepos.map((r: any) => {
    const dbRepo = dbRepoMap.get(r.full_name);
    return {
      id: r.id.toString(),
      name: r.name,
      fullName: r.full_name,
      description: r.description || 'No description provided.',
      language: r.language || 'Unknown',
      stars: r.stargazers_count,
      commits: '—',
      isPrivate: r.private,
      backupStatus: dbRepo?.isBackedUp ? 'backed_up' : 'pending',
      lastBackup: dbRepo?.updatedAt ? new Date(dbRepo.updatedAt).toLocaleDateString() : null,
      lastUpdated: new Date(r.updated_at).toLocaleDateString(),
      deletedOnGithub: false,
      recoveryId: dbRepo?.isBackedUp ? dbRepo.id : undefined
    };
  }) : [];

  // Saved backups belong to the Rivet account, independently of GitHub access.
  // Absence from one GitHub page does not prove that a repository was deleted.
  dbRepos.forEach(dbRepo => {
    if (dbRepo.isBackedUp && !repos.some(repo => repo.fullName.toLowerCase() === dbRepo.fullName.toLowerCase())) {
      repos.push({ id: dbRepo.id, name: dbRepo.name, fullName: dbRepo.fullName,
        description: 'A saved Rivet backup. Download its recovery file to restore without your original GitHub account.',
        language: 'Git history', stars: 0, commits: String(dbRepo.commitCount || '—'), isPrivate: dbRepo.isPrivate,
        backupStatus: 'backed_up', lastBackup: dbRepo.updatedAt.toLocaleDateString(), lastUpdated: dbRepo.updatedAt.toLocaleDateString(),
        deletedOnGithub: false, recoveryId: dbRepo.id,
      });
    }
  });

  return (
    <div className={styles.dashboard}>
      {/* Dashboard Header & Stats */}
      <div className={styles.header}>
        <div className={styles.header__content}>
          <div className={styles.eyebrow}>Your workspace <span className={styles.networkBadge}><span /> CKB testnet</span></div>
          <h1 className={styles.title}>Your backups</h1>
          <p className={styles.subtitle}>
            A home for your repositories. A backup for what comes next.
          </p>
        </div>

        <div className={styles.actions}>
          {session.accessToken && <SyncButtonClient />}
          <HelpButton title="Back up your repositories" label="Quick guide">
            <p>Choose a public repository and select <strong>Back up now</strong>. Rivet saves its Git history to IPFS and records a proof on CKB testnet.</p>
            <p><strong>Refresh repositories</strong> reloads your GitHub repository list. <strong>Update backup</strong> saves a newer version of a repository you have already backed up.</p>
            <p>Manage automatic backups and email notifications in <Link href="/settings#backups">Settings</Link>.</p>
            <p>You can back up without connecting a wallet. Open <strong>Developer identity</strong> in the navigation to link backup proofs to your JoyID wallet.</p>
          </HelpButton>
        </div>
      </div>

      <div className={styles.backupNote}><span>Public Git history. Encrypted backups. Fees covered by Rivet.</span><Link href="/docs#restore">Recovery guide <ArrowUpRight size={14} aria-hidden="true" /></Link></div>

      {!session.accessToken && <div className={styles.recoveryNotice}>
        <div><strong>{repos.length ? 'Your saved backups are here' : 'A separate way into your workspace'}</strong><p>{repos.length ? 'You can download recovery files with this sign-in. Connect GitHub only when you want to refresh repositories or start a new backup.' : 'If your backups belong to a different account, sign into that account and verify this email in Settings before relying on it for recovery.'}</p></div>
        <ConnectGitHub callbackUrl="/dashboard" />
      </div>}

      {githubError && (
        <div className={styles.errorNotice} role="alert">
          <AlertCircle size={20} />
          <div>
            <strong>GitHub connection:</strong> {githubError}<br/>
            Recovery files can still be downloaded from your saved backups.
          </div>
        </div>
      )}

      <RepoListClient repos={repos} canUseGithub={Boolean(session.accessToken) && !githubError} />
    </div>
  );
}
