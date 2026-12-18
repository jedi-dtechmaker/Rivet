import { randomBytes, randomUUID } from 'node:crypto';
import { ccc } from '@ckb-ccc/core';
import { resolveDidCkb } from '@ckb-ccc/did-ckb';
import { Prisma, type VellumBackupClaim } from '@prisma/client';
import type { WriteClaimProps, WriteClaimResult } from '@usevellum/sdk';
import { createTestnetClient } from './ckb-server';
import { prisma } from './db';
import { findVellumBackupEvidence, VellumBackupEvidenceError, type RivetBackupClaimPayload } from './vellum-backup-evidence';
import {
  RIVET_BACKUP_SCHEMA_HASH,
  vellumClaimScripts,
  vellumIssuerConfiguration,
  type VellumIssuerConfiguration,
} from './vellum-config';

const LEASE_KEY = 'repository-backup';
const LEASE_MS = 5 * 60 * 1000;
const ACTIVE_STATUSES = ['preparing', 'prepared', 'submitted'] as const;

type EnabledConfiguration = Extract<VellumIssuerConfiguration, { enabled: true }>;
type ClaimWriter = (props: WriteClaimProps<RivetBackupClaimPayload>) => Promise<WriteClaimResult>;

export type PreparedVellumBackupClaim = {
  claimId: ccc.Hex;
  outputIndex: number;
  signedTransaction: ccc.Hex;
  transactionHash: ccc.Hex;
};

export async function createVellumIssuerSigner(
  client: ccc.Client,
  configuration: EnabledConfiguration,
  dependencies: {
    createSigner?: (client: ccc.Client, privateKey: ccc.Hex) => ccc.SignerCkbPrivateKey;
    resolveDid?: typeof resolveDidCkb;
  } = {},
) {
  const signer = (dependencies.createSigner ?? ((value, privateKey) => new ccc.SignerCkbPrivateKey(value, privateKey)))(client, configuration.issuerPrivateKey);
  const issuer = await (dependencies.resolveDid ?? resolveDidCkb)({ client, did: configuration.issuerDid });
  if (!issuer) throw new Error('The Rivet issuer DID is not active.');
  const addresses = await signer.getAddressObjs();
  if (!addresses.some(({ script }) => script.eq(issuer.cell.cellOutput.lock))) {
    throw new Error('The configured issuer credential does not control the live issuer DID.');
  }
  return signer;
}

export async function prepareVellumBackupClaim(
  claim: Pick<VellumBackupClaim, 'subjectDid' | 'payload' | 'issuedAt' | 'nonce'>,
  client: ccc.Client,
  configuration: EnabledConfiguration,
  dependencies: { createSigner?: typeof createVellumIssuerSigner; writeClaim?: ClaimWriter } = {},
): Promise<PreparedVellumBackupClaim> {
  const signer = await (dependencies.createSigner ?? createVellumIssuerSigner)(client, configuration);
  const write = dependencies.writeClaim ?? (async (props: WriteClaimProps<RivetBackupClaimPayload>) => {
    const { writeClaim } = await import('@usevellum/sdk');
    return writeClaim(props);
  });
  const built = await write({
    issuerSigner: signer,
    scripts: vellumClaimScripts,
    input: {
      subject: { did: claim.subjectDid },
      issuerDid: configuration.issuerDid,
      schemaHash: RIVET_BACKUP_SCHEMA_HASH,
      payload: claim.payload as RivetBackupClaimPayload,
      issuedAt: Math.floor(claim.issuedAt.getTime() / 1_000),
      nonce: claim.nonce,
    },
  });
  const transactionHash = built.tx.hash();
  const signed = await signer.signOnlyTransaction(built.tx);
  if (signed.hash() !== transactionHash) throw new Error('The issuer signer changed the prepared transaction.');
  const signedTransaction = ccc.hexFrom(signed.toBytes());
  if (!/^0x[0-9a-f]{64}$/.test(built.claimId) || !Number.isSafeInteger(built.outputIndex)
    || built.outputIndex < 0 || !signed.outputs[built.outputIndex]
    || signedTransaction.length > 2_000_000) {
    throw new Error('The Claim Cell writer returned invalid transaction metadata.');
  }
  return { claimId: built.claimId, outputIndex: built.outputIndex, signedTransaction, transactionHash };
}

