'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Bell, BookOpen, Check, Fingerprint, Github, HardDriveDownload, Info, ShieldCheck, SlidersHorizontal, UserRound } from 'lucide-react';
import { AutoSyncToggle } from '@/components/AutoSyncToggle';
import { ConnectGitHub } from '@/components/ConnectGitHub';
import type { NotificationPreferences } from '@/lib/notifications';
import { NotificationForm } from './NotificationForm';
import { SettingsForm } from './SettingsForm';
import { RecoveryEmail } from './RecoveryEmail';
import styles from './page.module.css';

const sections = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, description: 'Your account, public profile, and privacy. All in one place.' },
  { id: 'backups', label: 'Backups', icon: HardDriveDownload, description: 'Decide how Rivet keeps your repositories backed up.' },
  { id: 'notifications', label: 'Notifications', icon: Bell, description: 'Stay in the loop, on your terms. Choose the emails you receive.' },
  { id: 'identity', label: 'Developer identity', icon: Fingerprint, description: 'Your wallet and the identity connected to your backup proofs.' },
] as const;
type Section = typeof sections[number]['id'];
type Account = {
  name: string; image: string | null; username: string | null; email: string | null; recoveryEmail: string | null;
  bio: string; isProfilePublic: boolean; autoSync: boolean; githubConnected: boolean;
  walletAddress: string | null; walletVerified: boolean;
};

