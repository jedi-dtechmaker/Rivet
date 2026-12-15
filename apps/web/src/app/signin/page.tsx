'use client';
import { useEffect, useState } from 'react';
import { signIn } from 'next-auth/react';
import { Github, ShieldCheck } from 'lucide-react';
import { EmailCodeForm } from '@/components/EmailCodeForm';
import { WalletSignIn } from '@/components/WalletSignIn';
import styles from './signin.module.css';

export default function SignInPage() {
  const [error, setError] = useState('');
  useEffect(() => { if (new URLSearchParams(window.location.search).has('error')) setError('We couldn’t finish signing you in. Please try again.'); }, []);
  return <main className={styles.page}><div className={styles.card}>
    <div className={styles.brand}><span>r</span> rivet<span className={styles.brandDot}>.</span></div>
    <div className={styles.heading}><span className={styles.eyebrow}>YOUR WORKSPACE IS WAITING</span><h1>Good to have you here.</h1><p>Your code, your backups, and a little more peace of mind.</p></div>
    <button type="button" className={`btn btn--secondary ${styles.github}`} onClick={() => signIn('github', { callbackUrl: '/dashboard' })}><Github size={18} aria-hidden="true" /> Continue with GitHub</button>
    <div className={styles.divider}>or use your email</div>
    <EmailCodeForm />
    <div className={styles.divider}>or use your linked wallet</div>
    <WalletSignIn />
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.footer}><ShieldCheck size={16} aria-hidden="true" /><p>Use your linked recovery email to return to an existing account. New here? Connect GitHub later when you’re ready to back up.</p></div>
  </div></main>;
}
