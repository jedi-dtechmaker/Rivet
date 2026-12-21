const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

test('PostgreSQL serializes Rivet claim issuance and enforces one durable claim per repository', {
  skip: !process.env.RIVET_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.RIVET_TEST_DATABASE_URL;
  const { argsToDid } = require('@ckb-ccc/did-ckb');
  const { prisma } = require('../src/lib/db.ts');
  const server = require('../src/lib/ckb-server.ts');
  const serverModule = require.cache[require.resolve('../src/lib/ckb-server.ts')];
  let testClient;
  let claims;
  try {
    serverModule.exports = { ...server, createTestnetClient: () => {
      assert.ok(testClient, 'Only the local mock chain client may be used');
      return testClient;
    } };
    claims = require('../src/lib/vellum-backup-claims.ts');
  } finally { serverModule.exports = server; }
  const { acquireVellumIssuerLease, deferVellumBackupClaimPreparation, yieldVellumIssuerLease, runVellumBackupClaimIssuance } = claims;
  const suffix = randomUUID();
  const user = await prisma.user.create({ data: { githubId: `vellum-${suffix}` } });
  const repositories = await Promise.all(['first', 'second'].map(name => prisma.repository.create({ data: {
    githubRepoId: `owner/${name}-${suffix}`, fullName: `owner/${name}-${suffix}`, name: `${name}-${suffix}`, userId: user.id,
  } })));
  const base = {
    userId: user.id,
    subjectDid: argsToDid(`0x${'11'.repeat(20)}`),
    issuerDid: argsToDid(`0x${'22'.repeat(20)}`),
    schemaHash: `0x${'33'.repeat(32)}`,
    nonce: `0x${'44'.repeat(32)}`,
    payload: { repository: repositories[0].fullName },
    issuedAt: new Date(),
  };
  try {
    await prisma.vellumIssuerLease.deleteMany({ where: { key: 'repository-backup' } });
    await prisma.vellumBackupClaim.create({ data: { ...base, repositoryId: repositories[0].id } });
    await assert.rejects(prisma.vellumBackupClaim.create({ data: { ...base, repositoryId: repositories[0].id } }));
    await prisma.vellumBackupClaim.create({ data: { ...base, repositoryId: repositories[1].id,
      nonce: `0x${'55'.repeat(32)}`, payload: { repository: repositories[1].fullName } } });

    const leases = await Promise.all(Array.from({ length: 8 }, () => acquireVellumIssuerLease()));
    const acquired = leases.filter(Boolean);
    assert.equal(acquired.length, 1);
    assert.equal(await prisma.vellumIssuerLease.count({ where: { key: 'repository-backup' } }), 1);
    assert.equal(await prisma.vellumBackupClaim.count({ where: { leaseToken: { not: null } } }), 1);

    assert.deepEqual(await deferVellumBackupClaimPreparation(acquired[0].claim, acquired[0].token, 'ANCHOR_PENDING'),
      { status: 'pending', repositoryId: acquired[0].claim.repositoryId });
    const next = await acquireVellumIssuerLease();
    assert.ok(next);
    assert.notEqual(next.claim.repositoryId, acquired[0].claim.repositoryId);

    await prisma.vellumIssuerLease.update({ where: { key: 'repository-backup' }, data: { expiresAt: new Date(0) } });
    const resumed = await Promise.all(Array.from({ length: 4 }, () => acquireVellumIssuerLease()));
    const reacquired = resumed.filter(Boolean);
    assert.equal(reacquired.length, 1);
    assert.equal(reacquired[0].claim.repositoryId, next.claim.repositoryId);
    assert.notEqual(reacquired[0].token, next.token);
    // Finishing a tick yields processing ownership immediately, but a stale
    // worker cannot expire its replacement's lease or clear its token.
    await yieldVellumIssuerLease(next.claim.repositoryId, next.token);
    assert.equal(await acquireVellumIssuerLease(), null);
    await yieldVellumIssuerLease(reacquired[0].claim.repositoryId, reacquired[0].token);
    const immediate = await acquireVellumIssuerLease();
    assert.ok(immediate);
    assert.equal(immediate.claim.repositoryId, next.claim.repositoryId);
    await yieldVellumIssuerLease(immediate.claim.repositoryId, immediate.token);

    // Exercise the production runner across two real DB records without a
    // browser, advancing time, or broadcasting any real transaction.
    const { ccc } = require('@ckb-ccc/core');
    const keys = ['RIVET_VELLUM_ENABLED', 'RIVET_VELLUM_ISSUER_ENABLED', 'RIVET_VELLUM_ISSUER_DID',
      'RIVET_VELLUM_ISSUER_CKB_PRIVATE_KEY', 'RIVET_VELLUM_MIN_CONFIRMATIONS'];
    const originalEnvironment = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    const transactions = new Map();
    const sent = [];
    const observed = new Map();
    try {
      Object.assign(process.env, {
        RIVET_VELLUM_ENABLED: 'true', RIVET_VELLUM_ISSUER_ENABLED: 'true', RIVET_VELLUM_ISSUER_DID: base.issuerDid,
        RIVET_VELLUM_ISSUER_CKB_PRIVATE_KEY: `0x${'66'.repeat(32)}`, RIVET_VELLUM_MIN_CONFIRMATIONS: '1',
      });
      for (const [index, repository] of repositories.entries()) {
        const tx = ccc.Transaction.from({ version: index, outputs: [{
          capacity: ccc.fixedPointFrom(100), lock: { codeHash: `0x${'77'.repeat(32)}`, hashType: 'type', args: '0x' },
        }], outputsData: ['0x'] });
        transactions.set(tx.hash(), tx);
        await prisma.vellumBackupClaim.update({ where: { repositoryId: repository.id }, data: {
          status: 'prepared', claimId: `0x${String(index + 8).repeat(64)}`, signedTransaction: tx.toHex(),
          transactionHash: tx.hash(), outputIndex: 0,
        } });
      }
      testClient = ({
        getTransaction: async hash => observed.get(hash),
        sendTransaction: async tx => { sent.push(tx.toHex()); return tx.hash(); },
      });
      const submitted = await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} });
      assert.equal(submitted.status, 'submitted');
      const reserved = await prisma.vellumIssuerLease.findUniqueOrThrow({ where: { key: 'repository-backup' } });
      assert.equal(reserved.repositoryId, submitted.repositoryId);
      assert.ok(reserved.expiresAt <= new Date());
      // An uncertain RPC does not release reserved inputs to the other claim.
      testClient = ({ getTransaction: async () => { throw new Error('temporary RPC failure'); } });
      assert.equal((await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} })).status, 'pending');
      testClient = ({
        getTransaction: async hash => observed.get(hash),
        sendTransaction: async tx => { sent.push(tx.toHex()); return tx.hash(); },
      });
      const retried = await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} });
      assert.equal(retried.repositoryId, submitted.repositoryId);
      assert.equal(sent[0], sent[1]);
      observed.set(submitted.transactionHash, { status: 'committed', transaction: transactions.get(submitted.transactionHash) });
      assert.equal((await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} })).status, 'confirmed');
      const second = await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} });
      assert.equal(second.status, 'submitted');
      assert.notEqual(second.repositoryId, submitted.repositoryId);
      observed.set(second.transactionHash, { status: 'committed', transaction: transactions.get(second.transactionHash) });
      assert.equal((await runVellumBackupClaimIssuance({}, { verifyEligibility: async () => {} })).status, 'confirmed');
      assert.equal(await prisma.vellumBackupClaim.count({ where: { userId: user.id, status: 'confirmed' } }), 2);
      assert.equal(await prisma.vellumIssuerLease.count({ where: { key: 'repository-backup' } }), 0);
    } finally {
      testClient = undefined;
      for (const key of keys) {
        if (originalEnvironment[key] === undefined) delete process.env[key];
        else process.env[key] = originalEnvironment[key];
      }
    }
  } finally {
    await prisma.vellumIssuerLease.deleteMany({ where: { key: 'repository-backup' } });
    await prisma.vellumBackupClaim.deleteMany({ where: { userId: user.id } });
    await prisma.repository.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});


