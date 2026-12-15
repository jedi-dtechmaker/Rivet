'use client';
import { useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { ActionDialog } from './ActionDialog';

export function RecoveryDownloadButton({ repositoryId }: { repositoryId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/recovery/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId }) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'Could not download this recovery file.'); }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url; link.download = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'rivet-recovery.secret.json';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setOpen(false);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not download your recovery file. Please retry.'); }
    finally { setBusy(false); }
  }
  return <><button type="button" className="btn btn--secondary" onClick={() => { setOpen(true); setError(''); }}><Download size={13} aria-hidden="true" /> Recovery file</button>
    <ActionDialog open={open} onClose={() => { if (!busy) setOpen(false); }} title="Keep a private way back to your code" actions={<><button type="button" className="btn btn--secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" className="btn btn--primary" disabled={busy} onClick={download}>{busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}{busy ? 'Verifying backup…' : 'Download recovery file'}</button></>}>
      <p>This file includes the keys that decrypt your backup. Anyone who has it may be able to recover your code. Save it privately, outside Git.</p>
      <p>With the Rivet CLI installed, restore without your original GitHub account:</p>
      <pre style={{ overflowX: 'auto', fontSize: 12, padding: 12, borderRadius: 8, background: 'var(--color-bg-tertiary)' }}>rivet restore --proof your-recovery.secret.json --target ./recovered.git</pre>
      <p>Then run <code>git clone ./recovered.git ./working-copy</code> to get working files. Keep a separate copy of the backup bundle if you also need recovery without IPFS.</p>
      {error && <p role="alert" style={{ color: 'var(--color-error)' }}>{error}</p>}
    </ActionDialog>
  </>;
}
