import NextAuth from 'next-auth';
import { getToken } from 'next-auth/jwt';
import { NextRequest } from 'next/server';
import { makeAuthOptions } from '@/lib/auth';

async function handler(req: NextRequest, context: { params: Promise<{ nextauth: string[] }> }) {
  const { nextauth } = await context.params;
  // Only an existing authenticated session can request an explicit GitHub link.
  const current = nextauth[0] === 'callback' && nextauth[1] === 'github'
    ? await getToken({ req, secret: process.env.NEXTAUTH_SECRET }) : null;
  return NextAuth(req, context, makeAuthOptions(current?.rivetUserId));
}
export { handler as GET, handler as POST };
