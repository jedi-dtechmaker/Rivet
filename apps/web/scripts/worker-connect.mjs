import { pathToFileURL } from 'node:url';

// A connectivity probe, not a job worker. It only sends a dedicated credential
// to the configured Rivet origin over HTTPS and never logs its value.
export async function checkConnection({ origin, secret, request = fetch } = {}) {
  let url;
  try {
    const base = new URL(origin);
    if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error();
    url = new URL('/api/worker/health', base);
  } catch { throw new Error('Configure RIVET_APP_ORIGIN as an HTTPS origin.'); }
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Configure a dedicated RIVET_WORKER_SECRET of at least 32 bytes.');
  let response;
  try {
    response = await request(url, { headers: { Authorization: `Bearer ${secret}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch { throw new Error('Rivet could not be reached over HTTPS.'); }
  if (!response.ok) throw new Error('Rivet rejected the worker connection. Check the configured secret and deployment.');
  let payload;
  try { payload = await response.json(); } catch { throw new Error('Rivet returned an invalid worker response.'); }
  if (payload?.ok !== true || payload?.service !== 'rivet-worker' || payload?.protocol !== 1) throw new Error('Rivet returned an invalid worker response.');
  return true;
}

// Call explicitly so tests and future job workers can reuse the probe safely.
export async function main() {
  await checkConnection({ origin: process.env.RIVET_APP_ORIGIN, secret: process.env.RIVET_WORKER_SECRET });
  console.log('Authenticated HTTPS connection to Rivet succeeded.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
