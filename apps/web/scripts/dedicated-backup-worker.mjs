import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function workerConfig(env) {
  let origin;
  try {
    const url = new URL(env.RIVET_APP_ORIGIN);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    origin = url.origin;
  } catch { throw new Error('Configure RIVET_APP_ORIGIN as an HTTPS origin.'); }
  const { RIVET_WORKER_SECRET: secret, BACKUP_CALLBACK_SECRET: callbackSecret, RIVET_DEDICATED_PILOT_REPO: repository, PINATA_JWT: pinata, TREASURY_PRIVATE_KEY: treasury } = env;
  if (!secret || Buffer.byteLength(secret) < 32 || !callbackSecret || Buffer.byteLength(callbackSecret) < 32 || !repository || !REPO.test(repository) || !pinata || !treasury) throw new Error('Dedicated worker configuration is incomplete.');
  return { origin, secret, callbackSecret, repository: repository.toLowerCase(), pinata, treasury };
}

export async function claimOne(config, request = fetch) {
  const response = await request(new URL('/api/worker/claim', config.origin), {
    method: 'POST', headers: { Authorization: `Bearer ${config.secret}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('Could not claim a pilot backup.');
  const { job } = await response.json();
  if (job === null) return null;
  if (!job || typeof job.id !== 'string' || !ID.test(job.id) || typeof job.repository !== 'string' || job.repository.toLowerCase() !== config.repository) throw new Error('Received an invalid pilot job.');
  return job;
}

export function launchBackup(config, job) {
  return new Promise((resolve, reject) => {
    const bundledWorker = fileURLToPath(new URL('./backup-worker.cjs', import.meta.url));
    const sourceWorker = fileURLToPath(new URL('./backup-worker.mjs', import.meta.url));
    const child = spawn(process.execPath, [existsSync(bundledWorker) ? bundledWorker : sourceWorker], {
      cwd: fileURLToPath(new URL('.', import.meta.url)), shell: false,
      // The existing worker reports progress to Rivet; its logs may include
      // upstream error text, so do not forward them to the hosting console.
      stdio: 'ignore', env: { ...process.env, REPO_FULL_NAME: job.repository, JOB_ID: job.id,
        CALLBACK_URL: `${config.origin}/api/backup/callback`, CALLBACK_SECRET: config.callbackSecret,
        PINATA_JWT: config.pinata, TREASURY_PRIVATE_KEY: config.treasury,
        RIVET_PILOT_HTTPS_ONLY: 'true', RIVET_PILOT_MAX_REPOSITORY_KIB: '51200', RIVET_PILOT_MAX_BUNDLE_BYTES: '20971520',
        GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), 60 * 60 * 1000);
    child.once('error', () => { clearTimeout(timer); reject(new Error('Could not start the backup process.')); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Backup process interrupted; the job requires reconciliation.')); });
  });
}

export async function main() {
  const config = workerConfig(process.env);
  console.log('Dedicated public-backup pilot worker started.');
  for (;;) {
    try {
      const job = await claimOne(config);
      if (job) {
        console.log('A pilot backup was claimed.');
        await launchBackup(config, job);
        console.log('Pilot backup process finished.');
      }
    } catch { console.error('Worker request or backup failed. Check the job before retrying.'); }
    await new Promise(resolve => setTimeout(resolve, 10_000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('Dedicated worker configuration is invalid.'); process.exitCode = 1; });
}
