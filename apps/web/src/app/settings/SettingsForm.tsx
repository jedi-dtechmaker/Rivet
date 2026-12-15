'use client';

import { useActionState, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, Eye, LoaderCircle, LockKeyhole, UserRound } from 'lucide-react';
import { saveSettings } from './actions';
import styles from './page.module.css';

export function SettingsForm({ bio, isProfilePublic, username }: { bio: string; isProfilePublic: boolean; username?: string | null }) {
  const [result, action, pending] = useActionState(saveSettings, { error: '', saved: false });
  const [draftBio, setDraftBio] = useState(bio);
  const [visible, setVisible] = useState(isProfilePublic);
  return <form action={action} className={styles.card}>
    <div className={styles.cardHeading}><span className={styles.iconTile}><UserRound size={18} aria-hidden="true" /></span><div><h3>Your public profile</h3><p>A little about you, shared on your terms.</p></div>{username && <Link href={`/${username}`} className={styles.textLink}>View profile <ArrowUpRight size={14} aria-hidden="true" /></Link>}</div>
    <div className={styles.field}>
      <label htmlFor="profile-bio">Short bio <span>Optional</span></label>
      <textarea id="profile-bio" name="bio" value={draftBio} onChange={event => setDraftBio(event.target.value)} maxLength={160} rows={3} className={styles.bio} placeholder="What are you building? Tell us a little about yourself." aria-describedby="bio-help" />
      <div className={styles.fieldHint}><p id="bio-help">Shown on your public profile.</p><span>{draftBio.length}/160</span></div>
    </div>
    <label className={styles.settingRow}>
      <span className={styles.rowIcon}>{visible ? <Eye size={18} aria-hidden="true" /> : <LockKeyhole size={18} aria-hidden="true" />}</span>
      <span className={styles.rowCopy}><strong>Public profile</strong><span>Let others discover your public backups and developer identity.</span></span>
      <input className={styles.switch} role="switch" type="checkbox" name="isProfilePublic" checked={visible} onChange={event => setVisible(event.target.checked)} />
    </label>
    {!visible && <p className={styles.privacyNote}><LockKeyhole size={14} aria-hidden="true" /> Your profile and backup listings are hidden from public discovery. Published CKB transactions remain public.</p>}
    <div className={styles.cardFooter}>
      <div aria-live="polite">{result.error ? <p role="alert" className={styles.error}>{result.error}</p> : result.saved && !pending ? <span className={styles.saved}><Check size={14} aria-hidden="true" /> Profile saved</span> : <span className={styles.subtle}>Make it yours. You can always change it later.</span>}</div>
      <button type="submit" className="btn btn--primary" disabled={pending} aria-busy={pending}>{pending && <LoaderCircle size={14} className="spin" aria-hidden="true" />}{pending ? 'Saving…' : 'Save changes'}</button>
    </div>
  </form>;
}
