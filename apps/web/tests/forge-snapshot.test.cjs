const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createCipheriv, randomBytes } = require('node:crypto');

test('Forge reads selected text from the anchored encrypted backup without GitHub', async () => {
  const { git, commitRoot } = await import('../../../packages/cli/src/proof.mjs');
  const { encodeBackupAnchor, refsCommitment, sha256 } = await import('../../../packages/cli/src/anchor.mjs');
  const { readForgeSnapshot } = await import('../scripts/forge-snapshot.mjs');
  const temp = await mkdtemp(join(tmpdir(), 'forge-test-'));
  try {
    const repo = join(temp, 'source'), bundle = join(temp, 'bundle'), encrypted = join(temp, 'encrypted');
    await git(['init', '--initial-branch=main', repo]);
    await git(['config', 'user.name', 'Forge test'], repo);
    await git(['config', 'user.email', 'forge@example.test'], repo);
    await writeFile(join(repo, 'example.txt'), 'hello\nworld\n');
    await git(['add', '.'], repo); await git(['commit', '-m', 'snapshot'], repo);
    await git(['bundle', 'create', bundle, '--all'], repo);
    const commits = (await git(['log', '--all', '--format=%H'], repo)).stdout.trim().split('\n').sort();
    const refs = (await git(['for-each-ref', '--format=%(refname) %(objectname)'], repo)).stdout.trim().split('\n');
    const bytes = await readFile(bundle), key = randomBytes(32), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    await writeFile(encrypted, Buffer.concat([cipher.update(bytes), cipher.final(), cipher.getAuthTag()]));
    const txHash = `0x${'ab'.repeat(32)}`, blockHash = `0x${'cd'.repeat(32)}`;
    const proof = { protocol: 'rivet-backup-proof-v2', network: 'ckb-testnet', txHash, outputIndex: 0,
      merkleRoot: commitRoot(commits), refsHash: refsCommitment(refs), bundleSha256: sha256(bytes), commitCount: commits.length,
      ipfsCid: `bafy${'a'.repeat(40)}`, encryptionKey: key.toString('hex'), encryptionIv: iv.toString('hex') };
    const anchor = encodeBackupAnchor(proof);
    mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(new URL(url).hostname, 'independent.example');
      const { method } = JSON.parse(options.body);
      return Response.json({ result: method === 'get_header' ? { number: '0x2a', hash: blockHash } : {
        tx_status: { status: 'committed', block_hash: blockHash }, transaction: { hash: txHash, outputs_data: [anchor] },
      } });
    });
    await rm(repo, { recursive: true });
    const opts = { bundle: encrypted, rpcUrl: 'https://independent.example' };
    assert.deepEqual((await readForgeSnapshot(proof, opts)).refs.map(ref => ref.name), ['refs/heads/main']);
    assert.deepEqual((await readForgeSnapshot(proof, { ...opts, ref: 'refs/heads/main' })).paths, ['example.txt']);
    const result = await readForgeSnapshot(proof, { ...opts, ref: 'refs/heads/main', paths: ['example.txt'] });
    assert.deepEqual(result.files, [{ path: 'example.txt', content: 'hello\nworld\n' }]);
    assert.equal(result.legacy, false);
    await assert.rejects(readForgeSnapshot(proof, { ...opts, ref: 'refs/heads/main', paths: ['../secret'] }), /Invalid file selection/);
    await assert.rejects(readForgeSnapshot({ ...proof, bundleSha256: `0x${'ff'.repeat(32)}` }, opts), /committed CKB anchor/);
  } finally { mock.restoreAll(); await rm(temp, { recursive: true, force: true }); }
});
