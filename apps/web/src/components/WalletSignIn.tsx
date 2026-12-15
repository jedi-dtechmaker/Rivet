'use client';

import { useState } from 'react';
import { ccc } from '@ckb-ccc/connector-react';
import { signIn } from 'next-auth/react';
import { Wallet, LoaderCircle } from 'lucide-react';

export function WalletSignIn() {
  const { open } = ccc.useCcc();
  const signer = ccc.useSigner();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function authenticate() {
    if (!signer) { open(); return; }
    setBusy(true); setError('');
    try {
      if (signer.signType !== ccc.SignerSignType.JoyId) throw new Error('Connect the JoyID wallet you verified on your Rivet account.');
      const address = await signer.getRecommendedAddress();
      const response = await fetch('/api/auth/wallet-challenge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }) });
      const challenge = await response.json();
      if (!response.ok) throw new Error(challenge.error || 'Could not prepare wallet sign-in.');
      const proof = await signer.signMessage(challenge.message);
      const result = await signIn('wallet-signin', { challengeId: challenge.challengeId, proof: JSON.stringify(proof), redirect: false, callbackUrl: '/dashboard' });
      if (!result?.ok || !result.url) throw new Error('Wallet verification failed or expired. Please retry.');
      window.location.assign(result.url);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Wallet sign-in did not finish. Please retry.'); }
    finally { setBusy(false); }
  }
  return <div style={{ display: 'grid', gap: 8 }}>
    <button type="button" className="btn btn--secondary" onClick={authenticate} disabled={busy}>
      {busy ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
      {busy ? 'Verifying wallet…' : signer ? 'Sign in with connected wallet' : 'Connect JoyID wallet'}
    </button>
    <p style={{ fontSize: 11, lineHeight: 1.6, color: 'var(--color-text-tertiary)' }}>Use a wallet already verified on your Rivet account. You’ll approve a sign-in message.</p>
    {error && <p role="alert" style={{ fontSize: 12, color: '#f69e9e' }}>{error}</p>}
  </div>;
}
