import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import { sessionAccount } from '@/lib/session-account';
import { accountRecoveryProof } from '@/lib/recovery-proof';
import { walletRequestOrigin } from '@/lib/wallet-request';

export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.rivetUserId && !session?.user?.id) return NextResponse.json({ error: 'Sign in to download a recovery file.' }, { status: 401, headers });
    try { walletRequestOrigin(request); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403, headers }); }
    const account = await sessionAccount(session);
    if (!account) return NextResponse.json({ error: 'Account not found.' }, { status: 404, headers });
    const body = await request.json();
    if (typeof body?.repositoryId !== 'string' || body.repositoryId.length > 100) return NextResponse.json({ error: 'Invalid repository.' }, { status: 400, headers });
    const recovery = await accountRecoveryProof(account.id, body.repositoryId);
    if (!recovery) return NextResponse.json({ error: 'Public backup not found for this account.' }, { status: 404, headers });
    const filename = `${recovery.name.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80)}-recovery.secret.json`;
    return new NextResponse(JSON.stringify(recovery.proof, null, 2) + '\n', { headers: { ...headers, 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${filename}"` } });
  } catch { return NextResponse.json({ error: 'Could not verify this backup for export. Try again shortly.' }, { status: 503, headers }); }
}
