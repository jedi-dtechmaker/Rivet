import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import { verifyEmailCode } from '@/lib/email-otp';
import { walletRequestOrigin } from '@/lib/wallet-request';
import { prisma } from '@/lib/db';

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  let userId = session?.user?.rivetUserId;
  if (!userId && session?.user?.id) userId = (await prisma.user.findUnique({ where: { githubId: session.user.id }, select: { id: true } }))?.id;
  if (!userId) return NextResponse.json({ error: 'Sign in before verifying a recovery email.' }, { status: 401 });
  try { walletRequestOrigin(request); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }); }
  try {
    const body = await request.json();
    const result = await verifyEmailCode({ email: body?.email, code: body?.code, challengeId: body?.challengeId, purpose: 'link', userId });
    if (!result) return NextResponse.json({ error: 'That code is incorrect, expired, or already used. Please request a new code.' }, { status: 400 });
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json({ verified: true, email: result.user.email }, { headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ error: 'Could not verify your email. Please try again.' }, { status: 503 }); }
}
