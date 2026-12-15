'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { signIn } from 'next-auth/react';
import { ArrowLeft, ArrowRight, Check, LoaderCircle, Mail, ShieldCheck } from 'lucide-react';
import styles from './EmailCodeForm.module.css';

type Props = { purpose?: 'signin' | 'link'; onVerified?: (email: string) => void };
export function EmailCodeForm({ purpose = 'signin', onVerified }: Props) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    if (busy || cooldown) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/email-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim().toLowerCase(), purpose }) });
      const result = await response.json();
      if (!response.ok) { if (response.status === 429) setCooldown(60); throw new Error(result.error || 'Could not send your code. Please try again.'); }
      if (typeof result.challengeId !== 'string') throw new Error('Could not send your code. Please try again.');
      setEmail(email.trim().toLowerCase()); setChallengeId(result.challengeId); setCode(''); setCooldown(60);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not send your code. Please try again.'); }
    finally { setBusy(false); }
  }
  async function verifyCode(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (purpose === 'signin') {
        const result = await signIn('email-otp', { email, code, challengeId, redirect: false, callbackUrl: '/dashboard' });
        if (!result?.ok || !result.url) throw new Error('That code is incorrect, expired, or already used. Request a new code and try again.');
        window.location.assign(result.url);
        return;
      }
      const response = await fetch('/api/user/email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code, challengeId }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not verify your email. Please try again.');
      setCode(''); setChallengeId(''); setVerified(true); onVerified?.(result.email);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not verify your code. Please try again.'); }
    finally { setBusy(false); }
  }

  if (verified) return <div className={styles.success} role="status"><ShieldCheck size={18} aria-hidden="true" /><div><strong>Recovery email verified</strong><p>{email} can now sign into this same Rivet account.</p></div></div>;
  return <div className={styles.container}>
    {challengeId ? <>
      <div className={styles.destination} role="status"><Mail size={18} aria-hidden="true" /><div><strong>Check your inbox</strong><p>We sent a code to <span>{email}</span>.</p></div></div>
      <form onSubmit={verifyCode} className={styles.form} aria-busy={busy}>
        <label htmlFor={`${purpose}-email-code`}>Verification code</label>
        <input id={`${purpose}-email-code`} className={styles.code} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required autoFocus placeholder="000000" aria-describedby={`${purpose}-code-help`} />
        <p id={`${purpose}-code-help`} className={styles.hint}>Six digits. Expires in 10 minutes. Only the newest code works.</p>
        <button type="submit" className="btn btn--primary" disabled={busy || code.length !== 6}>{busy ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}{busy ? 'Verifying…' : purpose === 'link' ? 'Verify recovery email' : 'Verify & sign in'}</button>
      </form>
      <div className={styles.secondary}><button type="button" onClick={() => { setChallengeId(''); setCode(''); setError(''); }} disabled={busy}><ArrowLeft size={13} aria-hidden="true" /> Change email</button><button type="button" onClick={() => sendCode()} disabled={busy || cooldown > 0}>{cooldown ? `Resend in ${cooldown}s` : 'Resend code'}</button></div>
    </> : <form onSubmit={sendCode} className={styles.form} aria-busy={busy}>
      <label htmlFor={`${purpose}-email`}>{purpose === 'link' ? 'Recovery email address' : 'Email address'}</label>
      <input id={`${purpose}-email`} type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={254} placeholder="you@example.com" />
      <button type="submit" className="btn btn--primary" disabled={busy || cooldown > 0}>{busy ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Mail size={16} aria-hidden="true" />}{busy ? 'Sending your code…' : cooldown ? `Try again in ${cooldown}s` : 'Send verification code'}{!busy && !cooldown && <ArrowRight size={14} aria-hidden="true" />}</button>
      <p className={styles.hint}>We’ll email a one-time code. No password needed.</p>
    </form>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </div>;
}