export function SettingsWorkspace({ account, preferences, notificationsAvailable }: {
  account: Account; preferences: NotificationPreferences | null; notificationsAvailable: boolean;
}) {
  const [active, setActive] = useState<Section>('general');
  useEffect(() => {
    const readSection = () => {
      const hash = window.location.hash.slice(1);
      setActive(sections.find(section => section.id === hash)?.id || 'general');
    };
    readSection();
    window.addEventListener('hashchange', readSection);
    window.addEventListener('popstate', readSection);
    return () => { window.removeEventListener('hashchange', readSection); window.removeEventListener('popstate', readSection); };
  }, []);
  function selectSection(id: Section) {
    setActive(id);
    window.history.replaceState(null, '', `#${id}`);
  }
  const current = sections.find(section => section.id === active)!;

  return <div className={styles.workspace}>
    <aside className={styles.sidebar}>
      <nav className={styles.navigation} aria-label="Settings sections">
        {sections.map(({ id, label, icon: Icon }) => <button key={id} type="button"
          onClick={() => selectSection(id)} aria-current={active === id ? 'page' : undefined}
          aria-controls={`settings-${id}`} className={`${styles.navItem} ${active === id ? styles.navActive : ''}`}>
          <Icon size={17} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span>
          {active === id && <span className={styles.navDot} aria-hidden="true" />}
        </button>)}
      </nav>
      <div className={styles.sidebarHelp}>
        <BookOpen size={18} strokeWidth={1.6} aria-hidden="true" />
        <strong>A little help?</strong>
        <p>Get to know backups, recovery, and everything in between.</p>
        <Link href="/docs">Read the guide <ArrowUpRight size={13} aria-hidden="true" /></Link>
      </div>
    </aside>

    <div className={styles.content}>
      <div className={styles.sectionHeading}><h2>{current.label}</h2><p>{current.description}</p></div>

      <div id="settings-general" hidden={active !== 'general'} className={styles.panel}>
        <section className={styles.card} aria-labelledby="account-heading">
          <div className={styles.cardHeading}><span className={styles.iconTile}><UserRound size={18} aria-hidden="true" /></span><div><h3 id="account-heading">Your account</h3><p>The person behind the repositories.</p></div></div>
          <div className={styles.accountRow}>
            <div className={styles.avatar}>{account.image ? <img src={account.image} alt="" /> : account.name.slice(0, 1).toUpperCase()}</div>
            <div className={styles.accountName}><strong>{account.name}</strong><span>{account.username ? `@${account.username}` : 'Your Rivet workspace'}</span></div>
            <span className={`${styles.badge} ${account.githubConnected ? styles.badgeSuccess : ''}`}><Github size={12} aria-hidden="true" />{account.githubConnected ? 'Connected' : account.username ? 'Reconnect GitHub' : 'GitHub not connected'}</span>
          </div>
          <div className={styles.accountDetails}>
            <div><span>GitHub account</span>{account.username ? <a href={`https://github.com/${account.username}`} target="_blank" rel="noreferrer">{account.username}<ArrowUpRight size={13} aria-hidden="true" /><span className={styles.srOnly}> (opens in a new tab)</span></a> : <strong>Not connected yet</strong>}</div>
            <div><span>Email address</span><strong>{account.email || 'Your verified GitHub email is used for alerts'}</strong></div>
          </div>
          {!account.githubConnected && <div className={styles.inlineNotice}><p>{account.username ? 'Reconnect GitHub to update automatic backups and refresh your repositories.' : 'Connect GitHub whenever you’re ready to back up your repositories.'}</p><ConnectGitHub callbackUrl="/settings" /></div>}
        </section>
        <RecoveryEmail email={account.recoveryEmail} />
        <SettingsForm bio={account.bio} isProfilePublic={account.isProfilePublic} username={account.username} />
      </div>

      <div id="settings-backups" hidden={active !== 'backups'} className={styles.panel}>
        <section className={styles.card} aria-labelledby="backup-heading">
          <div className={styles.cardHeading}><span className={styles.iconTile}><HardDriveDownload size={18} aria-hidden="true" /></span><div><h3 id="backup-heading">Let Rivet take care of the next push</h3><p>Your backup routine, with a little less to remember.</p></div><span className={styles.badge}>Public repositories</span></div>
          <AutoSyncToggle initialAutoSync={account.autoSync} disabled={!account.githubConnected} />
          {!account.githubConnected && <div className={styles.inlineNotice}><p>Connect GitHub to manage automatic backups.</p><ConnectGitHub callbackUrl="/settings#backups" /></div>}
          <div className={styles.cardFooter}><span className={styles.subtle}><Check size={14} aria-hidden="true" /> Changes save automatically</span></div>
        </section>
        <div className={styles.twoColumns}>
          <section className={styles.card}><span className={styles.iconTile}><ShieldCheck size={18} aria-hidden="true" /></span><h3>What gets backed up?</h3><p>Rivet saves public Git history pushed to GitHub, including branches and tags. Local files and unpushed commits aren’t included.</p><Link href="/docs#backups" className={styles.textLink}>How backups work <ArrowUpRight size={14} aria-hidden="true" /></Link></section>
          <section className={styles.card}><span className={styles.iconTile}><Bell size={18} aria-hidden="true" /></span><h3>We can keep you posted</h3><p>Choose emails for interrupted backups, completed recoveries, and a reminder when it’s time to check in.</p><button type="button" className={styles.textLink} onClick={() => selectSection('notifications')}>Choose your notifications <ArrowRight size={14} aria-hidden="true" /></button></section>
        </div>
        <details className={styles.details}><summary><Info size={16} aria-hidden="true" /> How automatic backups work</summary><p>Start by backing up a public repository from your dashboard. When automatic backups are on, a GitHub push to that repository triggers an update. You can also update a backup manually at any time.</p><p>Private repository backups are unavailable on CKB testnet.</p></details>
      </div>

      <div id="settings-notifications" hidden={active !== 'notifications'} className={styles.panel}>
        <NotificationForm preferences={preferences} available={notificationsAvailable} />
        <div className={styles.quietNote}><ShieldCheck size={16} aria-hidden="true" /><p>Only the updates you choose. Change your preferences or turn everything off whenever you like.</p></div>
      </div>

      <div id="settings-identity" hidden={active !== 'identity'} className={styles.panel}>
        <section className={styles.card}>
          <div className={styles.cardHeading}><span className={styles.iconTile}><Fingerprint size={18} aria-hidden="true" /></span><div><h3>Wallet & developer identity</h3><p>An optional home for your identity and backup proofs.</p></div><span className={`${styles.badge} ${account.walletVerified ? styles.badgeSuccess : ''}`}>{account.walletVerified ? 'Verified' : 'Optional'}</span></div>
          <div className={styles.settingRow}><div className={styles.rowCopy}><strong>Connected wallet</strong><p>{account.walletAddress ? 'Your CKB address is linked to this account.' : 'You can back up and restore repositories without a wallet.'}</p></div><span className={styles.badge}>{account.walletAddress ? 'Linked' : 'Not connected'}</span></div>
          {account.walletAddress && <div className={styles.walletAddress}>{account.walletAddress}</div>}
          <div className={styles.cardFooter}><p className={styles.subtle}>Manage JoyID, identity proofs, and your Sovereign Passport.</p><Link href="/dashboard/identity" className="btn btn--secondary">Manage identity <ArrowUpRight size={14} aria-hidden="true" /></Link></div>
        </section>
        <div className={styles.quietNote}><Info size={16} aria-hidden="true" /><p>A verified JoyID wallet can sign you into this account using an ownership signature. Verify a recovery email in <button type="button" onClick={() => selectSection('general')}>General settings</button> and save your private recovery files too. Transactions already published to CKB remain public.</p></div>
      </div>
    </div>
  </div>;
}
