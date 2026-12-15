const assert = require('node:assert/strict');
const { test, mock, afterEach } = require('node:test');
const { prisma } = require('../src/lib/db.ts');
const { POST } = require('../src/app/api/worker/claim/route.ts');
const { mkdtemp, copyFile, writeFile, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const names = ['RIVET_WORKER_SECRET', 'RIVET_DEDICATED_PILOT_REPO', 'RIVET_WORKERS_ENABLED'];
const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
afterEach(() => { mock.restoreAll(); for (const name of names) saved[name] === undefined ? delete process.env[name] : process.env[name] = saved[name]; });

test('claim needs a dedicated secret and claims only an enabled pilot job', async () => {
  Object.assign(process.env, { RIVET_WORKER_SECRET: 's'.repeat(32), RIVET_DEDICATED_PILOT_REPO: 'user/source' });
  delete process.env.RIVET_WORKERS_ENABLED;
  const transaction = mock.method(prisma, '$transaction', async callback => {
    let query = 0;
    return callback({ $queryRaw: async () => { query++; return query === 3 ? [{ jobId: 'test-job', repository: 'user/source' }] : []; }, $executeRaw: async () => 1 });
  });
  const req = secret => new Request('https://rivet.example/api/worker/claim', { method: 'POST', headers: { Authorization: `Bearer ${secret}` } });
  assert.equal((await POST(req('wrong'))).status, 401);
  assert.equal(transaction.mock.callCount(), 0);
  const response = await POST(req('s'.repeat(32)));
  assert.deepEqual(await response.json(), { job: { id: 'test-job', repository: 'user/source' } });
});

test('claim does not start a second backup while an existing worker is active', async () => {
  Object.assign(process.env, { RIVET_WORKER_SECRET: 's'.repeat(32), RIVET_DEDICATED_PILOT_REPO: 'user/source' });
  delete process.env.RIVET_WORKERS_ENABLED;
  mock.method(prisma, '$transaction', async callback => {
    let query = 0;
    return callback({ $queryRaw: async () => ++query === 2 ? [{ id: 'active' }] : [], $executeRaw: async () => { throw new Error('must not claim'); } });
  });
  const response = await POST(new Request('https://rivet.example/api/worker/claim', { method: 'POST', headers: { Authorization: `Bearer ${'s'.repeat(32)}` } }));
  assert.deepEqual(await response.json(), { job: null });
});

test('worker rejects plaintext origins and jobs outside the configured pilot', async () => {
  const { workerConfig, claimOne } = await import('../scripts/dedicated-backup-worker.mjs');
  const env = { RIVET_APP_ORIGIN: 'https://rivet.example', RIVET_WORKER_SECRET: 'w'.repeat(32), BACKUP_CALLBACK_SECRET: 'c'.repeat(32), RIVET_DEDICATED_PILOT_REPO: 'user/source', PINATA_JWT: 'test', TREASURY_PRIVATE_KEY: 'test' };
  assert.throws(() => workerConfig({ ...env, RIVET_APP_ORIGIN: 'http://rivet.example' }), /HTTPS/);
  const config = workerConfig(env);
  let call;
  const job = { id: '12345678-1234-4123-8123-123456789012', repository: 'user/source' };
  const result = await claimOne(config, async (url, init) => { call = { url, init }; return Response.json({ job }); });
  assert.deepEqual(result, job);
  assert.equal(call.url.href, 'https://rivet.example/api/worker/claim');
  assert.equal(call.init.redirect, 'error');
  await assert.rejects(claimOne(config, async () => Response.json({ job: { ...job, repository: 'other/repo' } })), /invalid pilot job/);
});

test('pilot runner launches the bundled process with HTTPS callbacks and size limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rivet-runner-test-'));
  const previous = process.env.RIVET_TEST_PROBE_PATH;
  try {
    const modulePath = join(dir, 'dedicated-backup-worker.mjs'), resultPath = join(dir, 'result.json');
    await copyFile(join(__dirname, '../scripts/dedicated-backup-worker.mjs'), modulePath);
    await writeFile(join(dir, 'backup-worker.cjs'), `require('fs').writeFileSync(process.env.RIVET_TEST_PROBE_PATH, JSON.stringify({ repo: process.env.REPO_FULL_NAME, callback: process.env.CALLBACK_URL, https: process.env.RIVET_PILOT_HTTPS_ONLY, maxBundle: process.env.RIVET_PILOT_MAX_BUNDLE_BYTES }));`);
    process.env.RIVET_TEST_PROBE_PATH = resultPath;
    const { launchBackup } = await import(pathToFileURL(modulePath));
    await launchBackup({ origin: 'https://rivet.example', callbackSecret: 'c'.repeat(32), pinata: 'test', treasury: 'test' }, { id: 'test-job', repository: 'user/source' });
    assert.deepEqual(JSON.parse(await readFile(resultPath, 'utf8')), { repo: 'user/source', callback: 'https://rivet.example/api/backup/callback', https: 'true', maxBundle: '20971520' });
  } finally {
    if (previous === undefined) delete process.env.RIVET_TEST_PROBE_PATH; else process.env.RIVET_TEST_PROBE_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
