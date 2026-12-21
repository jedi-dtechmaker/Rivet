import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: [fileURLToPath(new URL('../.env.local', import.meta.url)), fileURLToPath(new URL('../.env', import.meta.url))], quiet: true });

const expected = {
  VellumDidChallenge: ['id', 'userId', 'did', 'controllerLockHash', 'message', 'expiresAt', 'createdAt'],
  VellumIdentityBinding: ['userId', 'did', 'controllerLockHash', 'isPublic', 'verifiedAt', 'createdAt', 'updatedAt'],
  VellumBackupClaim: ['repositoryId', 'userId', 'subjectDid', 'issuerDid', 'schemaHash', 'nonce', 'payload', 'issuedAt', 'status', 'leaseToken', 'claimId', 'outputIndex', 'signedTransaction', 'transactionHash', 'confirmedAt', 'lastErrorCode', 'revision', 'createdAt', 'updatedAt'],
  VellumIssuerLease: ['key', 'token', 'repositoryId', 'transactionHash', 'expiresAt', 'revision', 'createdAt', 'updatedAt'],
};

const structuralConstraints = [
  'VellumDidChallenge_pkey',
  'VellumDidChallenge_userId_fkey',
  'VellumIdentityBinding_pkey',
  'VellumIdentityBinding_userId_fkey',
  'VellumBackupClaim_pkey',
  'VellumBackupClaim_repositoryId_fkey',
  'VellumBackupClaim_userId_fkey',
  'VellumIssuerLease_pkey',
];

const integrityConstraints = {
  VellumBackupClaim_status_check: `ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "VellumBackupClaim_status_check" CHECK ("status" IN ('preparing', 'prepared', 'submitted', 'confirmed', 'review_required'))`,
  VellumBackupClaim_revision_check: 'ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "VellumBackupClaim_revision_check" CHECK ("revision" > 0)',
  VellumBackupClaim_nonce_check: `ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "VellumBackupClaim_nonce_check" CHECK ("nonce" ~ '^0x[0-9a-f]{64}$')`,
  VellumBackupClaim_prepared_check: `ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "VellumBackupClaim_prepared_check" CHECK ("status" IN ('preparing', 'review_required') OR ("claimId" IS NOT NULL AND "outputIndex" IS NOT NULL AND "outputIndex" >= 0 AND "signedTransaction" IS NOT NULL AND "transactionHash" IS NOT NULL))`,
  VellumBackupClaim_confirmed_check: `ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "VellumBackupClaim_confirmed_check" CHECK (("status" = 'confirmed' AND "confirmedAt" IS NOT NULL) OR ("status" <> 'confirmed' AND "confirmedAt" IS NULL))`,
  VellumIssuerLease_revision_check: 'ALTER TABLE "VellumIssuerLease" ADD CONSTRAINT "VellumIssuerLease_revision_check" CHECK ("revision" > 0)',
};

const expectedConstraints = [...structuralConstraints, ...Object.keys(integrityConstraints)];

const expectedIndexes = [
  'VellumDidChallenge_userId_key',
  'VellumIdentityBinding_did_key',
  'VellumBackupClaim_claimId_key',
  'VellumBackupClaim_transactionHash_key',
  'VellumBackupClaim_status_updatedAt_idx',
  'VellumBackupClaim_subjectDid_idx',
  'VellumIssuerLease_repositoryId_key',
];

async function inspect(client, schema) {
  const rows = await client.$queryRawUnsafe(
    'SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = ANY($2::text[])',
    schema, Object.keys(expected),
  );
  const constraints = await client.$queryRawUnsafe(
    'SELECT constraint_name AS name FROM information_schema.table_constraints WHERE constraint_schema = $1 AND constraint_name = ANY($2::text[])',
    schema, expectedConstraints,
  );
  const indexes = await client.$queryRawUnsafe(
    'SELECT indexname AS name FROM pg_indexes WHERE schemaname = $1 AND indexname = ANY($2::text[])',
    schema, expectedIndexes,
  );
  const present = new Set(rows.map(row => `${row.table_name}.${row.column_name}`));
  const presentConstraints = new Set(constraints.map(row => row.name));
  const presentIndexes = new Set(indexes.map(row => row.name));
  const columnsComplete = Object.entries(expected)
    .every(([table, columns]) => columns.every(column => present.has(`${table}.${column}`)));
  const structureComplete = structuralConstraints.every(name => presentConstraints.has(name))
    && expectedIndexes.every(name => presentIndexes.has(name));
  const presentIntegrityConstraints = Object.keys(integrityConstraints)
    .filter(name => presentConstraints.has(name));
  return {
    complete: columnsComplete && structureComplete
      && presentIntegrityConstraints.length === Object.keys(integrityConstraints).length,
    empty: rows.length === 0,
    prismaInitialized: columnsComplete && structureComplete && presentIntegrityConstraints.length === 0,
  };
}

