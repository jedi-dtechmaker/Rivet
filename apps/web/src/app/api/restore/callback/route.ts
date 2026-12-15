import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { workerAuthorized } from '@/lib/worker-auth';
import { queueNotification } from '@/lib/notifications';

export async function POST(request: Request) {
  if (!workerAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await request.json();
    if (typeof body.jobId !== 'string' || typeof body.repoName !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(body.repoName)) return NextResponse.json({ error: 'Invalid job reference' }, { status: 400 });
    const job = await prisma.workerDispatch.findUnique({ where: { id: body.jobId } });
    if (!job || job.kind !== 'restore' || !['queued', 'completed'].includes(job.state)) return NextResponse.json({ error: 'Restore job not found' }, { status: 404 });
    await queueNotification(`restore:${job.id}`, job.userId, 'recoverySucceeded', body.repoName);
    await prisma.workerDispatch.updateMany({ where: { id: job.id, kind: 'restore', state: 'queued' }, data: { state: 'completed' } });
    return NextResponse.json({ acknowledged: true });
  } catch { return NextResponse.json({ error: 'Could not record restore completion.' }, { status: 503 }); }
}
