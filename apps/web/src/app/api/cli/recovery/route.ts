import { NextResponse } from 'next/server';
import { cliAccount } from '@/lib/cli-auth';
import { prisma } from '@/lib/db';
import { queueNotification } from '@/lib/notifications';
import { isValidRepoFullName } from '@/lib/backupDispatch';

export async function POST(request: Request) {
  try {
    const account = await cliAccount(request);
    if (!account) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json();
    if (!isValidRepoFullName(body.repository)) return NextResponse.json({ error: 'Invalid repository' }, { status: 400 });
    const repo = await prisma.repository.findFirst({ where: { userId: account.user.id, githubRepoId: { equals: body.repository, mode: 'insensitive' }, isBackedUp: true }, select: { fullName: true } });
    if (!repo) return NextResponse.json({ error: 'Repository not found' }, { status: 404 });
    await queueNotification(`cli-restore:${account.user.id}:${repo.fullName.toLowerCase()}:${Math.floor(Date.now() / 3600000)}`, account.user.id, 'recoverySucceeded', repo.fullName);
    return NextResponse.json({ acknowledged: true });
  } catch { return NextResponse.json({ error: 'Could not record recovery.' }, { status: 503 }); }
}
