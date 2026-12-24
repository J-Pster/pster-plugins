import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fragments, normalizeText, stripComments } from './copies-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'copies-check.mjs');
const SIGNER = 'export function sign(x) {\n  return x + 1;\n}\n';

function fixture({ groups, discovery, files = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'copies-test-'));
  const write = (relative, text) => {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), text);
  };
  write('repo-a/signer.ts', SIGNER);
  write('repo-b/signer.ts', SIGNER);
  write('repo-c/signer.ts', SIGNER);
  for (const [relative, text] of Object.entries(files)) write(relative, text);
  write('copies.manifest.json', JSON.stringify({
    ...(discovery ? { discovery } : {}),
    groups: groups ?? [{ name: 'signer', why: 'serverless functions cannot share a package', mode: 'whole-file', reference: 'repo-a/signer.ts', copies: ['repo-b/signer.ts', 'repo-c/signer.ts'] }],
  }));
  return {
    dir,
    write,
    run: (extra = []) => {
      const result = spawnSync(process.execPath, [SCRIPT, ...extra], { cwd: dir, encoding: 'utf8' });
      return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('identical copies pass, and CRLF plus trailing whitespace do not count as drift', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  f.write('repo-b/signer.ts', 'export function sign(x) {   \r\n  return x + 1;\r\n}\r\n');
  const result = f.run();
  assert.equal(result.status, 0, result.out);
});

test('a drifted copy fails with the first differing line and the reason the file is copied', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  f.write('repo-c/signer.ts', 'export function sign(x) {\n  return x + 2;\n}\n');
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /FAIL drift \[signer\] repo-c\/signer\.ts differs from repo-a\/signer\.ts \(first difference at line 2/);
  assert.match(result.out, /serverless functions cannot share a package/);
  assert.match(result.out, /make the copy match the reference/);
});

test('a missing copy is a setup error (exit 2), never drift and never a pass', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  rmSync(path.join(f.dir, 'repo-b', 'signer.ts'));
  const result = f.run();
  assert.equal(result.status, 2);
  assert.match(result.out, /never read as "no drift"/);
});

test('discovery by file name rejects a new, unlisted copy', (t) => {
  const f = fixture({ discovery: { fileName: 'signer.ts' } });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0);
  f.write('repo-d/lib/signer.ts', SIGNER);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /unlisted-copy.*repo-d\/lib\/signer\.ts/);
});

test('extract mode compares only the fragments and reports a regex that matches nothing in the reference', (t) => {
  const reference = 'const HEADER = "x-auth";\nfunction extra() { return 1; }\n';
  const group = { name: 'header', why: 'the header name is hand-copied between services', mode: 'extract', reference: 'repo-a/signer.ts', copies: ['repo-b/signer.ts'], extract: ['const HEADER = "[^"]+";'] };
  const f = fixture({ groups: [group], files: { 'repo-a/signer.ts': reference, 'repo-b/signer.ts': 'const HEADER = "x-auth";\nfunction other() { return 2; }\n' } });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0, 'differences outside the fragment are allowed');
  f.write('repo-b/signer.ts', 'const HEADER = "x-other";\n');
  const drift = f.run();
  assert.equal(drift.status, 1);
  assert.match(drift.out, /first difference: reference "const HEADER = "x-auth";" vs copy "const HEADER = "x-other";"/);
  const none = fixture({ groups: [{ ...group, extract: ['const NOT_THERE = [0-9]+;'] }], files: { 'repo-a/signer.ts': reference, 'repo-b/signer.ts': reference } });
  t.after(none.cleanup);
  const vacuous = none.run();
  assert.equal(vacuous.status, 1);
  assert.match(vacuous.out, /reference-missing-fragment/);
});

test('forbid rejects text outside comments but allows it inside comments', (t) => {
  const group = { name: 'no-fallback', why: 'a removed fallback must not come back', mode: 'whole-file', reference: 'repo-a/signer.ts', copies: ['repo-b/signer.ts'], forbid: ['LEGACY_KEY'] };
  const f = fixture({ groups: [group], files: { 'repo-a/signer.ts': '// LEGACY_KEY was removed\nconst a = 1;\n', 'repo-b/signer.ts': '// LEGACY_KEY was removed\nconst a = 1;\n' } });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0);
  f.write('repo-a/signer.ts', 'const a = process.env.LEGACY_KEY;\n');
  f.write('repo-b/signer.ts', 'const a = process.env.LEGACY_KEY;\n');
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /forbidden/);
});

test('--root and TRUST_COPIES_ROOT select the repos root; a missing root exits 2', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const elsewhere = mkdtempSync(path.join(tmpdir(), 'copies-empty-'));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  assert.equal(f.run([`--root=${elsewhere}`]).status, 2, 'files are not under that root');
  assert.equal(f.run([`--root=${path.join(f.dir, 'no-such-root')}`]).status, 2);
  assert.equal(f.run([`--root=${f.dir}`]).status, 0);
});

test('manifest validation exits 2: unknown key, reference as copy, mode without extract, short why', (t) => {
  const base = { name: 'g', why: 'a long enough reason', mode: 'whole-file', reference: 'repo-a/signer.ts', copies: ['repo-b/signer.ts'] };
  for (const [label, group, pattern] of [
    ['unknown key', { ...base, mood: 1 }, /unknown key/],
    ['reference as copy', { ...base, copies: ['repo-a/signer.ts'] }, /cannot also be one of its copies/],
    ['extract without regexes', { ...base, mode: 'extract' }, /needs a non-empty "extract"/],
    ['short why', { ...base, why: 'x' }, /why/],
    ['bad regex', { ...base, forbid: ['('] }, /invalid regex/],
  ]) {
    const f = fixture({ groups: [group] });
    t.after(f.cleanup);
    const result = f.run();
    assert.equal(result.status, 2, `${label}: ${result.out}`);
    assert.match(result.out, pattern, label);
  }
});

test('helpers: normalizeText, stripComments, fragments', () => {
  assert.equal(normalizeText('a  \r\nb\t\r\n\r\n'), 'a\nb\n');
  assert.equal(stripComments('x // c\nhttp://u.example\n# shell\n/* b */ y').includes('http://u.example'), true);
  assert.equal(stripComments('x // gone').includes('gone'), false);
  assert.deepEqual(fragments(/a\s+b/g, 'a   b and a\nb'), ['a b', 'a b']);
});
