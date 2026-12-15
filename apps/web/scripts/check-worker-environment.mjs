// Read-only compatibility checks apart from a temporary file in the OS temp
// directory. Never prints environment variables, credentials or file contents.
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const results = { node: process.version, supportedNode: Number(process.versions.node.split('.')[0]) === 24 };

try {
  const { stdout } = await run('git', ['--version'], { timeout: 5000 });
  results.git = stdout.trim();
} catch { results.git = null; }

let temp;
try {
  temp = await mkdtemp(join(tmpdir(), 'rivet-check-'));
  const probe = join(temp, 'probe');
  await writeFile(probe, 'ok', { mode: 0o600 });
  await access(probe);
  results.temporaryStorageWritable = true;
  try {
    const stats = await statfs(temp);
    // Filesystem free space may exceed the hosting account's quota.
    results.temporaryFilesystemFreeMiB = Math.floor(stats.bavail * stats.bsize / (1024 * 1024));
  } catch { results.temporaryFilesystemFreeMiB = null; }
} catch { results.temporaryStorageWritable = false; }
finally { if (temp) await rm(temp, { recursive: true, force: true }); }

// Cgroup v2 is common in hosted containers; report only a finite limit.
try {
  const value = (await readFile('/sys/fs/cgroup/memory.max', 'utf8')).trim();
  const bytes = Number(value);
  results.containerMemoryLimitMiB = Number.isSafeInteger(bytes) && bytes > 0 ? Math.floor(bytes / (1024 * 1024)) : null;
} catch { results.containerMemoryLimitMiB = null; }

results.basicChecksPassed = Boolean(results.git && results.temporaryStorageWritable && results.supportedNode);
console.log(JSON.stringify(results, null, 2));
