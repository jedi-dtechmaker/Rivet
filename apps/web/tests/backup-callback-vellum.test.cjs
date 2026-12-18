const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

test('a completed backup is acknowledged even when Vellum cannot be loaded', async () => {
  const originalLoad = Module._load;
  let completed = false;
  Module._load = function (request, parent, isMain) {
    if (request.includes('vellum')) throw new Error('Vellum is unavailable');
    if (request === '@/lib/worker-auth') return { workerAuthorized: () => true };
    if (request === '@/lib/backup-jobs') return {
      completeBackupJob: async () => {
        completed = true;
        return { job: { dirty: false }, replayed: false };
      },
    };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const { POST } = require('../src/app/api/backup/callback/route.ts');
    const request = new Request('https://rivet.example/api/backup/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jobId: 'job-1', repoFullName: 'owner/repo', success: true, ckbTxHash: `0x${'ab'.repeat(32)}` }),
    });
    const response = await POST(request);
    assert.equal(completed, true);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { acknowledged: true, success: true, replayed: false });
  } finally {
    Module._load = originalLoad;
  }
});
