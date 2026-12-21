import { prisma } from '@/lib/db';

function limit(name: string, fallback: number) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 100000) throw new Error('Invalid worker limit configuration.');
  return value;
}

export async function reserveWorkerDispatch(userId: string, id: string, kind: 'backup' | 'restore', backup?: { repository: string; previousOutpoint?: string | null; deliveryId?: string }, executor: 'github' | 'dedicated' = 'github') {
  if (executor === 'dedicated' && (kind !== 'backup' || !backup?.repository)) throw new Error('Dedicated worker requires a backup repository.');
  const perUser = limit('RIVET_WORKER_USER_HOURLY_LIMIT', 10);
  const perHour = limit('RIVET_WORKER_GLOBAL_HOURLY_LIMIT', 50);
  const perDay = limit('RIVET_WORKER_GLOBAL_DAILY_LIMIT', 200);
  return prisma.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7824103)`;
    const repository = backup?.repository.toLowerCase();
    if (repository) {
      if (backup?.deliveryId) {
        const delivered = await transaction.backupDelivery.findUnique({ where: { id: backup.deliveryId } });
        if (delivered) {
          if (delivered.repository !== repository) throw new Error('Webhook delivery belongs to another repository.');
          const job = await transaction.workerDispatch.findUniqueOrThrow({ where: { id: delivered.jobId } });
          if (job.userId !== userId) throw new Error('Backup job belongs to another account.');
          if (executor === 'dedicated') {
            const rows = await transaction.$queryRaw<{ jobId: string }[]>`SELECT "jobId" FROM "DedicatedWorkerJob" WHERE "jobId" = ${job.id}`;
            if (!rows.length) return { allowed: false, error: 'The existing backup is using GitHub Actions. Wait for it to finish before the pilot.' };
          }
          return { allowed: true, error: '', existing: job };
        }
      }
      const active = await transaction.workerDispatch.findFirst({ where: { repository, state: { in: ['queued', 'prepared'] } }, orderBy: { createdAt: 'asc' } });
      if (active) {
        if (active.userId !== userId) throw new Error('Backup job belongs to another account.');
        if (executor === 'dedicated') {
          const rows = await transaction.$queryRaw<{ jobId: string }[]>`SELECT "jobId" FROM "DedicatedWorkerJob" WHERE "jobId" = ${active.id}`;
          if (!rows.length) return { allowed: false, error: 'The existing backup is using GitHub Actions. Wait for it to finish before the pilot.' };
        }
        if (backup?.deliveryId) {
          await transaction.backupDelivery.create({ data: { id: backup.deliveryId, repository, jobId: active.id } });
          await transaction.workerDispatch.update({ where: { id: active.id }, data: { dirty: true } });
        }
        return { allowed: true, error: '', existing: active };
      }
    }
    const now = Date.now();
    // Do not start an Actions backup while the dedicated worker holds the
    // treasury. The pilot does not automatically release uncertain jobs.
    if (executor === 'github' && kind === 'backup') {
      const tables = await transaction.$queryRaw<{ present: boolean }[]>`SELECT to_regclass('"DedicatedWorkerJob"') IS NOT NULL AS "present"`;
      if (tables[0]?.present) {
        const active = await transaction.$queryRaw<{ jobId: string }[]>`SELECT d."jobId" FROM "DedicatedWorkerJob" d JOIN "WorkerDispatch" w ON w."id" = d."jobId" WHERE d."claimedAt" IS NOT NULL AND w."state" IN ('queued', 'prepared') LIMIT 1`;
        if (active.length) return { allowed: false, error: 'A pilot backup is using the worker. Please try again shortly.' };
      }
    }
    const hour = { gte: new Date(now - 3600000) };
    const day = { gte: new Date(now - 86400000) };
    if (await transaction.workerDispatch.count({ where: { userId, createdAt: hour } }) >= perUser) {
      return { allowed: false, error: 'Your hourly backup and restore limit has been reached. Please try again later.' };
    }
    if (await transaction.workerDispatch.count({ where: { createdAt: hour } }) >= perHour ||
        await transaction.workerDispatch.count({ where: { createdAt: day } }) >= perDay) {
      return { allowed: false, error: 'Rivet has reached its worker budget. Please try again later.' };
    }
    let previousOutpoint = backup?.previousOutpoint ?? null;
    if (repository) {
      const current = await transaction.repository.findFirst({ where: { githubRepoId: { equals: repository, mode: 'insensitive' } } });
      if (!current || current.userId !== userId) throw new Error('Backup repository is not registered to this account.');
      // A callback may have advanced the head since the caller read its repository snapshot.
      previousOutpoint = current.ckbCellOutpoint;
    }
    await transaction.workerDispatch.create({ data: { id, userId, kind, ...(repository ? { repository, previousOutpoint } : {}) } });
    if (executor === 'dedicated') await transaction.$executeRaw`INSERT INTO "DedicatedWorkerJob" ("jobId") VALUES (${id})`;
    if (repository && backup?.deliveryId) await transaction.backupDelivery.create({ data: { id: backup.deliveryId, repository, jobId: id } });
    return { allowed: true, error: '' };
  }, { maxWait: 15000, timeout: 15000 });
}
