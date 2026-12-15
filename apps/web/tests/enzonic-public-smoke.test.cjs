const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { runSmoke } = require('../scripts/enzonic-public-smoke.cjs');

test('public host smoke check encrypts and restores a Git fixture with its refs intact', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'rivet-smoke-test-'));
  const git = promisify(execFile);
  try {
    const repo = join(temp, 'repository');
    await git('git', ['init', '--initial-branch=main', repo]);
    await writeFile(join(repo, 'example.txt'), 'Public test fixture\n');
    await git('git', ['-C', repo, 'add', 'example.txt']);
    await git('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Fixture']);
    await git('git', ['-C', repo, 'branch', 'feature']);
    const result = await runSmoke(repo);
    assert.equal(result.refsMatch, true);
    assert.equal(result.encryptionRoundTrip, true);
    assert.ok(result.bundleBytes > 0);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
