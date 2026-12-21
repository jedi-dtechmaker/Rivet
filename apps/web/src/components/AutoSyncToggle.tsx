'use client';

import { useId, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import styles from './AutoSyncToggle.module.css';

export function AutoSyncToggle({ initialAutoSync, disabled = false }: { initialAutoSync: boolean; disabled?: boolean }) {
  const [isAutoSync, setIsAutoSync] = useState(initialAutoSync);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();
  const descriptionId = useId();

  const handleToggle = async () => {
    if (disabled || isPending) return;
    setIsPending(true);
    setError('');
    const newValue = !isAutoSync;
    setIsAutoSync(newValue); // Optimistic UI update

    try {
      const res = await fetch('/api/user/auto-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoSync: newValue })
      });

      if (!res.ok) {
        const result = await res.json().catch(() => ({}));
        throw new Error(result.error || 'Failed to update Auto-Sync setting');
      }
      
      router.refresh();
    } catch (e) {
      console.error(e);
      setIsAutoSync(!newValue); // Revert on failure
      setError(e instanceof Error ? e.message : 'Could not update Auto Sync.');
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.row}>
        <div className={styles.copy}><strong>Automatic backups</strong><p id={descriptionId}>Back up new GitHub pushes to public repositories you’ve already saved with Rivet.</p></div>
        <span className={styles.state}>{isPending ? <LoaderCircle size={13} className="spin" aria-label="Saving" /> : isAutoSync ? 'On' : 'Off'}</span>
        <button type="button" role="switch" aria-checked={isAutoSync} aria-label="Automatic backups" aria-describedby={descriptionId} aria-busy={isPending} disabled={isPending || disabled} onClick={handleToggle} className={`${styles.toggle} ${isAutoSync ? styles.active : ''}`}>
          <span aria-hidden="true" />
        </button>
      </div>
      {error && <span className={styles.error} role="alert">{error}</span>}
    </div>
  );
}
