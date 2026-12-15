const { CALLBACK_URL, CALLBACK_SECRET, JOB_ID, REPO_NAME } = process.env;
if (!CALLBACK_URL || !CALLBACK_SECRET || !JOB_ID || !REPO_NAME) throw new Error('Restore callback configuration is missing.');
let delivered = false;
for (let attempt = 0; attempt < 3 && !delivered; attempt++) {
  try {
    const response = await fetch(CALLBACK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-backup-secret': CALLBACK_SECRET }, body: JSON.stringify({ jobId: JOB_ID, repoName: REPO_NAME }), signal: AbortSignal.timeout(15000) });
    delivered = response.ok;
  } catch { /* retry the idempotent callback */ }
  if (!delivered && attempt < 2) await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
}
if (!delivered) { console.error('Restore completed, but the completion notification could not be queued.'); process.exitCode = 1; }
