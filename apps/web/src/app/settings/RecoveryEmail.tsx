'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Mail, ShieldCheck } from 'lucide-react';
import { EmailCodeForm } from '@/components/EmailCodeForm';
import styles from './page.module.css';

export function RecoveryEmail({ email }: { email: string | null }) {
  const [verified, setVerified] = useState<string | null>(email);
  const router = useRouter();
  return <section className={styles.card}>
    <div className={styles.cardHeading}><span className={styles.iconTile}><ShieldCheck size={18} aria-hidden="true" /></span><div><h3>A way back, beyond GitHub</h3><p>Verify a recovery email for this same Rivet account.</p></div>{verified && <span className={`${styles.badge} ${styles.badgeSuccess}`}><Check size={12} aria-hidden="true" /> Verified</span>}</div>
    {verified ? <><div className={styles.emailRow}><Mail size={17} aria-hidden="true" /><div><strong>{verified}</strong><p>Use this email and a one-time code to sign in if GitHub becomes unavailable.</p></div></div><p className={styles.footnote}>Your existing backups stay with this Rivet account. Keep access to this inbox, and save private recovery files for independent restores.</p></> : <><p>Keep access to saved backups even if you lose your GitHub account. Enter an email you control, then verify it with the six-digit code we send.</p><EmailCodeForm purpose="link" onVerified={address => { setVerified(address); router.refresh(); }} /></>}
  </section>;
}