test('deleting a repository removes its claim and reconciles a committed orphan reservation', {
  skip: !process.env.RIVET_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.RIVET_TEST_DATABASE_URL;
  const { prisma } = require('../src/lib/db.ts');
  const { acquireVellumIssuerLease } = require('../src/lib/vellum-backup-claims.ts');
  const suffix = randomUUID();
  const user = await prisma.user.create({ data: { githubId: `delete-${suffix}` } });
  const repo = await prisma.repository.create({ data: { githubRepoId: `owner/${suffix}`, fullName: `owner/${suffix}`, name: suffix, userId: user.id } });
  try {
    await prisma.vellumIssuerLease.deleteMany({ where: { key: 'repository-backup' } });
    await prisma.vellumBackupClaim.create({ data: { repositoryId: repo.id, userId: user.id,
      subjectDid: 'did:ckb:test', issuerDid: 'did:ckb:issuer', schemaHash: `0x${'33'.repeat(32)}`,
      nonce: `0x${'44'.repeat(32)}`, payload: {}, issuedAt: new Date(), status: 'prepared',
      claimId: `0x${'55'.repeat(32)}`, outputIndex: 0, signedTransaction: '0x00', transactionHash: `0x${'66'.repeat(32)}` } });
    await prisma.vellumIssuerLease.create({ data: { key: 'repository-backup', token: 'test', repositoryId: repo.id,
      transactionHash: `0x${'66'.repeat(32)}`, expiresAt: new Date(0) } });
    await prisma.repository.delete({ where: { id: repo.id } });
    assert.equal(await prisma.vellumBackupClaim.findUnique({ where: { repositoryId: repo.id } }), null);
    testClient = { getTransaction: async () => undefined };
    assert.equal(await acquireVellumIssuerLease(testClient), null);
    assert.ok(await prisma.vellumIssuerLease.findUnique({ where: { key: 'repository-backup' } }));
    testClient = { getTransaction: async () => ({ status: 'committed' }) };
    assert.equal(await acquireVellumIssuerLease(testClient), null);
    assert.equal(await prisma.vellumIssuerLease.findUnique({ where: { key: 'repository-backup' } }), null);
    await prisma.user.delete({ where: { id: user.id } });
  } finally {
    await prisma.vellumIssuerLease.deleteMany({ where: { key: 'repository-backup' } });
    await prisma.repository.deleteMany({ where: { userId: user.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
