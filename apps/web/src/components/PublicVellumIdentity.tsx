'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, ExternalLink, Fingerprint, ShieldAlert } from 'lucide-react';
import styles from './VellumIdentity.module.css';

type PublicIdentity = {
  did: string;
  displayName: string | null;
  status: 'verified' | 'controller_changed' | 'inactive' | 'unavailable';
  profileUrl: string;
  reputation: null | {
    policyVersion: string;
    overall: { score: number; maximum: number };
    categories: { id: string; score: number; maximum: number }[];
    evidenceCount: number;
  };
};

const categoryName = (value: string) => value.replaceAll('-', ' ').replace(/\b\w/g, letter => letter.toUpperCase());

const PublicVellumContext = createContext<PublicIdentity | null>(null);

export function PublicVellumProvider({ username, enabled, children }: { username: string; enabled: boolean; children: ReactNode }) {
  const [result, setResult] = useState<{ username: string; identity: PublicIdentity | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(`/api/profile/${encodeURIComponent(username)}/vellum`, { cache: 'no-store', signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then(identity => { if (!controller.signal.aborted) setResult({ username, identity }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [enabled, username]);
  const identity = enabled && result?.username === username ? result.identity : null;
  return <PublicVellumContext.Provider value={identity}>{children}</PublicVellumContext.Provider>;
}

export function PublicVellumBadge() {
  const identity = useContext(PublicVellumContext);
  if (identity?.status !== 'verified') return null;
  return <a href="#public-vellum-title" className={styles.profileBadge}
    title="Vellum identity connected" aria-label="Vellum identity connected. View Vellum identity.">
    <Fingerprint size={16} aria-hidden="true" />
  </a>;
}

export function PublicVellumIdentity() {
  const identity = useContext(PublicVellumContext);
  if (!identity) return null;
  return <section className={styles.publicPanel} aria-labelledby="public-vellum-title">
    <div className={styles.publicHeading}>
      <span className={styles.icon}><Fingerprint size={22} aria-hidden="true" /></span>
      <div><p>Vellum identity</p><h2 id="public-vellum-title">{identity.displayName || 'Linked identity'}</h2></div>
      {identity.status === 'verified' && <span className={styles.verified}><CheckCircle2 size={14} aria-hidden="true" /> Controller verified</span>}
    </div>
    <code className={styles.did}>{identity.did}</code>
    {identity.status !== 'verified' && <p className={styles.warning}><ShieldAlert size={16} aria-hidden="true" />
      {identity.status === 'controller_changed' ? 'The identity controller changed after it was linked.'
        : identity.status === 'inactive' ? 'The linked identity is no longer active.'
          : 'The identity controller is temporarily unavailable.'}</p>}
    {identity.reputation && <div className={styles.reputation}>
      <div className={styles.score}><strong>{identity.reputation.overall.score}</strong><span>of {identity.reputation.overall.maximum}<small>Vellum reputation</small></span></div>
      <div className={styles.categories}>{identity.reputation.categories.map(category => <span key={category.id}>
        <small>{categoryName(category.id)}</small><strong>{category.score}</strong><em>/ {category.maximum}</em>
      </span>)}</div>
      <p>{identity.reputation.evidenceCount} accepted evidence item{identity.reputation.evidenceCount === 1 ? '' : 's'} under {identity.reputation.policyVersion}.</p>
    </div>}
    <a className="btn btn--secondary" href={identity.profileUrl} target="_blank" rel="noreferrer">View Vellum evidence <ExternalLink size={14} aria-hidden="true" /></a>
  </section>;
}