function jsonPayload(payload: RivetBackupClaimPayload): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
}

function failureCode(error: unknown) {
  if (error instanceof VellumBackupEvidenceError) return error.code.toUpperCase();
  if (error instanceof Error && /issuer credential|issuer DID/.test(error.message)) return 'ISSUER_CONFIGURATION_INVALID';
  return 'ISSUANCE_UNAVAILABLE';
}

async function queueCandidate(userId: string, repository: string, configuration: EnabledConfiguration, client: ccc.Client) {
  let evidence;
  try { evidence = await findVellumBackupEvidence(userId, repository, configuration.minimumConfirmations, client); }
  catch (error) {
    if (error instanceof VellumBackupEvidenceError && ['not_eligible', 'anchor_pending'].includes(error.code)) return null;
    throw error;
  }
  try {
    return await prisma.vellumBackupClaim.create({ data: {
      repositoryId: evidence.repositoryId,
      userId: evidence.userId,
      subjectDid: evidence.subjectDid,
      issuerDid: configuration.issuerDid,
      schemaHash: RIVET_BACKUP_SCHEMA_HASH,
      nonce: ccc.hexFrom(randomBytes(32)),
      payload: jsonPayload(evidence.payload),
      issuedAt: new Date(evidence.issuedAt * 1_000),
    } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return prisma.vellumBackupClaim.findUnique({ where: { repositoryId: evidence.repositoryId } });
    }
    throw error;
  }
}

export async function acquireVellumIssuerLease(orphanCheckClient?: ccc.Client) {
  let orphanedLease: { repositoryId: string; transactionHash: string } | null = null;
  const acquired = await prisma.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824112)`;
    const now = new Date();
    const lease = await transaction.vellumIssuerLease.findUnique({ where: { key: LEASE_KEY } });
    if (lease?.repositoryId && lease.expiresAt > now) return null;
    let claim = lease?.repositoryId ? await transaction.vellumBackupClaim.findUnique({ where: { repositoryId: lease.repositoryId } }) : null;
    // A repository can be deleted after a signed claim transaction is saved.
    // Keep its issuer inputs reserved until the chain tells us the transaction
    // committed or was rejected; then the orphan lease can be cleared safely.
    if (lease?.repositoryId && !claim && lease.transactionHash) {
      orphanedLease = { repositoryId: lease.repositoryId, transactionHash: lease.transactionHash };
      return null;
    }
    if (!claim || !ACTIVE_STATUSES.includes(claim.status as typeof ACTIVE_STATUSES[number])) {
      claim = await transaction.vellumBackupClaim.findFirst({
        where: { status: { in: [...ACTIVE_STATUSES] } }, orderBy: [{ updatedAt: 'asc' }, { repositoryId: 'asc' }],
      });
    }
    if (!claim) {
      if (lease) await transaction.vellumIssuerLease.delete({ where: { key: LEASE_KEY } });
      return null;
    }
    const token = randomUUID();
    const expiresAt = new Date(now.getTime() + LEASE_MS);
    await transaction.vellumIssuerLease.upsert({
      where: { key: LEASE_KEY },
      create: { key: LEASE_KEY, token, repositoryId: claim.repositoryId, transactionHash: claim.transactionHash, expiresAt },
      update: { token, repositoryId: claim.repositoryId, transactionHash: claim.transactionHash, expiresAt, revision: { increment: 1 } },
    });
    const updated = await transaction.vellumBackupClaim.update({ where: { repositoryId: claim.repositoryId },
      data: { leaseToken: token, revision: { increment: 1 } } });
    return { claim: updated, token };
  });
  const orphaned = orphanedLease as { repositoryId: string; transactionHash: string } | null;
  if (orphaned) {
    try {
      const observed = await (orphanCheckClient ?? createTestnetClient()).getTransaction(orphaned.transactionHash);
      if (observed?.status === 'committed' || observed?.status === 'rejected') {
        await prisma.vellumIssuerLease.deleteMany({ where: { key: LEASE_KEY, repositoryId: orphaned.repositoryId, transactionHash: orphaned.transactionHash } });
      }
    } catch {
      // Keep the reservation when the chain cannot be queried. Releasing it
      // during an outage could allow the issuer inputs to be double-spent.
    }
  }
  return acquired;
}

async function releaseLease(repositoryId: string, token: string) {
  await prisma.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824112)`;
    await transaction.vellumIssuerLease.deleteMany({ where: { key: LEASE_KEY, repositoryId, token } });
    await transaction.vellumBackupClaim.updateMany({ where: { repositoryId, leaseToken: token }, data: { leaseToken: null } });
  });
}

