const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test, mock, afterEach } = require('node:test');
const { prisma } = require('../src/lib/db.ts');
const { authOptions, makeAuthOptions } = require('../src/lib/auth.ts');
const nextAuth = require('next-auth/next');
const nodemailer = require('nodemailer');
const { POST } = require('../src/app/api/auth/email-request/route.ts');
const { otpEmail, backupNotificationEmail } = require('../src/lib/email-templates.ts');
const initial = { ...process.env };
const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_FROM', 'NEXTAUTH_URL', 'NEXTAUTH_SECRET', 'RIVET_ANALYTICS_ENABLED', 'VERCEL', 'EMAIL_AUTH_TRUST_PROXY'];
afterEach(() => { mock.restoreAll(); for (const key of keys) { if (initial[key] === undefined) delete process.env[key]; else process.env[key] = initial[key]; } });
function configure() {
  Object.assign(process.env, { SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'user', SMTP_PASSWORD: 'password', EMAIL_FROM: 'Rivet <test@example.com>', NEXTAUTH_URL: 'https://rivet.test', NEXTAUTH_SECRET: 'test-only-email-code-secret', RIVET_ANALYTICS_ENABLED: 'false' });
}
function request(origin = 'https://rivet.test', purpose = 'signin') { return new Request('https://rivet.test/api/auth/email-request', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: ' Person@Example.com ', purpose, userId: 'untrusted-client-user' }) }); }

test('sign-in offers OTP only and rejects malformed verification without a database lookup', async () => {
  const provider = authOptions.providers.find(provider => provider.options?.id === 'email-otp').options;
  assert.equal(authOptions.providers.some(provider => provider.options?.id === 'email-link'), false);
  const transaction = mock.method(prisma, '$transaction', async () => { throw new Error('Should not query malformed codes'); });
  assert.equal(await provider.authorize({ email: 'person@example.com', code: '123', challengeId: 'a'.repeat(64) }), null);
  assert.equal(transaction.mock.callCount(), 0);
});

test('email requests require same origin, configured secrets and server-side request limits', async () => {
  configure();
  const transaction = mock.method(prisma, '$transaction', async fn => fn({ $queryRaw: async () => [] }));
  assert.equal((await POST(request('https://other.test'))).status, 403);
  assert.equal(transaction.mock.callCount(), 0);
  assert.equal((await POST(request())).status, 429);
  delete process.env.NEXTAUTH_SECRET;
  assert.equal((await POST(request())).status, 503);
});

test('email verification sends a six-digit code, stores a keyed hash and returns no code or auth link', async () => {
  configure();
  let stored;
  mock.method(prisma, '$transaction', async fn => fn({
    $queryRaw: async (strings, ...values) => {
      if (strings.join('?').includes('INSERT INTO "EmailOtpChallenge"')) { stored = values; return [{ email: values[0] }]; }
      return [{ key: 'allowed' }];
    }, $executeRaw: async () => 1,
  }));
  let message;
  mock.method(nodemailer, 'createTransport', config => { assert.equal(config.requireTLS, true); return { sendMail: async mail => { message = mail; } }; });
  const response = await POST(request());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(message.to, 'person@example.com');
  const code = message.text.match(/\n\n(\d{6})\n\n/)?.[1];
  assert.ok(code);
  assert.match(message.html, /YOUR ONE-TIME CODE/);
  assert.equal(stored[0], 'person@example.com');
  assert.equal(stored[1], body.challengeId);
  assert.equal(stored[2], createHmac('sha256', process.env.NEXTAUTH_SECRET).update(JSON.stringify([body.challengeId, stored[0], 'signin', null, code])).digest('hex'));
  assert.equal(body.code, undefined);
  assert.equal(body.token, undefined);
  assert.doesNotMatch(message.text, /signin\/verify|token=/);
});

test('linking codes require an authenticated account rather than a client-supplied user ID', async () => {
  configure();
  mock.method(nextAuth, 'getServerSession', async () => null);
  const transaction = mock.method(prisma, '$transaction', async () => { throw new Error('Must not issue unauthenticated linking code'); });
  assert.equal((await POST(request('https://rivet.test', 'link'))).status, 401);
  assert.equal(transaction.mock.callCount(), 0);
});

test('email session retains the internal account but clears any stale GitHub access token', async () => {
  const original = prisma.user.findUnique;
  try {
    prisma.user.findUnique = async () => ({ githubId: '123', githubUsername: 'developer' });
    const token = await authOptions.callbacks.jwt({ token: { accessToken: 'stale-token' }, account: { provider: 'email-otp' }, user: { id: 'existing-user' } });
    assert.equal(token.rivetUserId, 'existing-user');
    assert.equal(token.githubId, '123');
    assert.equal(token.accessToken, undefined);
  } finally { prisma.user.findUnique = original; }
});

test('GitHub linking refuses identity replacement and automatic merging', async () => {
  configure();
  const originalUpdate = prisma.user.update, originalFind = prisma.user.findUnique;
  let updates = 0;
  try {
    prisma.user.update = async () => { updates++; return { id: 'mine' }; };
    prisma.user.findUnique = async ({ where }) => where.id ? { githubId: null } : { id: 'other' };
    const signIn = makeAuthOptions('mine').callbacks.signIn;
    const args = { profile: { id: 123, login: 'developer' }, account: { provider: 'github' } };
    assert.equal(await signIn(args), false);
    prisma.user.findUnique = async ({ where }) => where.id ? { githubId: '456' } : null;
    assert.equal(await signIn(args), false);
    assert.equal(updates, 0);
    prisma.user.findUnique = async ({ where }) => where.id ? { githubId: null } : null;
    assert.equal(await signIn(args), true);
    assert.equal(updates, 1);
  } finally { prisma.user.update = originalUpdate; prisma.user.findUnique = originalFind; }
});

test('HTML emails escape repository names and provide readable plain-text alternatives', () => {
  const email = backupNotificationEmail('backupFailed', 'owner/<script>alert(1)</script>', 'https://rivet.test');
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
  assert.match(email.text, /interrupted/);
  assert.match(email.html, /settings#notifications/);
  assert.match(otpEmail('012345', 'link', 'https://rivet.test').text, /012345/);
  assert.throws(() => otpEmail('abc', 'signin', 'https://rivet.test'));
});
