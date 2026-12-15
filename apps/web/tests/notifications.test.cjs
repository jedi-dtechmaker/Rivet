const assert = require('node:assert/strict');
const { test, mock, afterEach } = require('node:test');
const { prisma } = require('../src/lib/db.ts');
const notifications = require('../src/lib/notifications.ts');
const nodemailer = require('nodemailer');
const cron = require('../src/app/api/notifications/cron/route.ts');
const previous = { ...process.env };
afterEach(() => {
  mock.restoreAll();
  for (const key of ['RIVET_NOTIFICATIONS_ENABLED', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_FROM', 'NEXTAUTH_URL', 'CRON_SECRET', 'BACKUP_CALLBACK_SECRET']) {
    if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
  }
});

test('cron denies missing or invalid secrets without running delivery', async () => {
  process.env.CRON_SECRET = 'test-scheduler-secret';
  assert.equal((await cron.GET(new Request('https://example.test/api/notifications/cron'))).status, 401);
  assert.equal((await cron.GET(new Request('https://example.test/api/notifications/cron', { headers: { authorization: 'Bearer wrong' } }))).status, 401);
  process.env.RIVET_NOTIFICATIONS_ENABLED = 'false';
  assert.equal((await cron.GET(new Request('https://example.test/api/notifications/cron', { headers: { authorization: 'Bearer test-scheduler-secret' } }))).status, 200);
});

test('notification delivery uses verified GitHub primary email only', async () => {
  mock.method(prisma, '$queryRaw', async () => [{ email: null }]);
  mock.method(global, 'fetch', async () => Response.json([
    { email: 'unverified@example.com', primary: true, verified: false },
    { email: 'other@example.com', primary: false, verified: true },
  ]));
  assert.equal(await notifications.verifiedNotificationEmail('user', 'token'), null);
  global.fetch.mock.mockImplementation(async () => Response.json([{ email: 'Person@Example.com', primary: true, verified: true }]));
  assert.equal(await notifications.verifiedNotificationEmail('user', 'token'), 'person@example.com');
});


test('restore completion callback requires worker credentials and a restore job', async () => {
  const route = require('../src/app/api/restore/callback/route.ts');
  process.env.BACKUP_CALLBACK_SECRET = 'callback-secret';
  process.env.RIVET_NOTIFICATIONS_ENABLED = 'true';
  let found = { id: 'job-1', userId: 'user-1', kind: 'restore', state: 'queued' };
  const originalLookup = prisma.workerDispatch.findUnique;
  const originalUpdate = prisma.workerDispatch.updateMany;
  let lookups = 0, updates = 0;
  prisma.workerDispatch.findUnique = async () => { lookups++; return found; };
  prisma.workerDispatch.updateMany = async () => { updates++; return { count: 1 }; };
  const enqueue = mock.method(prisma, '$executeRaw', async () => 1);
  const request = secret => new Request('https://rivet.test/api/restore/callback', { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-backup-secret': secret } : {}) }, body: JSON.stringify({ jobId: 'job-1', repoName: 'repo' }) });
  try {
  assert.equal((await route.POST(request())).status, 401);
  assert.equal(lookups, 0);
  found = { ...found, kind: 'backup' };
  assert.equal((await route.POST(request('callback-secret'))).status, 404);
  assert.equal(enqueue.mock.callCount(), 0);
  found = { ...found, kind: 'restore' };
  assert.equal((await route.POST(request('callback-secret'))).status, 200);
  assert.equal(enqueue.mock.callCount(), 1);
  assert.equal(updates, 1);
  } finally { prisma.workerDispatch.findUnique = originalLookup; prisma.workerDispatch.updateMany = originalUpdate; }
});

test('PostgreSQL queue deduplicates, suppresses changed choices and skips a backup that became fresh', { skip: !process.env.RIVET_TEST_NOTIFICATIONS_DB }, async () => {
  const dbUrl = new URL(process.env.DATABASE_URL);
  assert.equal(dbUrl.hostname, '127.0.0.1', 'Integration test must use isolated localhost database');
  assert.equal(dbUrl.port, '55439', 'Integration test must use dedicated test port');
  assert.equal(dbUrl.pathname, '/rivet_notifications_test', 'Integration test must use dedicated test database');
  process.env.RIVET_NOTIFICATIONS_ENABLED = 'true';
  Object.assign(process.env, { SMTP_HOST: 'smtp.test', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'test', SMTP_PASSWORD: 'test', EMAIL_FROM: 'Rivet <test@example.com>', NEXTAUTH_URL: 'https://rivet.test' });
  const sent = [];
  let mailFails = false;
  mock.method(nodemailer, 'createTransport', () => ({ sendMail: async mail => { if (mailFails) throw new Error('temporary'); sent.push(mail); } }));
  await prisma.$executeRawUnsafe('TRUNCATE "NotificationEvent", "NotificationPreference", "WorkerDispatch", "Repository", "User" CASCADE');
  await prisma.$executeRaw`INSERT INTO "User" ("id") VALUES ('u1')`;
  await prisma.$executeRaw`INSERT INTO "NotificationPreference" ("userId", "email", "backupFailed", "recoverySucceeded", "staleBackup", "updatedAt") VALUES ('u1', 'user@example.com', true, true, true, NOW() - INTERVAL '1 hour')`;
  await prisma.$executeRaw`INSERT INTO "Repository" ("id", "userId", "fullName", "githubRepoId", "isBackedUp", "isPrivate") VALUES ('r1', 'u1', 'owner/repo', 'owner/repo', true, false)`;
  await prisma.$executeRaw`INSERT INTO "WorkerDispatch" ("id", "userId", "repository", "kind", "state", "createdAt") VALUES ('old', 'u1', 'owner/repo', 'backup', 'completed', NOW() - INTERVAL '35 days')`;
  await notifications.queueNotification('fail:1', 'u1', 'backupFailed', 'owner/repo');
  await notifications.queueNotification('fail:1', 'u1', 'backupFailed', 'owner/repo');
  await notifications.queueStaleNotifications();
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "NotificationEvent"`).length, 2);
  await prisma.$executeRaw`INSERT INTO "WorkerDispatch" ("id", "userId", "repository", "kind", "state", "createdAt") VALUES ('fresh', 'u1', 'owner/repo', 'backup', 'unchanged', NOW())`;
  await notifications.deliverNotifications();
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /interrupted/);
  await notifications.queueNotification('restore:1', 'u1', 'recoverySucceeded', 'owner/repo');
  await prisma.$executeRaw`UPDATE "NotificationPreference" SET "recoverySucceeded" = false, "updatedAt" = NOW() WHERE "userId" = 'u1'`;
  await notifications.deliverNotifications();
  assert.equal(sent.length, 1);
  await notifications.queueNotification('disabled:1', 'u1', 'recoverySucceeded', 'owner/repo');
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "NotificationEvent" WHERE "id" = 'disabled:1'`).length, 0);
  await prisma.$executeRaw`UPDATE "NotificationPreference" SET "recoverySucceeded" = true, "updatedAt" = NOW() WHERE "userId" = 'u1'`;
  await notifications.queueNotification('restore:retry', 'u1', 'recoverySucceeded', 'owner/repo');
  mailFails = true;
  await notifications.deliverNotifications();
  assert.equal((await prisma.$queryRaw`SELECT "id" FROM "NotificationEvent" WHERE "id" = 'restore:retry' AND "sentAt" IS NULL`).length, 1);
  await prisma.$executeRaw`UPDATE "NotificationEvent" SET "claimedUntil" = NOW() - INTERVAL '1 second' WHERE "id" = 'restore:retry'`;
  mailFails = false;
  await notifications.deliverNotifications();
  assert.equal(sent.length, 2);
  await prisma.$disconnect();
});
