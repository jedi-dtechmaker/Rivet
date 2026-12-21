import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { accountRecoveryProof } from '@/lib/recovery-proof';

export const forgeHeaders = {
  'Cache-Control': 'private, no-store',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
};

export async function forgeAccount() {
  const session = await getServerSession(authOptions);
  if (!session) return null;
  const userId = session.user?.rivetUserId || session.user?.id;
  if (!userId) return null;
  const user = session.user?.rivetUserId
    ? await prisma.user.findUnique({ where: { id: session.user.rivetUserId } })
    : await prisma.user.findUnique({ where: { githubId: session.user.id } });
  return user ? { session, user } : null;
}

export async function forgeRepositories(userId: string) {
  return prisma.repository.findMany({
    where: { userId, isBackedUp: true, isPrivate: false },
    select: { id: true, fullName: true, commitCount: true, lastBackupCid: true, updatedAt: true },
    orderBy: { updatedAt: 'desc' },
  });
}

export async function forgeProof(userId: string, repositoryId: string) {
  const proof = await accountRecoveryProof(userId, repositoryId);
  if (!proof) return null;
  return proof;
}

export function forgeGateway() {
  return process.env.RIVET_IPFS_GATEWAY || 'https://ipfs.io/ipfs/';
}

export function forgeRpcUrl() {
  return process.env.CKB_TESTNET_RPC_URL || 'https://testnet.ckb.dev/';
}
