const assert = require('node:assert/strict');
const { test, mock, afterEach } = require('node:test');
const { prisma } = require('../src/lib/db.ts');
const { issueWalletSignIn, consumeWalletSignIn } = require('../src/lib/wallet-signin.ts');
const { authOptions } = require('../src/lib/auth.ts');
const { signedProof, credentialResponse } = require('./joyid-fixture.cjs');

afterEach(() => mock.restoreAll());

test('only a previously verified wallet gets an account-bound sign-in challenge', async () => {
  const original = prisma.user.findUnique;
  prisma.user.findUnique = async () => ({ id: 'owner', ckbAddressVerifiedAt: null });
  try {
  const query = mock.method(prisma, '$queryRaw', async () => [{ id: 'saved' }]);
  assert.equal(await issueWalletSignIn('wallet', 'https://rivet.test'), null);
  assert.equal(query.mock.callCount(), 0);
  prisma.user.findUnique = async () => ({ id: 'owner', ckbAddressVerifiedAt: new Date() });
  const challenge = await issueWalletSignIn('wallet', 'https://rivet.test');
  assert.match(challenge.challengeId, /^[a-f0-9]{64}$/);
  for (const expected of ['https://rivet.test', 'wallet', challenge.challengeId, 'recovery files', 'does not authorize spending']) assert.ok(challenge.message.includes(expected));
  } finally { prisma.user.findUnique = original; }
});

test('a valid proof signs into its account once; replay and a changed wallet fail', async () => {
  const id = 'a'.repeat(64), message = 'Rivet wallet sign-in', address = 'wallet';
  const proof = signedProof(message);
  mock.method(globalThis, 'fetch', async () => credentialResponse(proof, address));
  let available = true, linked = true;
  mock.method(prisma, '$queryRaw', async (strings) => {
    if (strings.join('').includes('SELECT "userId"')) return available ? [{ userId: 'owner', address, message, expiresAt: new Date(Date.now() + 60000) }] : [];
    if (!available || !linked) return [];
    available = false;
    return [{ id: 'owner' }];
  });
  assert.deepEqual(await consumeWalletSignIn(id, JSON.stringify(proof)), { id: 'owner' });
  assert.equal(await consumeWalletSignIn(id, JSON.stringify(proof)), null);
  available = true; linked = false;
  assert.equal(await consumeWalletSignIn(id, JSON.stringify(proof)), null);
  assert.equal(await consumeWalletSignIn(id, JSON.stringify(signedProof('different message'))), null);
  assert.equal(await consumeWalletSignIn('bad', JSON.stringify(proof)), null);
});

test('wallet session resolves the linked account and discards any GitHub token', async () => {
  const original = prisma.user.findUnique;
  prisma.user.findUnique = async () => ({ githubId: '123', githubUsername: 'dev', email: 'a@example.com' });
  try {
  const token = await authOptions.callbacks.jwt({ token: { accessToken: 'stale' }, account: { provider: 'wallet-signin' }, user: { id: 'owner' } });
  assert.equal(token.rivetUserId, 'owner');
  assert.equal(token.accessToken, undefined);
  assert.equal(token.githubId, '123');
  } finally { prisma.user.findUnique = original; }
});
