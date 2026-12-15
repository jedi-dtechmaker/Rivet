import { randomBytes } from 'node:crypto';
import { prisma } from '@/lib/db';
import { verifyWalletProof } from '@/lib/wallet-proof';

export function walletSignInMessage(origin: string, address: string, nonce: string, expiresAt: Date) {
  return ['Sign in to your Rivet account with your linked JoyID wallet.', `Website: ${origin}`,
    'Network: CKB testnet', `Wallet: ${address}`, `Nonce: ${nonce}`, `Expires: ${expiresAt.toISOString()}`,
    'This signature grants access to your Rivet account and its recovery files. It does not authorize spending.'].join('\n');
}

export async function issueWalletSignIn(address: string, origin: string) {
  const user = await prisma.user.findUnique({ where: { ckbAddress: address }, select: { id: true, ckbAddressVerifiedAt: true } });
  if (!user?.ckbAddressVerifiedAt) return null;
  const id = randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 5 * 60_000);
  const message = walletSignInMessage(origin, address, id, expiresAt);
  const rows = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO "WalletSignInChallenge" ("userId", "id", "address", "message", "expiresAt", "createdAt")
    VALUES (${user.id}, ${id}, ${address}, ${message}, ${expiresAt}, ${now})
    ON CONFLICT ("userId") DO UPDATE SET "id" = EXCLUDED."id", "address" = EXCLUDED."address", "message" = EXCLUDED."message", "expiresAt" = EXCLUDED."expiresAt", "createdAt" = EXCLUDED."createdAt"
    WHERE "WalletSignInChallenge"."createdAt" <= ${new Date(now.getTime() - 60_000)} RETURNING "id"`;
  return rows.length ? { challengeId: id, message, expiresAt } : null;
}

export async function consumeWalletSignIn(challengeId: unknown, proofJson: unknown) {
  if (typeof challengeId !== 'string' || !/^[a-f0-9]{64}$/.test(challengeId) || typeof proofJson !== 'string' || proofJson.length > 20000) return null;
  let proof: unknown;
  try { proof = JSON.parse(proofJson); } catch { return null; }
  const rows = await prisma.$queryRaw<{ userId: string; address: string; message: string; expiresAt: Date }[]>`SELECT "userId", "address", "message", "expiresAt" FROM "WalletSignInChallenge" WHERE "id" = ${challengeId}`;
  const challenge = rows[0];
  if (!challenge || challenge.expiresAt <= new Date() || !(await verifyWalletProof(challenge.message, challenge.address, proof))) return null;
  // Recheck the current verified association and consume the challenge atomically.
  const consumed = await prisma.$queryRaw<{ id: string }[]>`DELETE FROM "WalletSignInChallenge" AS c
    WHERE c."id" = ${challengeId} AND c."userId" = ${challenge.userId} AND c."address" = ${challenge.address} AND c."expiresAt" > NOW()
    AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = c."userId" AND u."ckbAddress" = c."address" AND u."ckbAddressVerifiedAt" IS NOT NULL)
    RETURNING c."userId" AS "id"`;
  return consumed[0] || null;
}
