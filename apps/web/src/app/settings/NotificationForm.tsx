'use client';

import { useActionState } from 'react';
import { Bell, Check, CircleAlert, HardDriveDownload, Info, LoaderCircle, Mail, RotateCcw } from 'lucide-react';
import { saveNotifications } from './notification-actions';
import type { NotificationPreferences } from '@/lib/notifications';
import styles from './page.module.css';

const choices = [
  { name: 'backupFailed', title: 'Backup interruptions', description: 'A heads-up when a backup is interrupted, so you can check what happened.', icon: CircleAlert },
  { name: 'recoverySucceeded', title: 'Recovery completed', description: 'A little peace of mind when your web or signed-in CLI restore finishes.', icon: RotateCcw },
  { name: 'staleBackup', title: 'Backup reminders', description: 'A weekly nudge when your last confirmed backup or check is at least 30 days old.', icon: HardDriveDownload },
] as const;

export function NotificationForm({ preferences, available }: { preferences: NotificationPreferences | null; available: boolean }) {
  const [result, action, pending] = useActionState(saveNotifications, { error: '', saved: false });
  const hasChoices = Boolean(preferences?.backupFailed || preferences?.recoverySucceeded || preferences?.staleBackup);
  return <form action={action} className={styles.card}>
    <div className={styles.cardHeading}><span className={styles.iconTile}><Bell size={18} aria-hidden="true" /></span><div><h3>Keep up with your backups</h3><p>Helpful updates, delivered to your inbox.</p></div><span className={styles.badge}>Email</span></div>
    <div className={styles.emailRow}><Mail size={17} aria-hidden="true" /><div><strong>{preferences?.email || 'Your verified email address'}</strong><p>{preferences?.email ? 'Save your preferences to refresh your delivery address.' : 'We’ll use your verified account email or primary GitHub email when you opt in.'}</p></div></div>
    {!available && <div className={styles.notice}><Info size={16} aria-hidden="true" /><p>Email alerts aren’t available just yet.{hasChoices ? ' You can still turn off all existing alerts.' : ' You’ll be able to choose your updates here when they’re ready.'}</p></div>}
    <div className={styles.rows}>
      {choices.map(({ name, title, description, icon: Icon }) => <label className={styles.settingRow} key={name}>
        <span className={styles.rowIcon}><Icon size={18} aria-hidden="true" /></span>
        <span className={styles.rowCopy}><strong>{title}</strong><span>{description}</span></span>
        <input className={styles.switch} role="switch" type="checkbox" name={name} defaultChecked={preferences?.[name] ?? false} disabled={!available} />
      </label>)}
    </div>
    <p className={styles.footnote}>Independent offline restores can’t send completion emails.</p>
    <div className={styles.cardFooter}>
      <div aria-live="polite">{result.error ? <p role="alert" className={styles.error}>{result.error}</p> : result.saved && !pending ? <span className={styles.saved}><Check size={14} aria-hidden="true" /> Preferences saved</span> : <span className={styles.subtle}>You’re in control. Everything is opt-in.</span>}</div>
      <button type="submit" className="btn btn--primary" disabled={pending || (!available && !hasChoices)} aria-busy={pending}>{pending && <LoaderCircle size={14} className="spin" aria-hidden="true" />}{pending ? 'Saving…' : !available && hasChoices ? 'Turn off email alerts' : 'Save preferences'}</button>
    </div>
  </form>;
}