// Release processing ownership, but keep the same repository reserved until its
// signed transaction is resolved. The next tick can observe confirmation without
// letting another claim spend the issuer's still-reserved inputs.
export async function yieldVellumIssuerLease(repositoryId: string, token: string) {
  await prisma.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824112)`;
    await transaction.vellumIssuerLease.updateMany({
      where: { key: LEASE_KEY, repositoryId, token },
      data: { expiresAt: new Date(0) },
    });
    await transaction.vellumBackupClaim.updateMany({
      where: { repositoryId, leaseToken: token }, data: { leaseToken: null },
    });
  });
}

export async function deferVellumBackupClaimPreparation(claim: VellumBackupClaim, token: string, code: string) {
  return prisma.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824112)`;
    const updated = await transaction.vellumBackupClaim.updateMany({
      where: { repositoryId: claim.repositoryId, status: 'preparing', leaseToken: token },
      data: { lastErrorCode: code, leaseToken: null, revision: { increment: 1 } },
    });
    if (updated.count !== 1) return { status: 'busy' as const };
    await transaction.vellumIssuerLease.deleteMany({ where: { key: LEASE_KEY, repositoryId: claim.repositoryId, token } });
    return { status: 'pending' as const, repositoryId: claim.repositoryId };
  });
}

async function markReview(claim: VellumBackupClaim, token: string, code: string) {
  const updated = await prisma.vellumBackupClaim.updateMany({ where: { repositoryId: claim.repositoryId, leaseToken: token },
    data: { status: 'review_required', lastErrorCode: code, leaseToken: null, revision: { increment: 1 } } });
  if (updated.count !== 1) return { status: 'busy' as const };
  await releaseLease(claim.repositoryId, token);
  return { status: 'review_required' as const, repositoryId: claim.repositoryId };
}

async function refreshCandidate(claim: VellumBackupClaim, token: string, configuration: EnabledConfiguration, client: ccc.Client) {
  const repository = await prisma.repository.findUnique({ where: { id: claim.repositoryId }, select: { githubRepoId: true } });
  if (!repository) throw new VellumBackupEvidenceError('anchor_invalid', 'The source repository no longer exists.');
  const evidence = await findVellumBackupEvidence(claim.userId, repository.githubRepoId, configuration.minimumConfirmations, client);
  const updated = await prisma.vellumBackupClaim.updateMany({
    where: { repositoryId: claim.repositoryId, status: 'preparing', leaseToken: token },
    data: { subjectDid: evidence.subjectDid, issuerDid: configuration.issuerDid, schemaHash: RIVET_BACKUP_SCHEMA_HASH,
      payload: jsonPayload(evidence.payload), issuedAt: new Date(evidence.issuedAt * 1_000), lastErrorCode: null, revision: { increment: 1 } },
  });
  if (updated.count !== 1) throw new Error('The claim candidate changed while it was being prepared.');
  return prisma.vellumBackupClaim.findUniqueOrThrow({ where: { repositoryId: claim.repositoryId } });
}

export function persistedVellumClaimTransaction(claim: Pick<VellumBackupClaim,
  'signedTransaction' | 'transactionHash' | 'claimId' | 'outputIndex'>) {
  if (!claim.signedTransaction || !claim.transactionHash || !claim.claimId || claim.outputIndex === null) {
    throw new Error('The persisted Claim Cell transaction is incomplete.');
  }
  if (!/^0x[0-9a-f]{64}$/.test(claim.claimId) || !/^0x[0-9a-f]{64}$/.test(claim.transactionHash)
    || !Number.isSafeInteger(claim.outputIndex) || claim.outputIndex < 0
    || claim.signedTransaction.length > 2_000_000) {
    throw new Error('The persisted Claim Cell transaction metadata is invalid.');
  }
  const transaction = ccc.Transaction.fromBytes(claim.signedTransaction);
  if (transaction.hash() !== claim.transactionHash || !transaction.outputs[claim.outputIndex]) {
    throw new Error('The persisted Claim Cell transaction does not match its saved reference.');
  }
  return transaction;
}

