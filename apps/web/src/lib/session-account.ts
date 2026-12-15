import type { Session } from 'next-auth';
import { prisma } from '@/lib/db';

export function sessionAccount(session: Session | null) {
  if (session?.user?.rivetUserId) return prisma.user.findUnique({ where: { id: session.user.rivetUserId } });
  if (session?.user?.id) return prisma.user.findUnique({ where: { githubId: session.user.id } });
  return Promise.resolve(null);
}
