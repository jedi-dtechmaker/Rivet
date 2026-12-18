const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');

test('release setup upgrades a legacy schema twice without losing users or backup evidence', { skip: !process.env.RIVET_TEST_DATABASE_URL }, async () => {
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient({ datasources: { db: { url: process.env.RIVET_TEST_DATABASE_URL } } });
  const schema = `release_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(process.env.RIVET_TEST_DATABASE_URL);
  url.searchParams.set('schema', schema);
  try {
    await client.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await client.$executeRawUnsafe(`CREATE TABLE "${schema}"."User" ("id" TEXT PRIMARY KEY, "githubId" TEXT NOT NULL)`);
    await client.$executeRawUnsafe(`CREATE TABLE "${schema}"."Repository" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "${schema}"."User"("id"), "lastBackupCid" TEXT, "ckbTxHash" TEXT)`);
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."User" VALUES ('existing-user', 'existing-github-account')`);
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."Repository" VALUES ('existing-backup', 'existing-user', 'preserved-cid', 'preserved-anchor')`);
    await client.$executeRawUnsafe(`CREATE TABLE "${schema}"."WorkerDispatch" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "${schema}"."User"("id"), "kind" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."WorkerDispatch" ("id", "userId", "kind") VALUES ('existing-job', 'existing-user', 'backup')`);
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const script of ['setup-identity.mjs', 'setup-cota-records.mjs', 'setup-worker-dispatch.mjs', 'setup-vellum.mjs']) {
        execFileSync(process.execPath, [path.join(__dirname, '../scripts', script)], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000 });
      }
    }
    const users = await client.$queryRawUnsafe(`SELECT "id", "githubId", "ckbAddressVerifiedAt" FROM "${schema}"."User"`);
    assert.deepEqual(users, [{ id: 'existing-user', githubId: 'existing-github-account', ckbAddressVerifiedAt: null }]);
    const backups = await client.$queryRawUnsafe(`SELECT * FROM "${schema}"."Repository"`);
    assert.deepEqual(backups, [{ id: 'existing-backup', userId: 'existing-user', lastBackupCid: 'preserved-cid', ckbTxHash: 'preserved-anchor' }]);
    const jobs = await client.$queryRawUnsafe(`SELECT "id", "state", "progress", "checkpoint" FROM "${schema}"."WorkerDispatch"`);
    assert.deepEqual(jobs, [{ id: 'existing-job', state: 'queued', progress: 0, checkpoint: null }]);
    const tables = await client.$queryRawUnsafe('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', schema);
    for (const table of ['WalletChallenge', 'CotaRegistration', 'CotaUpdate', 'WorkerDispatch', 'VellumDidChallenge',
      'VellumIdentityBinding', 'VellumBackupClaim', 'VellumIssuerLease']) assert.ok(tables.some(row => row.table_name === table));
    const constraints = await client.$queryRawUnsafe(
      'SELECT constraint_name FROM information_schema.table_constraints WHERE constraint_schema = $1', schema,
    );
    for (const constraint of ['VellumBackupClaim_status_check', 'VellumBackupClaim_nonce_check',
      'VellumBackupClaim_prepared_check', 'VellumBackupClaim_confirmed_check', 'VellumIssuerLease_revision_check']) {
      assert.ok(constraints.some(row => row.constraint_name === constraint));
    }
    const indexes = await client.$queryRawUnsafe('SELECT indexname FROM pg_indexes WHERE schemaname = $1', schema);
    for (const index of ['VellumIdentityBinding_did_key', 'VellumBackupClaim_claimId_key',
      'VellumBackupClaim_transactionHash_key', 'VellumBackupClaim_status_updatedAt_idx',
      'VellumIssuerLease_repositoryId_key']) assert.ok(indexes.some(row => row.indexname === index));
  } finally {
    await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.$disconnect();
  }
});

test('release and optional Vellum setup complete a fresh Prisma schema and remain repeatable', { skip: !process.env.RIVET_TEST_DATABASE_URL }, async () => {
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient({ datasources: { db: { url: process.env.RIVET_TEST_DATABASE_URL } } });
  const schema = `fresh_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(process.env.RIVET_TEST_DATABASE_URL);
  url.searchParams.set('schema', schema);
  const webRoot = path.join(__dirname, '..');
  try {
    await client.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], {
      cwd: webRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const script of ['release:setup', 'vellum:setup']) {
        execFileSync('pnpm', ['run', script], {
          cwd: webRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000,
        });
      }
    }
    const constraints = await client.$queryRawUnsafe(
      'SELECT constraint_name FROM information_schema.table_constraints WHERE constraint_schema = $1', schema,
    );
    for (const constraint of ['VellumBackupClaim_status_check', 'VellumBackupClaim_revision_check',
      'VellumBackupClaim_nonce_check', 'VellumBackupClaim_prepared_check',
      'VellumBackupClaim_confirmed_check', 'VellumIssuerLease_revision_check']) {
      assert.ok(constraints.some(row => row.constraint_name === constraint));
    }
  } finally {
    await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.$disconnect();
  }
});

