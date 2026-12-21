import { createRequire } from 'node:module';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const destination = resolve(process.argv[2] || resolve(root, 'dist/rivet-dedicated-worker-pilot'));
const requireFromCli = createRequire(resolve(root, 'packages/cli/package.json'));
const esbuild = requireFromCli('esbuild');

// Do not overwrite any existing output, even if an earlier package failed.
await mkdir(destination, { recursive: false });
await esbuild.build({ entryPoints: [resolve(here, 'backup-worker.mjs')], bundle: true,
  platform: 'node', target: 'node24', format: 'cjs', legalComments: 'eof',
  outfile: resolve(destination, 'backup-worker.cjs') });
await copyFile(resolve(here, 'dedicated-backup-worker.mjs'), resolve(destination, 'dedicated-backup-worker.mjs'));
await writeFile(resolve(destination, 'index.js'), "import('./dedicated-backup-worker.mjs').then(worker => worker.main()).catch(() => { console.error('Dedicated worker failed to start.'); process.exitCode = 1; });\n");
await writeFile(resolve(destination, 'package.json'), JSON.stringify({ name: 'rivet-dedicated-worker-pilot', version: '0.1.0', private: true, engines: { node: '24.x' } }, null, 2) + '\n');
console.log(`Worker pilot package created at ${destination}.`);
