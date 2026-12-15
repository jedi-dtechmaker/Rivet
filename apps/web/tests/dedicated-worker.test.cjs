const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { GET } = require('../src/app/api/worker/health/route.ts');
const original = process.env.RIVET_WORKER_SECRET;
afterEach(() => { if (original === undefined) delete process.env.RIVET_WORKER_SECRET; else process.env.RIVET_WORKER_SECRET = original; });

test('worker health requires the dedicated secret and does not fall back to other secrets', async () => {
  process.env.RIVET_WORKER_SECRET = 's'.repeat(32);
  const req = token => new Request('https://rivet.example/api/worker/health', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  assert.equal((await GET(req())).status, 401);
  assert.equal((await GET(req('wrong'))).status, 401);
  const result = await GET(req('s'.repeat(32)));
  assert.deepEqual(await result.json(), { ok: true, service: 'rivet-worker', protocol: 1 });
  assert.match(result.headers.get('cache-control'), /no-store/);
  delete process.env.RIVET_WORKER_SECRET;
  assert.equal((await GET(req('s'.repeat(32)))).status, 401);
});

test('worker probe sends credentials only to the configured HTTPS origin and refuses redirects', async () => {
  const { checkConnection } = await import('../scripts/worker-connect.mjs');
  let called = false;
  const request = async (url, init) => {
    called = true;
    assert.equal(url.href, 'https://rivet.example/api/worker/health');
    assert.equal(init.headers.Authorization, `Bearer ${'a'.repeat(32)}`);
    assert.equal(init.redirect, 'error');
    return Response.json({ ok: true, service: 'rivet-worker', protocol: 1 });
  };
  await assert.rejects(checkConnection({ origin: 'http://rivet.example', secret: 'a'.repeat(32), request }), /HTTPS/);
  assert.equal(called, false);
  assert.equal(await checkConnection({ origin: 'https://rivet.example', secret: 'a'.repeat(32), request }), true);
  await assert.rejects(checkConnection({ origin: 'https://rivet.example', secret: 'a'.repeat(32), request: async () => new Response('', { status: 401 }) }), /rejected/);
});
