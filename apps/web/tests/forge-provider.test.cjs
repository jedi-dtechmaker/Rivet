const assert = require('node:assert/strict');
const { test } = require('node:test');
const { askForge } = require('../src/lib/forge-provider.ts');

test('Forge uses only the free model and sends selected files with line numbers', async () => {
  let call;
  const answer = await askForge('What does this do?', [{ path: 'src/app.ts', content: 'const n = 1;\nreturn n;' }], {
    apiKey: 'test-key', request: async (url, options) => {
      call = { url, options, body: JSON.parse(options.body) };
      return Response.json({ choices: [{ message: { content: 'It returns 1 (src/app.ts:2).' } }] });
    },
  });
  assert.equal(answer, 'It returns 1 (src/app.ts:2).');
  assert.equal(call.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(call.body.model, 'openrouter/free');
  assert.deepEqual(JSON.parse(call.body.messages[1].content), { question: 'What does this do?', files: [{ path: 'src/app.ts', lines: '1: const n = 1;\n2: return n;' }] });
});

test('Forge rejects oversized input before calling the provider', async () => {
  let called = false;
  await assert.rejects(askForge('x', [{ path: 'large.txt', content: 'x'.repeat(80_001) }], { apiKey: 'test', request: async () => { called = true; } }), { reason: 'invalid_context' });
  assert.equal(called, false);
});

test('Forge handles missing configuration, quota limits and malformed responses', async () => {
  await assert.rejects(askForge('x', [{ path: 'x', content: 'x' }], { apiKey: '' }), { reason: 'configuration' });
  const args = ['x', [{ path: 'x', content: 'x' }]];
  await assert.rejects(askForge(...args, { apiKey: 'test', request: async () => new Response('', { status: 429 }) }), { reason: 'rate_limit' });
  await assert.rejects(askForge(...args, { apiKey: 'test', request: async () => Response.json({ unexpected: true }) }), { reason: 'unavailable' });
});

test('Forge does not send common recovery and credential files or private key material', async () => {
  let called = false;
  const request = async () => { called = true; };
  for (const file of [
    { path: '.env.production', content: 'example' },
    { path: 'repo-recovery.secret.json', content: '{}' },
    { path: 'src/readme.txt', content: '-----BEGIN PRIVATE KEY-----' },
    { path: 'proof.json', content: JSON.stringify({ encryptionKey: 'a'.repeat(64) }) },
    { path: '../config.ts', content: 'x' },
  ]) await assert.rejects(askForge('x', [file], { apiKey: 'test', request }), { reason: 'sensitive_context' });
  assert.equal(called, false);
});
