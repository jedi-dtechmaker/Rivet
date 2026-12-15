import { prisma } from '@/lib/db';
import { createTestnetClient } from '@/lib/ckb-server';
import { checkBackupAnchor } from '@/lib/backup-anchor';

export async function accountRecoveryProof(userId: string, repositoryId: string) {
  const repo = await prisma.repository.findFirst({ where: { id: repositoryId, userId, isBackedUp: true, isPrivate: false } });
  if (!repo) return null;
  if (!repo.ckbTxHash || !repo.ckbCellOutpoint || !repo.lastBackupCid || !/^[a-f0-9]{64}$/i.test(repo.encryptionKey || '') || !/^[a-f0-9]{24}$/i.test(repo.encryptionIv || '')) throw new Error('Recovery material is unavailable.');
  const [hash, rawIndex, extra] = repo.ckbCellOutpoint.split(':');
  const index = Number(rawIndex);
  if (extra !== undefined || !rawIndex || hash !== repo.ckbTxHash || !Number.isSafeInteger(index) || index < 0) throw new Error('Invalid backup outpoint.');
  const client = createTestnetClient();
  const transaction = await client.getTransaction(repo.ckbTxHash);
  if (transaction?.status !== 'committed' || transaction.transaction.hash() !== repo.ckbTxHash || !transaction.transaction.outputs[index]) throw new Error('Backup is not confirmed.');
  const anchor = checkBackupAnchor(transaction.transaction.outputsData[index], { ipfsCid: repo.lastBackupCid, commitCount: repo.commitCount });
  const header = transaction.blockHash ? await client.getHeaderByHash(transaction.blockHash) : undefined;
  return { name: repo.name, proof: {
    protocol: `rivet-backup-proof-v${anchor.version}`, network: 'ckb-testnet', repository: repo.fullName,
    txHash: repo.ckbTxHash, outputIndex: index, ipfsCid: repo.lastBackupCid, merkleRoot: anchor.merkleRoot,
    ...(anchor.version === 2 ? { refsHash: anchor.refsHash, bundleSha256: anchor.bundleSha256 } : {}),
    commitCount: repo.commitCount, blockHeight: header?.number.toString() || null,
    encryptionKey: repo.encryptionKey, encryptionIv: repo.encryptionIv,
  } };
}