async function verifyPublicationEligibility(claim: VellumBackupClaim, client: ccc.Client) {
  const repository = await prisma.repository.findUnique({ where: { id: claim.repositoryId }, select: { githubRepoId: true } });
  if (!repository) throw new VellumBackupEvidenceError('not_eligible', 'The source repository no longer exists.');
  const configuration = vellumIssuerConfiguration();
  if (!configuration.enabled) throw new VellumBackupEvidenceError('not_eligible', 'Claim issuance is disabled.');
  const evidence = await findVellumBackupEvidence(claim.userId, repository.githubRepoId, configuration.minimumConfirmations, client);
  const saved = claim.payload as RivetBackupClaimPayload;
  if (evidence.subjectDid !== claim.subjectDid || !saved ||
    (Object.keys(evidence.payload) as Array<keyof RivetBackupClaimPayload>).some(key => evidence.payload[key] !== saved[key])) {
    throw new VellumBackupEvidenceError('not_eligible', 'The claim evidence changed after preparation.');
  }
}

export async function reconcilePreparedVellumBackupClaim(
  claim: VellumBackupClaim, token: string, client: ccc.Client,
  verifyEligibility = verifyPublicationEligibility,
) {
  let transaction: ccc.Transaction;
  try { transaction = persistedVellumClaimTransaction(claim); }
  catch { return markReview(claim, token, 'PERSISTED_TRANSACTION_INVALID'); }
  const signedTransaction = claim.signedTransaction!;
  const transactionHash = claim.transactionHash!;
  const outputIndex = claim.outputIndex!;

  const pending = async (code: string) => {
    const updated = await prisma.vellumBackupClaim.updateMany({
      where: { repositoryId: claim.repositoryId, leaseToken: token },
      data: { lastErrorCode: code },
    });
    return updated.count === 1
      ? { status: 'pending' as const, repositoryId: claim.repositoryId }
      : { status: 'busy' as const };
  };
  const reconcileObserved = async (observed: NonNullable<Awaited<ReturnType<ccc.Client['getTransaction']>>>) => {
    if (observed.status === 'rejected') return markReview(claim, token, 'TRANSACTION_REJECTED');
    if (observed.transaction.toHex() !== signedTransaction || !observed.transaction.outputs[outputIndex]) {
      return markReview(claim, token, 'OBSERVED_TRANSACTION_MISMATCH');
    }
    if (observed.status !== 'committed') return null;
    const updated = await prisma.vellumBackupClaim.updateMany({
      where: { repositoryId: claim.repositoryId, leaseToken: token },
      data: { status: 'confirmed', confirmedAt: new Date(), lastErrorCode: null, leaseToken: null, revision: { increment: 1 } },
    });
    if (updated.count !== 1) return { status: 'busy' as const };
    await releaseLease(claim.repositoryId, token);
    return { status: 'confirmed' as const, repositoryId: claim.repositoryId, transactionHash };
  };

  let observed;
  try { observed = await client.getTransaction(transactionHash); }
  catch {
    return pending('RPC_UNAVAILABLE');
  }
  if (observed) {
    const result = await reconcileObserved(observed);
    if (result) return result;
  }
  if (!observed) {
    // A prepared transaction can outlive consent or a change to private.
    // Fail closed immediately before every first broadcast or retry.
    try { await verifyEligibility(claim, client); }
    catch (error) { return pending(failureCode(error)); }
    try {
      const hash = await client.sendTransaction(transaction);
      if (hash !== transactionHash) return markReview(claim, token, 'BROADCAST_HASH_MISMATCH');
    } catch {
      let after;
      try {
        after = await client.getTransaction(transactionHash);
      } catch {
        return pending('BROADCAST_UNCERTAIN');
      }
      if (!after) return pending('BROADCAST_UNCERTAIN');
      const result = await reconcileObserved(after);
      if (result) return result;
    }
  }
  const updated = await prisma.vellumBackupClaim.updateMany({
    where: { repositoryId: claim.repositoryId, leaseToken: token },
    data: { status: 'submitted', lastErrorCode: null, revision: { increment: 1 } },
  });
  return updated.count === 1
    ? { status: 'submitted' as const, repositoryId: claim.repositoryId, transactionHash }
    : { status: 'busy' as const };
}

