const assert = require('node:assert/strict');
const { test } = require('node:test');
const { vellumFeatureEnabled } = require('../src/lib/vellum-feature.ts');
const { GET: publicGET } = require('../src/app/api/profile/[username]/vellum/route.ts');
const { GET, POST, PATCH, DELETE } = require('../src/app/api/user/vellum/route.ts');
const { POST: challengePOST } = require('../src/app/api/user/vellum/challenge/route.ts');
const { POST: claimsPOST } = require('../src/app/api/user/vellum/claims/route.ts');

test('Vellum is enabled only by the explicit server flag', () => {
  for (const value of [undefined, '', 'false', '0', 'TRUE']) assert.equal(vellumFeatureEnabled({ RIVET_VELLUM_ENABLED: value }), false);
  assert.equal(vellumFeatureEnabled({ RIVET_VELLUM_ENABLED: 'true' }), true);
});

test('disabled Vellum routes return 404 before authentication or database access', async () => {
  const previous = process.env.RIVET_VELLUM_ENABLED;
  delete process.env.RIVET_VELLUM_ENABLED;
  try {
    const request = new Request('https://rivet.example/api/user/vellum', { method: 'POST' });
    const responses = await Promise.all([
      publicGET(request, { params: Promise.resolve({ username: 'sample' }) }),
      GET(), POST(request), PATCH(request), DELETE(request), challengePOST(request), claimsPOST(request),
    ]);
    for (const response of responses) {
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  } finally {
    if (previous === undefined) delete process.env.RIVET_VELLUM_ENABLED;
    else process.env.RIVET_VELLUM_ENABLED = previous;
  }
});
