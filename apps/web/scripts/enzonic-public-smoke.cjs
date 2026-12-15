// Standalone, non-production host check. Uses a small public fixture and throws
// away its temporary clone, encrypted bundle and random encryption key.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('node:crypto');
const { mkdtemp, readFile, rm, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const exec = promisify(execFile);
const PUBLIC_FIXTURE = 'https://github.com/octocat/Hello-World.git';

async function runSmoke(source = PUBLIC_FIXTURE) {
  const temp = await mkdtemp(join(tmpdir(), 'rivet-smoke-'));
  let stage = 'cloning the public fixture';
  const git = async args => (await exec('git', args, {
    cwd: temp, timeout: 60_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  })).stdout;
  try {
    const mirror = join(temp, 'source.git'), bundle = join(temp, 'test.bundle'), restored = join(temp, 'restored.git');
    // A bare clone avoids fetching GitHub's potentially huge pull-request refs.
    await git(['clone', '--bare', '--', source, mirror]);
    stage = 'reading repository refs';
    const expected = (await git(['-C', mirror, 'for-each-ref', '--format=%(refname) %(objectname)'])).trim();
    if (!expected) throw new Error('The test repository has no refs.');
    stage = 'creating the bundle';
    await git(['-C', mirror, 'bundle', 'create', bundle, '--all']);
    const size = (await stat(bundle)).size;
    if (size > 5 * 1024 * 1024) throw new Error('The fixture exceeds the smoke-test size limit.');
    stage = 'testing encryption';
    const original = await readFile(bundle);
    const key = randomBytes(32), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(original), cipher.final(), cipher.getAuthTag()]);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(encrypted.subarray(-16));
    const decrypted = Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
    if (!createHash('sha256').update(original).digest().equals(createHash('sha256').update(decrypted).digest())) throw new Error('Decrypted bundle differs from the original.');
    const recoveredBundle = join(temp, 'recovered.bundle');
    await writeFile(recoveredBundle, decrypted, { mode: 0o600 });
    stage = 'restoring the bundle';
    await git(['clone', '--mirror', '--', recoveredBundle, restored]);
    stage = 'checking restored Git history';
    await git(['-C', restored, 'fsck', '--full', '--strict']);
    const actual = (await git(['-C', restored, 'for-each-ref', '--format=%(refname) %(objectname)'])).trim();
    if (expected !== actual) throw new Error('Restored refs differ from the source.');
    return { node: process.version, bundleBytes: size, refsMatch: true, encryptionRoundTrip: true };
  } catch (error) {
    throw new Error(`Smoke test failed while ${stage}. Check Git availability, network access and storage.`, { cause: error });
  } finally { await rm(temp, { recursive: true, force: true }); }
}

module.exports = { runSmoke };
if (require.main === module) {
  runSmoke().then(result => console.log('Rivet public smoke test passed:', JSON.stringify(result)))
    .catch(error => { console.error(error.message); })
    // Keep the container alive without repeatedly cloning on automatic restart.
    .finally(() => { setInterval(() => {}, 60_000); });
}
