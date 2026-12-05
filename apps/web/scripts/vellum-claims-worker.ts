import { existsSync } from 'node:fs';
import { join } from 'node:path';
import dotenv from 'dotenv';

function webDirectory() {
  const cwd = process.cwd();
  if (existsSync(join(cwd, 'prisma', 'schema.prisma'))) return cwd;
  const nested = join(cwd, 'apps', 'web');
  if (existsSync(join(nested, 'prisma', 'schema.prisma'))) return nested;
  throw new Error('Run the worker from the repository root or apps/web.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: vellum:worker [--once]');
    console.log('--once discovers one complete sweep, reconciling the queue after each page, then exits.');
    console.log('Without --once, processes one discovery page and reconciles every 15 seconds.');
    return;
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--once')) {
    console.error('Usage: vellum:worker [--once]');
    process.exitCode = 1;
    return;
  }
  const once = args[0] === '--once';
  const directory = webDirectory();
  dotenv.config({ path: [join(directory, '.env.local'), join(directory, '.env')], quiet: true });
  // Load the environment before modules that create the Prisma connection.
  const { vellumIssuerConfiguration } = await import('../src/lib/vellum-config');
  if (!vellumIssuerConfiguration().enabled) {
    console.log('Vellum claim issuance is disabled; worker stopped.');
    return;
  }
  const { prisma } = await import('../src/lib/db');
  let stopping = false;
  let wake: (() => void) | undefined;
  const stop = () => { stopping = true; wake?.(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const { discoverVellumBackupClaims, runVellumBackupClaimIssuance } = await import('../src/lib/vellum-backup-claims');
    let cursor: string | undefined;
    console.log('Vellum claims worker started.');
    while (!stopping) {
      let failed = false;
      try {
        // Keep advancing past temporarily ineligible candidates so one slow
        // anchor or unavailable DID does not block discovery of later backups.
        const page = await discoverVellumBackupClaims({ afterId: cursor });
        cursor = page.nextCursor ?? undefined;
        console.log(`Vellum claim discovery completed: inspected=${page.inspected}, queued=${page.queued}.`);
      } catch {
        // RPC and database errors can include supplied credentials or URLs.
        console.error('Vellum claim discovery failed; check database configuration and service availability.');
        failed = true;
      }
      try {
        // Reconcile persisted signed transactions even if discovery fails.
        await runVellumBackupClaimIssuance();
        console.log('Vellum claim reconciliation tick completed.');
      } catch {
        console.error('Vellum claim reconciliation failed; check database and issuer configuration and service availability.');
        failed = true;
      }
      if (once && failed) { process.exitCode = 1; break; }
      if (once && !cursor) break;
      if (!once && !stopping) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(done, 15_000);
          function done() { clearTimeout(timer); wake = undefined; resolve(); }
          wake = done;
        });
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await prisma.$disconnect();
    console.log('Vellum claims worker stopped.');
  }
}

main().catch(() => {
  console.error('Vellum claims worker could not start or shut down cleanly. Check its configuration and database availability.');
  process.exitCode = 1;
});
