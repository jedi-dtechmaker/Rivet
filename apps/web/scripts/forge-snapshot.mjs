// Reads selected files from a verified Rivet bundle without checking out or
// executing repository contents. Intended for an isolated background worker.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { materializeBundle, verifyAnchor, verifyBundle } from '../../../packages/cli/src/proof.mjs';

const exec = promisify(execFile);
const git = async (args, cwd, maxBuffer = 1024 * 1024) => exec('git', ['--no-replace-objects', ...args], {
  cwd, timeout: 60_000, maxBuffer, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
});

function validPath(path) {
  return typeof path === 'string' && path.length > 0 && Buffer.byteLength(path) <= 1024 &&
    !/[\x00-\x1f\x7f\\]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
}

/** Verify the anchor and bundle, then list refs or read explicitly selected files. */
export async function readForgeSnapshot(proof, { ref, paths = [], gateway, bundle, rpcUrl = 'https://testnet.ckb.dev/' } = {}) {
  if (!Array.isArray(paths) || paths.length > 20 || paths.some(path => !validPath(path)) || new Set(paths).size !== paths.length) throw new Error('Invalid file selection.');
  if (ref !== undefined && (typeof ref !== 'string' || !/^refs\/heads\/[A-Za-z0-9._/-]{1,240}$/.test(ref))) throw new Error('Invalid branch.');
  await verifyAnchor(proof, rpcUrl);
  return materializeBundle(proof, { gateway, bundle, maxBytes: 50 * 1024 * 1024 }, async bundlePath => {
    await verifyBundle(bundlePath, proof);
    const temp = await mkdtemp(join(tmpdir(), 'rivet-forge-'));
    try {
      const repo = join(temp, 'snapshot.git');
      await git(['clone', '--mirror', '--', bundlePath, repo], temp);
      const { stdout } = await git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'], repo);
      const refs = stdout.trim().split('\n').filter(Boolean).map(line => {
        const [name, commit] = line.split(' ');
        return { name, commit };
      });
      if (!ref) return { refs, legacy: proof.protocol === 'rivet-backup-proof-v1' };
      const branch = refs.find(entry => entry.name === ref);
      if (!branch || !/^[a-f0-9]{40,64}$/.test(branch.commit)) throw new Error('Branch is not present in this backup.');
      if (paths.length === 0) {
        const listing = await git(['ls-tree', '-r', '-z', '--name-only', branch.commit], repo);
        const names = listing.stdout.split('\0').filter(validPath);
        return { ref, commit: branch.commit, paths: names.slice(0, 2000), truncated: names.length > 2000, legacy: proof.protocol === 'rivet-backup-proof-v1' };
      }
      const files = [];
      let total = 0;
      for (const path of paths) {
        const object = `${branch.commit}:${path}`;
        const { stdout: sizeText } = await git(['cat-file', '-s', object], repo);
        const size = Number(sizeText.trim());
        if (!Number.isSafeInteger(size) || size < 0 || size > 40_000 || (total += size) > 80_000) throw new Error('Selected files exceed the size limit.');
        const { stdout: content } = await git(['cat-file', 'blob', object], repo, 80_001);
        if (content.includes('\0') || content.includes('\ufffd') || Buffer.byteLength(content) !== size) throw new Error('Only UTF-8 text files can be selected.');
        files.push({ path, content });
      }
      return { ref, commit: branch.commit, files, legacy: proof.protocol === 'rivet-backup-proof-v1' };
    } finally { await rm(temp, { recursive: true, force: true }); }
  });
}