// Earlier preview installs used RESTRICT, which could block existing deletion.
// Only upgrade the two known foreign keys after verifying their exact targets.
async function upgradeClaimDeletion(transaction, schema) {
  const keys = [
    { name: 'VellumBackupClaim_repositoryId_fkey', column: 'repositoryId', parent: 'Repository' },
    { name: 'VellumBackupClaim_userId_fkey', column: 'userId', parent: 'User' },
  ];
  let changed = false;
  for (const key of keys) {
    const rows = await transaction.$queryRawUnsafe(`
      SELECT c.confdeltype::text AS action, parent.relname AS parent,
        child_col.attname AS child_column, parent_col.attname AS parent_column
      FROM pg_constraint c
      JOIN pg_class child ON child.oid = c.conrelid
      JOIN pg_namespace ns ON ns.oid = child.relnamespace
      JOIN pg_class parent ON parent.oid = c.confrelid
      JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
      JOIN pg_attribute child_col ON child_col.attrelid = child.oid AND child_col.attnum = c.conkey[1]
      JOIN pg_attribute parent_col ON parent_col.attrelid = parent.oid AND parent_col.attnum = c.confkey[1]
      WHERE ns.nspname = $1 AND parent_ns.nspname = $1 AND child.relname = 'VellumBackupClaim'
        AND c.conname = $2 AND c.contype = 'f' AND array_length(c.conkey, 1) = 1
        AND array_length(c.confkey, 1) = 1`, schema, key.name);
    if (rows.length !== 1 || rows[0].parent !== key.parent || rows[0].child_column !== key.column
      || rows[0].parent_column !== 'id' || !['a', 'r', 'c'].includes(rows[0].action)) {
      throw new Error('Vellum claim foreign keys do not match the expected schema.');
    }
    if (rows[0].action !== 'c') {
      await transaction.$executeRawUnsafe(`ALTER TABLE "VellumBackupClaim" DROP CONSTRAINT "${key.name}"`);
      await transaction.$executeRawUnsafe(`ALTER TABLE "VellumBackupClaim" ADD CONSTRAINT "${key.name}" FOREIGN KEY ("${key.column}") REFERENCES "${key.parent}"("id") ON DELETE CASCADE ON UPDATE CASCADE`);
      changed = true;
    }
  }
  return changed;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL in apps/web/.env first.');
  const schema = new URL(process.env.DATABASE_URL).searchParams.get('schema') || 'public';
  const client = new PrismaClient();
  try {
    const installed = await client.$transaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
      await transaction.$executeRawUnsafe("SET LOCAL statement_timeout = '20s'");
      await transaction.$executeRawUnsafe(`SET LOCAL search_path TO "${schema.replaceAll('"', '""')}"`);
      await transaction.$queryRawUnsafe('SELECT 1 FROM pg_advisory_xact_lock(7824110)');
      const before = await inspect(transaction, schema);
      if (before.complete) return upgradeClaimDeletion(transaction, schema);
      if (before.prismaInitialized) {
        for (const statement of Object.values(integrityConstraints)) await transaction.$executeRawUnsafe(statement);
      } else if (before.empty) {
        const sql = await readFile(new URL('../prisma/vellum-integration.sql', import.meta.url), 'utf8');
        for (const statement of sql.split(';').filter(value => value.trim())) await transaction.$executeRawUnsafe(statement);
      } else {
        throw new Error('The Vellum schema is partially installed. Inspect it before applying another upgrade.');
      }
      if (!(await inspect(transaction, schema)).complete) throw new Error('Vellum schema verification failed.');
      await upgradeClaimDeletion(transaction, schema);
      return true;
    }, { maxWait: 15000, timeout: 45000 });
    console.log(installed ? 'Vellum identity and claim schema installed.' : 'Vellum schema is already installed. No changes made.');
  } finally {
    await client.$disconnect();
  }
}

main().catch(error => {
  console.error(error.code ? `Database setup failed (${error.code}). Check database connectivity and permissions.` : error.message);
  process.exitCode = 1;
});
