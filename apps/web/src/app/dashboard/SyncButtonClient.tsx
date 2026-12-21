'use client';

import { useState, useTransition } from 'react';
import { RefreshCw } from 'lucide-react';
import { syncGitHubRepos } from './actions';
import styles from './SyncButtonClient.module.css';

export function SyncButtonClient() {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const handleSync = () => {
    setError('');
    setStatus('Refreshing repositories…');
    startTransition(async () => {
      try { await syncGitHubRepos(); setStatus('Repositories refreshed.'); }
      catch { setError('Could not refresh repositories. Please retry.'); setStatus(''); }
    });
  };

  return <div className={styles.container}>
    <button type="button" className={styles.button} onClick={handleSync} disabled={isPending}
      aria-label={isPending ? 'Refreshing repositories' : 'Refresh repositories'} title="Refresh repositories" aria-busy={isPending}>
      <RefreshCw size={17} strokeWidth={1.7} className={isPending ? 'spin' : ''} aria-hidden="true" />
    </button>
    <span role="status" className={styles.srOnly}>{status}</span>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </div>;
}
