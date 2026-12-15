const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { prisma } = require('../src/lib/db.ts');
const { issueEmailCode, verifyEmailCode } = require('../src/lib/email-otp.ts');
const enabled = process.env.RIVET_TEST_EMAIL_OTP === '1';
after(async () => { if (enabled) await prisma.$disconnect(); });
async function reset() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '55439'); assert.equal(url.pathname, '/rivet_otp_test');
  process.env.NEXTAUTH_SECRET = 'isolated-test-otp-secret';
  await prisma.$executeRawUnsafe('TRUNCATE "EmailOtpChallenge", "EmailOtpRequestLimit", "Repository", "User" CASCADE');
}
const verify = (email, challenge, overrides = {}) => verifyEmailCode({ email, ...challenge, purpose: 'signin', code: challenge.code, ...overrides });

test('OTP expires, is purpose-bound, and locks after five wrong guesses', { skip: !enabled }, async () => {
  await reset();
  const challenge = await issueEmailCode('person@example.com', 'signin', null, 'tester');
  const rows = await prisma.$queryRaw`SELECT "codeHash" FROM "EmailOtpChallenge"`;
  assert.notEqual(rows[0].codeHash, challenge.code);
  assert.equal(await verify('person@example.com', challenge, { purpose: 'link', userId: 'someone' }), null);
  const wrong = challenge.code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal(await verify('person@example.com', challenge, { code: wrong }), null);
  assert.equal(await verify('person@example.com', challenge), null);
  assert.equal((await prisma.$queryRaw`SELECT "attempts" FROM "EmailOtpChallenge"`)[0].attempts, 5);
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "User"`).length, 0);
  await reset();
  const expired = await issueEmailCode('person@example.com', 'signin', null, 'tester');
  await prisma.$executeRaw`UPDATE "EmailOtpChallenge" SET "expiresAt" = NOW() - INTERVAL '1 second'`;
  assert.equal(await verify('person@example.com', expired), null);
});

test('resend invalidates the previous code, respects cooldown, and consumption is atomic', { skip: !enabled }, async () => {
  await reset();
  const first = await issueEmailCode('person@example.com', 'signin', null, 'tester');
  assert.equal(await issueEmailCode('person@example.com', 'signin', null, 'tester'), null);
  await prisma.$executeRaw`UPDATE "EmailOtpChallenge" SET "sentAt" = NOW() - INTERVAL '61 seconds'`;
  const second = await issueEmailCode('person@example.com', 'signin', null, 'tester');
  assert.notEqual(second.challengeId, first.challengeId);
  assert.equal(await verify('person@example.com', first), null);
  const results = await Promise.all(Array.from({ length: 4 }, () => verify('person@example.com', second)));
  assert.equal(results.filter(result => result?.user).length, 1);
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "User"`).length, 1);
  assert.equal(await verify('person@example.com', second), null);
  await prisma.$executeRaw`UPDATE "EmailOtpChallenge" SET "sentAt" = NOW() - INTERVAL '61 seconds', "sends" = 5`;
  assert.equal(await issueEmailCode('person@example.com', 'signin', null, 'tester'), null);
});

test('verified email returns the original GitHub-backed account and preserves repository ownership', { skip: !enabled }, async () => {
  await reset();
  await prisma.$executeRaw`INSERT INTO "User" ("id", "githubId", "githubUsername", "updatedAt") VALUES ('original-owner', '123', 'developer', NOW())`;
  await prisma.$executeRaw`INSERT INTO "Repository" ("id", "userId") VALUES ('saved-backup', 'original-owner')`;
  const challenge = await issueEmailCode('recovery@example.com', 'link', 'original-owner', 'tester');
  assert.equal(await verify('recovery@example.com', challenge, { purpose: 'link', userId: 'intruder' }), null);
  assert.equal((await verify('recovery@example.com', challenge, { purpose: 'link', userId: 'original-owner' })).user.id, 'original-owner');
  await prisma.$executeRaw`UPDATE "EmailOtpChallenge" SET "sentAt" = NOW() - INTERVAL '61 seconds'`;
  const login = await issueEmailCode('recovery@example.com', 'signin', null, 'tester');
  assert.equal((await verify('recovery@example.com', login)).user.id, 'original-owner');
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "User"`).length, 1);
  assert.equal((await prisma.$queryRaw`SELECT "userId" FROM "Repository" WHERE "id" = 'saved-backup'`)[0].userId, 'original-owner');
});

test('OTP verification cannot merge accounts or replace an existing recovery email', { skip: !enabled }, async () => {
  await reset();
  await prisma.$executeRaw`INSERT INTO "User" ("id", "email", "updatedAt") VALUES ('first', 'taken@example.com', NOW()), ('second', 'other@example.com', NOW())`;
  const challenge = await issueEmailCode('taken@example.com', 'link', 'second', 'tester');
  assert.ok((await verify('taken@example.com', challenge, { purpose: 'link', userId: 'second' })).error);
  const replacement = await issueEmailCode('new@example.com', 'link', 'second', 'tester');
  assert.ok((await verify('new@example.com', replacement, { purpose: 'link', userId: 'second' })).error);
  assert.equal((await prisma.$queryRaw`SELECT "email" FROM "User" WHERE "id" = 'second'`)[0].email, 'other@example.com');
});
