import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import { notFound, redirect } from 'next/navigation';
import { Fingerprint } from 'lucide-react';
import { ConnectGitHub } from '@/components/ConnectGitHub';
import { VellumIdentity } from '@/components/VellumIdentity';
import { authOptions } from '@/lib/auth';
import { vellumFeatureEnabled } from '@/lib/vellum-feature';
import styles from '../identity/page.module.css';

export const metadata: Metadata = { title: 'Vellum · Rivet' };

export default async function VellumPage() {
  if (!vellumFeatureEnabled()) notFound();
  const session = await getServerSession(authOptions);
  if (!session) redirect('/signin');
  if (!session.user?.id) return <div className={styles.page}><h1>Vellum</h1><p>Connect GitHub to link a Vellum identity to your Rivet account.</p><ConnectGitHub callbackUrl="/dashboard/vellum" /></div>;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Your workspace <span>/</span> Vellum</p>
          <h1>Vellum</h1>
          <p className={styles.description}>Optionally connect a Vellum identity to your Rivet profile.</p>
        </div>
        <div className={styles.emblem} aria-hidden="true"><Fingerprint size={48} strokeWidth={1.2} /></div>
      </header>
      <div className={styles.note}>
        <span className={styles.dot} />
        <p><strong>Optional.</strong> Your Rivet backups work without Vellum.</p>
      </div>
      <VellumIdentity />
    </div>
  );
}
