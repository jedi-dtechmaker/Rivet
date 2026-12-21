import { NextResponse } from 'next/server';
import { createTestnetClient } from '@/lib/ckb-server';
import { parseJoyIdAddress } from '@/lib/wallet-proof';
import { issueWalletSignIn } from '@/lib/wallet-signin';
import { walletRequestOrigin } from '@/lib/wallet-request';

export async function POST(request: Request) {
  let origin: string;
  try { origin = walletRequestOrigin(request); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  try {
    const body = await request.json();
    let address: string;
    try { address = (await parseJoyIdAddress(body?.address, createTestnetClient())).toString(); }
    catch { return NextResponse.json({ error: 'Connect a CKB testnet JoyID wallet.' }, { status: 400 }); }
    const challenge = await issueWalletSignIn(address, origin);
    if (!challenge) return NextResponse.json({ error: 'This wallet could not be used. Check that it was verified on your account, or wait a minute and retry.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(challenge, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    console.error('[auth] Could not prepare wallet sign-in.');
    return NextResponse.json({ error: 'Could not prepare wallet sign-in. Please retry.' }, { status: 503 });
  }
}
