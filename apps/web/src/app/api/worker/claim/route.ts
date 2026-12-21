import { NextResponse } from 'next/server';
import { dedicatedWorkerAuthorized } from '@/lib/dedicated-worker-auth';
import { isValidRepoFullName } from '@/lib/backupDispatch';
import { prisma } from '@/lib/db';

/** Claim at most one pilot job. Uncertain claims require operator review. */
export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!dedicatedWorkerAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
  const pilot = process.env.RIVET_DEDICATED_PILOT_REPO;
  if (process.env.RIVET_WORKERS_ENABLED === 'false' || !isValidRepoFullName(pilot)) return NextResponse.json({ job: null }, { headers });
  try {
    const job = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824103)`;
      // The existing Actions worker and dedicated worker share a treasury.
      // Wait for all other active jobs, including uncertain prior claims.
      const busy = await tx.$queryRaw<{ id: string }[]>`SELECT w."id" FROM "WorkerDispatch" w LEFT JOIN "DedicatedWorkerJob" d ON d."jobId" = w."id" WHERE w."kind" = 'backup' AND w."state" IN ('queued', 'prepared') AND (d."jobId" IS NULL OR d."claimedAt" IS NOT NULL) LIMIT 1`;
      if (busy.length) return null;
      const rows = await tx.$queryRaw<{ jobId: string; repository: string }[]>`SELECT d."jobId", w."repository" FROM "DedicatedWorkerJob" d JOIN "WorkerDispatch" w ON w."id" = d."jobId" WHERE d."claimedAt" IS NULL AND w."kind" = 'backup' AND w."state" = 'queued' AND w."repository" = ${pilot.toLowerCase()} ORDER BY d."createdAt" ASC LIMIT 1 FOR UPDATE OF d`;
      if (!rows.length || !isValidRepoFullName(rows[0].repository)) return null;
      await tx.$executeRaw`UPDATE "DedicatedWorkerJob" SET "claimedAt" = NOW() WHERE "jobId" = ${rows[0].jobId} AND "claimedAt" IS NULL`;
      return { id: rows[0].jobId, repository: rows[0].repository };
    }, { maxWait: 15000, timeout: 15000 });
    return NextResponse.json({ job }, { headers });
  } catch {
    console.error('[worker] Could not claim a pilot backup.');
    return NextResponse.json({ error: 'Worker queue unavailable.' }, { status: 503, headers });
  }
}
