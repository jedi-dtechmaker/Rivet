import { isIP } from 'node:net';
import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { issueEmailCode, normalizeEmail, type EmailPurpose } from '@/lib/email-otp';
import { mailConfig, sendTransactionalEmail } from '@/lib/mail';
import { otpEmail } from '@/lib/email-templates';

export async function POST(request: Request) {
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!mailConfig() || !baseUrl || !process.env.NEXTAUTH_SECRET) return NextResponse.json({ error: 'Email sign-in is not configured yet.' }, { status: 503 });
  let expectedOrigin: string;
  try { expectedOrigin = new URL(baseUrl).origin; } catch { return NextResponse.json({ error: 'Email sign-in is not configured yet.' }, { status: 503 }); }
  if (request.headers.get('origin') !== expectedOrigin) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  let body: any;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 }); }
  const email = normalizeEmail(body?.email);
  const purpose: EmailPurpose = body?.purpose || 'signin';
  if (!email || !['signin', 'link'].includes(purpose)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  let userId: string | null = null;
  if (purpose === 'link') {
    const session = await getServerSession(authOptions);
    userId = session?.user?.rivetUserId || null;
    if (!userId && session?.user?.id) userId = (await prisma.user.findUnique({ where: { githubId: session.user.id }, select: { id: true } }))?.id || null;
    if (!userId) return NextResponse.json({ error: 'Sign in before adding a recovery email.' }, { status: 401 });
  }
  // Trust forwarded IPs only when the deployment proxy is known to overwrite them.
  const trustedHeader = process.env.VERCEL === '1' ? request.headers.get('x-vercel-forwarded-for') : process.env.EMAIL_AUTH_TRUST_PROXY === 'true' ? request.headers.get('x-forwarded-for') : null;
  const ip = trustedHeader?.split(',')[0].trim();
  const requester = userId ? `account:${userId}` : ip && isIP(ip) ? `ip:${ip}` : 'unattributed';
  let stage = 'database';
  try {
    const challenge = await issueEmailCode(email, purpose, userId, requester);
    if (!challenge) return NextResponse.json({ error: 'Please wait before requesting another code. If you’ve tried several times, try again later.' }, { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
    stage = 'email delivery';
    try { await sendTransactionalEmail(email, otpEmail(challenge.code, purpose, baseUrl)); }
    catch {
      try { await prisma.$executeRaw`UPDATE "EmailOtpChallenge" SET "consumedAt" = NOW() WHERE "email" = ${email} AND "challengeId" = ${challenge.challengeId}`; } catch { console.error('[auth] Could not invalidate an undelivered email code.'); }
      throw new Error('Email delivery failed.');
    }
    return NextResponse.json({ ok: true, challengeId: challenge.challengeId, expiresIn: 600, retryAfter: 60 }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    console.error(`[auth] Email verification failed during ${stage}.`);
    return NextResponse.json({ error: 'Could not send your code. Please try again shortly.' }, { status: 503 });
  }
}