async function processLease(claim: VellumBackupClaim, token: string, configuration: EnabledConfiguration, client: ccc.Client, verifyEligibility?: typeof verifyPublicationEligibility) {
  let current = claim;
  if (current.status === 'preparing') {
    try { current = await refreshCandidate(current, token, configuration, client); }
    catch (error) {
      if (error instanceof VellumBackupEvidenceError && ['not_eligible', 'anchor_pending', 'service_unavailable', 'subject_changed'].includes(error.code)) {
        return deferVellumBackupClaimPreparation(current, token, failureCode(error));
      }
      return markReview(current, token, failureCode(error));
    }
    let prepared;
    try { prepared = await prepareVellumBackupClaim(current, client, configuration); }
    catch (error) {
      return deferVellumBackupClaimPreparation(current, token, failureCode(error));
    }
    const saved = await prisma.vellumBackupClaim.updateMany({
      where: { repositoryId: current.repositoryId, status: 'preparing', leaseToken: token },
      data: { status: 'prepared', claimId: prepared.claimId, outputIndex: prepared.outputIndex,
        signedTransaction: prepared.signedTransaction, transactionHash: prepared.transactionHash,
        lastErrorCode: null, revision: { increment: 1 } },
    });
    if (saved.count !== 1) return { status: 'busy' as const };
    await prisma.vellumIssuerLease.updateMany({ where: { key: LEASE_KEY, repositoryId: current.repositoryId, token },
      data: { transactionHash: prepared.transactionHash, expiresAt: new Date(Date.now() + LEASE_MS), revision: { increment: 1 } } });
    current = await prisma.vellumBackupClaim.findUniqueOrThrow({ where: { repositoryId: current.repositoryId } });
  }
  return reconcilePreparedVellumBackupClaim(current, token, client, verifyEligibility);
}

export async function discoverVellumBackupClaims(input: { userId?: string; afterId?: string } = {}) {
  const configuration = vellumIssuerConfiguration();
  if (!configuration.enabled) return { nextCursor: null, inspected: 0, queued: 0 };
  const client = createTestnetClient();
  // Keyset pagination must advance even when old anchors remain ineligible.
  // A worker keeps this cursor between ticks and starts another sweep at the end.
  const repositories = await prisma.repository.findMany({
    where: { ...(input.userId ? { userId: input.userId } : {}),
      ...(input.afterId ? { id: { gt: input.afterId } } : {}),
      isPrivate: false, isBackedUp: true, vellumClaim: null,
      user: { vellumIdentity: { is: { isPublic: true } } } },
    select: { id: true, userId: true, githubRepoId: true }, orderBy: { id: 'asc' }, take: 21,
  });
  const page = repositories.slice(0, 20);
  let queued = 0;
  for (const repository of page) {
    try {
      if (await queueCandidate(repository.userId, repository.githubRepoId, configuration, client)) queued += 1;
    } catch (error) {
      // One legacy or temporarily unavailable anchor must not block other users.
      // Eligible evidence is checked again on the next sweep; no invalid claim is created.
      if (!(error instanceof VellumBackupEvidenceError)) throw error;
    }
  }
  return { nextCursor: repositories.length > 20 ? page[page.length - 1].id : null,
    inspected: page.length, queued };
}

export async function runVellumBackupClaimIssuance(
  input: { userId?: string; repository?: string } = {},
  dependencies: { verifyEligibility?: typeof verifyPublicationEligibility } = {},
) {
  const configuration = vellumIssuerConfiguration();
  if (!configuration.enabled) return { status: 'disabled' as const };
  const client = createTestnetClient();
  if (input.userId && input.repository) await queueCandidate(input.userId, input.repository, configuration, client);
  if (input.userId && !input.repository) await discoverVellumBackupClaims({ userId: input.userId });
  const leased = await acquireVellumIssuerLease(client);
  if (!leased) return { status: 'busy' as const };
  try {
    return await processLease(leased.claim, leased.token, configuration, client, dependencies.verifyEligibility);
  } finally {
    // Expiry is crash recovery only, not the normal confirmation polling interval.
    // Token checks prevent an old worker from yielding a newer worker's lease.
    await yieldVellumIssuerLease(leased.claim.repositoryId, leased.token);
  }
}
