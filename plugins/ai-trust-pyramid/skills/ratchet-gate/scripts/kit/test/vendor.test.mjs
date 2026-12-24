import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { VERSION_FILE, hashDir, hashEntries } from '../lib/vendor-hash.mjs';
import { main as syncMain, readKitSource, syncKit } from '../sync.mjs';
import { main as verifyMain } from '../verify-vendor.mjs';
import { KIT_DIR } from './helpers.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;

const tempDir = (t, prefix = 'trust-kit-vendor-test-') => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const write = (dir, files) => {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
};

const gitRepo = (t) => {
  const dir = tempDir(t);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
};

const miniKit = (t, extra = {}) => {
  const dir = tempDir(t, 'trust-kit-source-');
  write(dir, { 'kit.json': '{ "kitVersion": "9.9.9" }\n', 'ratchet.mjs': 'export const x = 1;\n', 'lib/a.mjs': 'export const a = 1;\n', 'test/a.test.mjs': 'test file\n', ...extra });
  return dir;
};

const quiet = async (fn) => {
  const log = console.log;
  const error = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
};

test('the hash is stable across CRLF and changes with content, a new file and a missing file', (t) => {
  const lf = tempDir(t);
  const crlf = tempDir(t);
  write(lf, { 'a.mjs': 'one\ntwo\n', 'b/c.mjs': 'x\n' });
  write(crlf, { 'a.mjs': 'one\r\ntwo\r\n', 'b/c.mjs': 'x\r\n' });
  const base = hashDir(lf);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(hashDir(crlf), base);
  write(lf, { 'a.mjs': 'one\ntwo!\n' });
  assert.notEqual(hashDir(lf), base);
  write(lf, { 'a.mjs': 'one\ntwo\n' });
  assert.equal(hashDir(lf), base);
  write(lf, { 'extra.mjs': '' });
  assert.notEqual(hashDir(lf), base);
  rmSync(path.join(lf, 'extra.mjs'));
  rmSync(path.join(lf, 'b/c.mjs'));
  assert.notEqual(hashDir(lf), base);
});

test('the path is part of the hash: renaming a file changes it', () => {
  const content = Buffer.from('same\n');
  assert.notEqual(hashEntries([{ path: 'a.mjs', content }]), hashEntries([{ path: 'b.mjs', content }]));
  assert.equal(hashEntries([{ path: 'a', content }, { path: 'b', content }]), hashEntries([{ path: 'b', content }, { path: 'a', content }]));
});

test('a symbolic link inside the kit exits 2', (t) => {
  const dir = tempDir(t);
  write(dir, { 'a.mjs': 'x\n' });
  try {
    symlinkSync(path.join(dir, 'a.mjs'), path.join(dir, 'link.mjs'));
  } catch {
    assert.ok(true, 'this platform cannot create symlinks without privileges; the rule is exercised on platforms that can');
    return;
  }
  assert.throws(() => hashDir(dir), exits2);
});

test('syncKit vendors the kit without tests, writes VERSION.json and the result verifies', async (t) => {
  const repo = gitRepo(t);
  const source = miniKit(t);
  const result = syncKit({ repo, source });
  assert.equal(result.version, '9.9.9');
  assert.equal(result.sourceId, 'ai-trust-pyramid@9.9.9');
  const dest = path.join(repo, 'tools/trust-kit');
  assert.ok(existsSync(path.join(dest, 'ratchet.mjs')));
  assert.ok(!existsSync(path.join(dest, 'test')), 'tests are not vendored');
  const version = JSON.parse(readFileSync(path.join(dest, VERSION_FILE), 'utf8'));
  assert.equal(version.sha256, hashDir(dest, { exclude: [VERSION_FILE] }));
  assert.equal(await quiet(() => verifyMain(['--dir', dest, '--repo', repo], repo)), 0);
});

test('re-syncing replaces the directory: a stale file disappears and a hand edit is undone', async (t) => {
  const repo = gitRepo(t);
  const source = miniKit(t);
  syncKit({ repo, source });
  const dest = path.join(repo, 'tools/trust-kit');
  write(dest, { 'stale.mjs': 'left over\n', 'ratchet.mjs': 'export const x = 666;\n' });
  syncKit({ repo, source });
  assert.ok(!existsSync(path.join(dest, 'stale.mjs')));
  assert.equal(readFileSync(path.join(dest, 'ratchet.mjs'), 'utf8'), 'export const x = 1;\n');
  assert.equal(await quiet(() => verifyMain(['--dir', dest, '--repo', repo], repo)), 0);
});

