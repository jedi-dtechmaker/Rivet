import { NextAuthOptions } from 'next-auth';
import GithubProvider from 'next-auth/providers/github';
import CredentialsProvider from 'next-auth/providers/credentials';
import { verifyEmailCode } from '@/lib/email-otp';
import { prisma, readWithConnectionRetry } from '@/lib/db';
import { recordSignIn } from '@/lib/analytics';
import { consumeWalletSignIn } from '@/lib/wallet-signin';

export function makeAuthOptions(linkUserId?: string): NextAuthOptions {
  return {
    session: { strategy: 'jwt' },
    pages: { signIn: '/signin', error: '/signin' },
    providers: [
      GithubProvider({
        clientId: process.env.GITHUB_ID || '', clientSecret: process.env.GITHUB_SECRET || '',
        httpOptions: { timeout: 30_000 },
        authorization: { params: { scope: 'read:user user:email repo admin:repo_hook' } },
      }),
      CredentialsProvider({
        id: 'email-otp', name: 'Email', credentials: { email: { type: 'email' }, code: { type: 'text' }, challengeId: { type: 'text' } },
        async authorize(credentials) {
          const result = await verifyEmailCode({ email: credentials?.email, code: credentials?.code, challengeId: credentials?.challengeId, purpose: 'signin' });
          if (!result || !('user' in result)) return null;
          await recordSignIn(result.user.id);
          return result.user;
        },
      }),
      CredentialsProvider({
        id: 'wallet-signin', name: 'JoyID', credentials: { challengeId: { type: 'text' }, proof: { type: 'text' } },
        async authorize(credentials) {
          const user = await consumeWalletSignIn(credentials?.challengeId, credentials?.proof);
          if (!user) return null;
          await recordSignIn(user.id);
          return user;
        },
      }),
    ],
    callbacks: {
      async signIn({ profile, account }) {
        if (account?.provider === 'email-otp' || account?.provider === 'wallet-signin') return true;
        if (!profile) return false;
        const githubId = (profile as any).id?.toString();
        const githubUsername = (profile as any).login as string;
        if (!githubId || !/^\d+$/.test(githubId)) return false;
        try {
          const user = await readWithConnectionRetry(async () => {
            if (linkUserId) {
              const current = await prisma.user.findUnique({ where: { id: linkUserId }, select: { githubId: true } });
              if (!current || (current.githubId && current.githubId !== githubId)) throw new Error('Account already has a GitHub identity');
              const existing = await prisma.user.findUnique({ where: { githubId }, select: { id: true } });
              if (existing && existing.id !== linkUserId) throw new Error('GitHub account already linked');
              return prisma.user.update({ where: { id: linkUserId }, data: { githubId, githubUsername }, select: { id: true } });
            }
            return prisma.user.upsert({ where: { githubId }, create: { githubId, githubUsername }, update: githubUsername ? { githubUsername } : {}, select: { id: true } });
          });
          await recordSignIn(user.id);
        } catch {
          console.error('[auth] Could not save the GitHub account.');
          return false;
        }
        return true;
      },
      async jwt({ token, account, profile, user }) {
        if (account?.provider === 'github') {
          token.accessToken = account.access_token;
          token.githubId = (profile as any)?.id?.toString();
          const dbUser = token.githubId ? (await prisma.$queryRaw<{ id: string; email: string | null; githubUsername: string | null }[]>`SELECT "id", "email", "githubUsername" FROM "User" WHERE "githubId" = ${token.githubId}`)[0] : null;
          token.rivetUserId = dbUser?.id;
          token.githubUsername = dbUser?.githubUsername || undefined;
          if (dbUser?.email) token.email = dbUser.email;
        } else if ((account?.provider === 'email-otp' || account?.provider === 'wallet-signin') && user) {
          delete token.accessToken;
          token.rivetUserId = user.id;
          const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { githubId: true, githubUsername: true, email: true } });
          token.githubId = dbUser?.githubId || undefined;
          token.githubUsername = dbUser?.githubUsername || undefined;
          token.email = dbUser?.email || undefined;
        }
        return token;
      },
      async session({ session, token }) {
        session.accessToken = token.accessToken;
        if (session.user) {
          session.user.id = token.githubId;
          session.user.rivetUserId = token.rivetUserId;
          session.user.githubUsername = token.githubUsername;
        }
        return session;
      },
    },
  };
}
export const authOptions = makeAuthOptions();
