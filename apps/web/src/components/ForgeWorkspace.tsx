'use client';

import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, FileCode2, Hammer, LoaderCircle, Send, ShieldCheck, Sparkles } from 'lucide-react';
import styles from './ForgeWorkspace.module.css';

type Repository = { id: string; fullName: string; commitCount: number; lastBackupCid: string | null; updatedAt: string };
type Ref = { name: string; commit: string };
type FilePreview = { path: string; content: string };
type Prepared = { ref: string; commit: string; files: FilePreview[] };

async function json<T>(response: Response | Promise<Response>): Promise<T> {
  const resolved = await response;
  const value = await resolved.json();
  if (!resolved.ok) throw new Error(value.error || 'Forge could not complete that request.');
  return value;
}

export function ForgeWorkspace() {
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [repositoryId, setRepositoryId] = useState('');
  const [refs, setRefs] = useState<Ref[]>([]);
  const [ref, setRef] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [question, setQuestion] = useState('');
  const [consent, setConsent] = useState(false);
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const selectedRepository = repositories.find(repository => repository.id === repositoryId);
  const selectedFiles = useMemo(() => new Set(selected), [selected]);

  useEffect(() => {
    json<{ repositories: Repository[] }>(fetch('/api/forge/snapshots', { cache: 'no-store' }))
      .then(value => {
        setRepositories(value.repositories);
        if (value.repositories[0]) setRepositoryId(value.repositories[0].id);
      })
      .catch(failure => setError(failure instanceof Error ? failure.message : 'Forge backups could not load.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!repositoryId) return;
    setRefs([]); setRef(''); setPaths([]); setSelected([]); setPrepared(null); setAnswer(''); setConsent(false); setError('');
    setWorking(true);
    json<{ refs: Ref[] }>(fetch('/api/forge/context', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId, paths: [] }) }))
      .then(value => { setRefs(value.refs); if (value.refs[0]) setRef(value.refs[0].name); })
      .catch(failure => setError(failure instanceof Error ? failure.message : 'Forge could not verify this backup.'))
      .finally(() => setWorking(false));
  }, [repositoryId]);

  useEffect(() => {
    if (!repositoryId || !ref) return;
    setPaths([]); setSelected([]); setPrepared(null); setAnswer(''); setConsent(false); setError('');
    setWorking(true);
    json<{ paths: string[] }>(fetch('/api/forge/context', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId, ref, paths: [] }) }))
      .then(value => setPaths(value.paths))
      .catch(failure => setError(failure instanceof Error ? failure.message : 'Forge could not list this snapshot.'))
      .finally(() => setWorking(false));
  }, [repositoryId, ref]);

  function togglePath(path: string) {
    setPrepared(null); setConsent(false); setSelected(current => current.includes(path) ? current.filter(value => value !== path) : current.length >= 20 ? current : [...current, path]);
  }

  async function prepare() {
    if (!repositoryId || !ref || selected.length === 0) return;
    setWorking(true); setError(''); setAnswer(''); setConsent(false);
    try {
      const value = await json<Prepared>(fetch('/api/forge/context', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId, ref, paths: selected }) }));
      setPrepared(value);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Forge could not prepare this context.'); }
    finally { setWorking(false); }
  }

  async function ask() {
    if (!prepared || !consent || !question.trim()) return;
    setWorking(true); setError(''); setAnswer('');
    try {
      const value = await json<{ answer: string }>(fetch('/api/forge/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repositoryId, ref, paths: prepared.files.map(file => file.path), question, consent: true }) }));
      setAnswer(value.answer);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Forge could not answer this question.'); }
    finally { setWorking(false); }
  }

  return <div className={styles.page}>
    <section className={styles.hero}>
      <span className={styles.eyebrow}>Rivet Forge · Free AI workspace</span>
      <h1>Understand what you backed up.</h1>
      <p>Ask questions about a verified repository snapshot, get file references, and plan your next step. Forge sees only the files you select and never changes your repository.</p>
      <span className={styles.spark} aria-hidden="true" />
    </section>

    <div className={styles.notice}><ShieldCheck size={18} aria-hidden="true" /><span><strong>Privacy boundary.</strong> Recovery files, wallet secrets, encryption keys, and credential files are blocked before anything reaches the AI provider. Review the selected files and approve the context before sending your question.</span></div>

    {error && <div className={styles.error} role="alert">{error}</div>}
    {loading ? <div className={styles.panel}><LoaderCircle size={18} className="spin" /> Loading verified backups…</div> : repositories.length === 0 ? <div className={styles.panel}><BookOpen size={20} aria-hidden="true" /><h2>No public backups yet</h2><p className={styles.meta}>Back up a public repository first. Forge reads verified Rivet snapshots and does not fetch unbacked GitHub files.</p></div> : <>
      <div className={styles.workspace}>
        <section className={styles.panel} aria-labelledby="forge-source-title">
          <div className={styles.panelHeader}><h2 id="forge-source-title">1. Choose a snapshot</h2><Sparkles size={18} color="var(--color-brand-primary)" aria-hidden="true" /></div>
          <label className={styles.label}>Repository<select className={styles.select} value={repositoryId} onChange={event => setRepositoryId(event.target.value)}>{repositories.map(repository => <option key={repository.id} value={repository.id}>{repository.fullName}</option>)}</select></label>
          <label className={styles.label}>Branch<select className={styles.select} value={ref} onChange={event => setRef(event.target.value)} disabled={!refs.length}>{refs.map(item => <option key={item.name} value={item.name}>{item.name.replace('refs/heads/', '')}</option>)}</select></label>
          {selectedRepository && <div className={styles.meta}><span>{selectedRepository.commitCount} commits</span><span>Verified backup</span><span>{new Date(selectedRepository.updatedAt).toLocaleDateString()}</span></div>}
          <div className={styles.notice}><Check size={16} aria-hidden="true" /><span>Forge verifies the CKB anchor and encrypted bundle before reading your selection.</span></div>
        </section>

        <section className={styles.panel} aria-labelledby="forge-files-title">
          <div className={styles.panelHeader}><h2 id="forge-files-title">2. Select files <span className={styles.meta}>({selected.length}/20)</span></h2><FileCode2 size={18} color="var(--color-brand-primary)" aria-hidden="true" /></div>
          {working && !paths.length ? <div className={styles.empty}>Reading the verified snapshot…</div> : paths.length ? <div className={styles.files}>{paths.map(path => <label key={path} className={`${styles.file} ${selectedFiles.has(path) ? styles.fileSelected : ''}`}><input type="checkbox" checked={selectedFiles.has(path)} onChange={() => togglePath(path)} /><span>{path}</span></label>)}</div> : <div className={styles.empty}>Choose a branch to see its text files.</div>}
          <div className={styles.actions}><button type="button" className={styles.primary} disabled={working || selected.length === 0} onClick={prepare}>{working ? <LoaderCircle size={15} className="spin" /> : <Hammer size={15} />}{working ? 'Preparing…' : 'Review context'}</button><span className={styles.meta}>Text files only · 80 KB total</span></div>
        </section>
      </div>

      {prepared && <section className={styles.panel} aria-labelledby="forge-question-title">
        <div className={styles.panelHeader}><h2 id="forge-question-title">3. Ask Forge</h2><Send size={18} color="var(--color-brand-primary)" aria-hidden="true" /></div>
        <div className={styles.contextList}>{prepared.files.map(file => <span key={file.path} className={styles.contextItem}>{file.path} · {file.content.split('\n').length} lines</span>)}</div>
        <details className={styles.preview}><summary>Review the exact context</summary>{prepared.files.map(file => <div key={file.path}><strong>{file.path}</strong><pre>{file.content}</pre></div>)}</details>
        <label className={styles.label}>What do you want to understand?<textarea className={styles.question} value={question} maxLength={4000} onChange={event => setQuestion(event.target.value)} placeholder="Explain the backup flow and point me to the files I should read first." /></label>
        <label className={styles.consent}><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /><span>I reviewed these files and allow Rivet Forge to send this selected context to the free AI provider for this question.</span></label>
        <div className={styles.actions}><button type="button" className={styles.primary} disabled={working || !consent || !question.trim()} onClick={ask}>{working ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />}{working ? 'Thinking…' : 'Ask Forge'}</button><span className={styles.meta}>Forge cannot push, restore, or change code.</span></div>
      </section>}

      {answer && <section className={styles.answer} aria-live="polite"><div className={styles.answerHeader}><h2>Forge response</h2><Sparkles size={18} color="#80dfa3" aria-hidden="true" /></div><pre>{answer}</pre></section>}
    </>}
  </div>;
}