test('release setup still refuses a partially constrained Vellum schema', { skip: !process.env.RIVET_TEST_DATABASE_URL }, async () => {
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient({ datasources: { db: { url: process.env.RIVET_TEST_DATABASE_URL } } });
  const schema = `partial_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(process.env.RIVET_TEST_DATABASE_URL);
  url.searchParams.set('schema', schema);
  const webRoot = path.join(__dirname, '..');
  try {
    await client.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], {
      cwd: webRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000,
    });
    await client.$executeRawUnsafe(`ALTER TABLE "${schema}"."VellumIssuerLease" ADD CONSTRAINT "VellumIssuerLease_revision_check" CHECK ("revision" > 0)`);
    assert.throws(() => execFileSync(process.execPath, [path.join(__dirname, '../scripts/setup-vellum.mjs')], {
      env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000,
    }), error => error.status === 1 && error.stderr.toString().includes('partially installed'));
    const constraints = await client.$queryRawUnsafe(
      'SELECT constraint_name FROM information_schema.table_constraints WHERE constraint_schema = $1 AND constraint_name = ANY($2::text[])',
      schema, ['VellumIssuerLease_revision_check', 'VellumBackupClaim_status_check'],
    );
    assert.deepEqual(constraints, [{ constraint_name: 'VellumIssuerLease_revision_check' }]);
  } finally {
    await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.$disconnect();
  }
});

test('Vellum setup upgrades restrictive claim foreign keys without deleting existing claims', { skip: !process.env.RIVET_TEST_DATABASE_URL }, async () => {
  const { PrismaClient } = require('@prisma/client');
  const client = new PrismaClient({ datasources: { db: { url: process.env.RIVET_TEST_DATABASE_URL } } });
  const schema = `vellum_delete_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(process.env.RIVET_TEST_DATABASE_URL);
  url.searchParams.set('schema', schema);
  const setup = () => execFileSync(process.execPath, [path.join(__dirname, '../scripts/setup-vellum.mjs')], {
    env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe', timeout: 30000,
  });
  try {
    await client.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await client.$executeRawUnsafe(`CREATE TABLE "${schema}"."User" ("id" TEXT PRIMARY KEY)`);
    await client.$executeRawUnsafe(`CREATE TABLE "${schema}"."Repository" ("id" TEXT PRIMARY KEY)`);
    setup();
    for (const [name, column, parent] of [
      ['VellumBackupClaim_repositoryId_fkey', 'repositoryId', 'Repository'],
      ['VellumBackupClaim_userId_fkey', 'userId', 'User'],
    ]) {
      await client.$executeRawUnsafe(`ALTER TABLE "${schema}"."VellumBackupClaim" DROP CONSTRAINT "${name}"`);
      await client.$executeRawUnsafe(`ALTER TABLE "${schema}"."VellumBackupClaim" ADD CONSTRAINT "${name}" FOREIGN KEY ("${column}") REFERENCES "${schema}"."${parent}"("id") ON DELETE RESTRICT ON UPDATE CASCADE`);
    }
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."User" VALUES ('test-user')`);
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."Repository" VALUES ('test-repo')`);
    await client.$executeRawUnsafe(`INSERT INTO "${schema}"."VellumBackupClaim" ("repositoryId", "userId", "subjectDid", "issuerDid", "schemaHash", "nonce", "payload", "issuedAt", "updatedAt") VALUES ('test-repo', 'test-user', 'subject', 'issuer', 'schema', '0x${'44'.repeat(32)}', '{}', now(), now())`);
    setup();
    setup();
    const actions = await client.$queryRawUnsafe(`SELECT c.conname, c.confdeltype::text AS action FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1 AND c.conname IN ('VellumBackupClaim_repositoryId_fkey', 'VellumBackupClaim_userId_fkey') ORDER BY c.conname`, schema);
    assert.deepEqual(actions.map(row => row.action), ['c', 'c']);
    const count = await client.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${schema}"."VellumBackupClaim"`);
    assert.equal(count[0].n, 1);
    await client.$executeRawUnsafe(`DELETE FROM "${schema}"."User" WHERE id = 'test-user'`);
    const remaining = await client.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${schema}"."VellumBackupClaim"`);
    assert.equal(remaining[0].n, 0);
  } finally {
    await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.$disconnect();
  }
});