test('syncKit refuses a non-kit destination, an overlap, a destination outside the repo, a non-repo and a source without kit.json', (t) => {
  const repo = gitRepo(t);
  const source = miniKit(t);
  write(repo, { 'tools/trust-kit/precious.txt': 'mine\n' });
  assert.throws(() => syncKit({ repo, source }), (error) => exits2(error) && /does not look like a vendored kit/.test(error.message));
  assert.ok(existsSync(path.join(repo, 'tools/trust-kit/precious.txt')), 'the refused directory is untouched');
  assert.throws(() => syncKit({ repo, source, dest: '.' }), exits2);
  assert.throws(() => syncKit({ repo, source, dest: '../outside' }), exits2);
  assert.throws(() => syncKit({ repo: source, source: path.join(source, 'lib'), dest: 'lib/nested' }), exits2);
  assert.throws(() => syncKit({ repo: tempDir(t), source }), exits2);
  assert.throws(() => syncKit({ repo, source: tempDir(t), dest: 'vendored' }), (error) => exits2(error) && /kit\.json/.test(error.message));
});

test('readKitSource reads a git ref, never the working tree, and exits 2 for an unknown ref', (t) => {
  const source = miniKit(t);
  execFileSync('git', ['init', '-q'], { cwd: source });
  execFileSync('git', ['add', '-A'], { cwd: source });
  execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'kit'], { cwd: source });
  write(source, { 'ratchet.mjs': 'export const x = "dirty";\n' });
  const fromRef = readKitSource({ source, ref: 'HEAD' });
  assert.equal(fromRef.entries.find((entry) => entry.path === 'ratchet.mjs').content.toString(), 'export const x = 1;\n');
  assert.ok(!fromRef.entries.some((entry) => entry.path.startsWith('test/')));
  assert.equal(readKitSource({ source }).entries.find((entry) => entry.path === 'ratchet.mjs').content.toString(), 'export const x = "dirty";\n');
  assert.throws(() => readKitSource({ source, ref: 'no-such-ref' }), exits2);
  assert.throws(() => readKitSource({ source, ref: '--output=x' }), exits2);
});

test('sync main validates its arguments and vendors the real kit with a hash that verify-vendor accepts', async (t) => {
  const repo = gitRepo(t);
  await assert.rejects(() => syncMain([], repo), exits2);
  assert.equal(await quiet(() => syncMain(['--repo', '.'], repo)), 0);
  const dest = path.join(repo, 'tools/trust-kit');
  assert.ok(existsSync(path.join(dest, 'ratchet.mjs')));
  assert.ok(!existsSync(path.join(dest, 'test')));
  assert.equal(JSON.parse(readFileSync(path.join(dest, 'kit.json'), 'utf8')).kitVersion, JSON.parse(readFileSync(path.join(KIT_DIR, 'kit.json'), 'utf8')).kitVersion);
  assert.equal(await quiet(() => verifyMain(['--dir', dest, '--repo', repo], repo)), 0);
});

test('verify-vendor exits 1 when a vendored file is edited, added or deleted', async (t) => {
  const repo = gitRepo(t);
  syncKit({ repo, source: miniKit(t) });
  const dest = path.join(repo, 'tools/trust-kit');
  const verify = () => quiet(() => verifyMain(['--dir', dest, '--repo', repo], repo));
  assert.equal(await verify(), 0);
  write(dest, { 'ratchet.mjs': 'export const x = 2;\n' });
  assert.equal(await verify(), 1, 'edited');
  syncKit({ repo, source: miniKit(t) });
  write(dest, { 'sneaky.mjs': '' });
  assert.equal(await verify(), 1, 'added');
  syncKit({ repo, source: miniKit(t) });
  rmSync(path.join(dest, 'lib/a.mjs'));
  assert.equal(await verify(), 1, 'deleted');
});

test('verify-vendor exits 2 for a missing, malformed or wrong-shaped VERSION.json and for a bad kit config', async (t) => {
  const repo = gitRepo(t);
  syncKit({ repo, source: miniKit(t) });
  const dest = path.join(repo, 'tools/trust-kit');
  const verify = () => quiet(() => verifyMain(['--dir', dest, '--repo', repo], repo));
  const original = readFileSync(path.join(dest, VERSION_FILE), 'utf8');
  writeFileSync(path.join(dest, VERSION_FILE), '{');
  await assert.rejects(verify, exits2);
  writeFileSync(path.join(dest, VERSION_FILE), JSON.stringify({ version: '1', sourceId: 's', sha256: 'abc' }));
  await assert.rejects(verify, exits2);
  rmSync(path.join(dest, VERSION_FILE));
  await assert.rejects(verify, exits2);
  writeFileSync(path.join(dest, VERSION_FILE), original);
  assert.equal(await verify(), 0);
  writeFileSync(path.join(repo, 'trust-kit.config.json'), '{ "adapter": "pattern", "surprise": true }');
  await assert.rejects(verify, exits2);
});
