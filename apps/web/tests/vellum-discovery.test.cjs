const assert = require('node:assert/strict');
const { afterEach, mock, test } = require('node:test');
const { argsToDid } = require('@ckb-ccc/did-ckb');
const { prisma } = require('../src/lib/db.ts');
const evidence = require('../src/lib/vellum-backup-evidence.ts');
const chain = require('../src/lib/ckb-server.ts');

// Capture boundary mocks while loading discovery, then restore the module cache.
// Node runs each test file in its own process.
let findEvidence;
let createClient;
const evidenceModule = require.cache[require.resolve('../src/lib/vellum-backup-evidence.ts')];
const chainModule = require.cache[require.resolve('../src/lib/ckb-server.ts')];
let discoverVellumBackupClaims;
try {
  evidenceModule.exports = { ...evidence, findVellumBackupEvidence: (...args) => findEvidence(...args) };
  chainModule.exports = { ...chain, createTestnetClient: (...args) => createClient(...args) };
  ({ discoverVellumBackupClaims } = require('../src/lib/vellum-backup-claims.ts'));
} finally {
  evidenceModule.exports = evidence;
  chainModule.exports = chain;
}

const originalEnvironment = { ...process.env };
const replacements = [];
function replace(target, key, implementation) {
  replacements.push([target, key, target[key]]);
  target[key] = mock.fn(implementation);
  return target[key];
}
afterEach(() => {
  for (const [target, key, original] of replacements.splice(0).reverse()) target[key] = original;
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  findEvidence = undefined;
  createClient = undefined;
  mock.restoreAll();
});

function enableIssuer() {
  process.env.RIVET_VELLUM_ENABLED = 'true';
  process.env.RIVET_VELLUM_ISSUER_ENABLED = 'true';
  process.env.RIVET_VELLUM_ISSUER_DID = argsToDid(`0x${'22'.repeat(20)}`);
  process.env.RIVET_VELLUM_ISSUER_CKB_PRIVATE_KEY = `0x${'33'.repeat(32)}`;
  process.env.RIVET_VELLUM_MIN_CONFIRMATIONS = '6';
  createClient = mock.fn(() => ({ testClient: true }));
}

function candidate(index) {
  const id = `repository-${String(index).padStart(3, '0')}`;
  return { id, userId: `user-${index}`, githubRepoId: `owner/project-${index}` };
}

function eligible(repository) {
  return { repositoryId: repository.id, userId: repository.userId,
    subjectDid: argsToDid(`0x${'11'.repeat(20)}`), issuedAt: 2_000_000_000,
    payload: { github_user_id: '1', github_repository_id: '2', repository: repository.githubRepoId,
      snapshot_tx_hash: `0x${'44'.repeat(32)}`, snapshot_output_index: 0,
      anchor_version: 2, commit_count: 10, backed_up_at: 2_000_000_000 } };
}

test('discovery advances past more than twenty skipped repositories to queue later eligible evidence', async () => {
  enableIssuer();
  const repositories = Array.from({ length: 26 }, (_, index) => candidate(index));
  const pages = [];
  replace(prisma.repository, 'findMany', async query => {
    pages.push(query);
    return repositories.filter(repository => !query.where.id || repository.id > query.where.id.gt).slice(0, query.take);
  });
  findEvidence = mock.fn(async (userId, repository, confirmations, client) => {
    assert.equal(confirmations, 6);
    assert.equal(client.testClient, true);
    const saved = repositories.find(value => value.githubRepoId === repository);
    assert.equal(saved.userId, userId);
    if (saved !== repositories.at(-1)) {
      throw new evidence.VellumBackupEvidenceError('not_eligible', 'Historical backup is ineligible.');
    }
    return eligible(saved);
  });
  const created = replace(prisma.vellumBackupClaim, 'create', async ({ data }) => data);

  const first = await discoverVellumBackupClaims();
  assert.deepEqual(first, { nextCursor: repositories[19].id, inspected: 20, queued: 0 });
  const second = await discoverVellumBackupClaims({ afterId: first.nextCursor });
  assert.deepEqual(second, { nextCursor: null, inspected: 6, queued: 1 });
  assert.equal(findEvidence.mock.callCount(), 26);
  assert.equal(created.mock.callCount(), 1);
  assert.equal(created.mock.calls[0].arguments[0].data.repositoryId, repositories.at(-1).id);
  assert.deepEqual(pages[1].where.id, { gt: repositories[19].id });
  assert.equal(pages[0].where.isPrivate, false);
  assert.equal(pages[0].where.isBackedUp, true);
  assert.equal(pages[0].where.vellumClaim, null);
  assert.deepEqual(pages[0].where.user, { vellumIdentity: { is: { isPublic: true } } });
});

test('a malformed legacy anchor does not abort discovery of another eligible backup', async () => {
  enableIssuer();
  const repositories = [candidate(0), candidate(1)];
  replace(prisma.repository, 'findMany', async () => repositories);
  findEvidence = mock.fn(async (_userId, repository) => {
    if (repository === repositories[0].githubRepoId) {
      throw new evidence.VellumBackupEvidenceError('anchor_invalid', 'The saved backup outpoint is invalid.');
    }
    return eligible(repositories[1]);
  });
  const created = replace(prisma.vellumBackupClaim, 'create', async ({ data }) => data);
  assert.deepEqual(await discoverVellumBackupClaims(), { nextCursor: null, inspected: 2, queued: 1 });
  assert.equal(created.mock.callCount(), 1);
  assert.equal(created.mock.calls[0].arguments[0].data.repositoryId, repositories[1].id);
});

test('disabled discovery does not query the database or construct a blockchain client', async () => {
  process.env.RIVET_VELLUM_ISSUER_ENABLED = 'false';
  const queried = replace(prisma.repository, 'findMany', async () => { throw new Error('Unexpected database access'); });
  const created = replace(prisma.vellumBackupClaim, 'create', async () => { throw new Error('Unexpected database write'); });
  createClient = mock.fn(() => { throw new Error('Unexpected blockchain client'); });
  findEvidence = mock.fn(() => { throw new Error('Unexpected evidence lookup'); });
  assert.deepEqual(await discoverVellumBackupClaims(), { nextCursor: null, inspected: 0, queued: 0 });
  for (const boundary of [queried, created, createClient, findEvidence]) assert.equal(boundary.mock.callCount(), 0);
});
