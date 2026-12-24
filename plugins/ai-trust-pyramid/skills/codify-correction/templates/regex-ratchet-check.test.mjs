import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TEMPLATE = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'regex-ratchet-check.mjs'), 'utf8');

function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'regex-ratchet-'));
  const script = TEMPLATE.replace('{{RULE_ID}}', 'no-legacy-ids').replace('{{FORBIDDEN_REGEX}}', 'LEGACY-\\\\d+').replace('{{WHAT_TO_WRITE_INSTEAD}}', 'Link the tracker issue in the PR, not in code.');
  writeFileSync(path.join(root, 'check.mjs'), script);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  const run = (...args) => spawnSync(process.execPath, ['check.mjs', ...args], { cwd: root, encoding: 'utf8' });
  const baseline = () => JSON.parse(readFileSync(path.join(root, 'regex-ratchet-baseline.json'), 'utf8'));
  return { root, run, baseline, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('substituted template: --write freezes, check passes, maxTotal equals the sum', () => {
  const p = project({ 'src/a.ts': '// LEGACY-12\n// LEGACY-13 LEGACY-14\n', 'src/b.ts': 'ok\n' });
  try {
    assert.equal(p.run('--write').status, 0);
    assert.deepEqual(p.baseline(), { maxTotal: 3, files: { 'src/a.ts': 3 } });
    assert.equal(p.run().status, 0);
  } finally {
    p.cleanup();
  }
});

test('failure path: a new hit fails and prints every hit with the fix message; a new file starts at zero', () => {
  const p = project({ 'src/a.ts': '// LEGACY-1\n' });
  try {
    p.run('--write');
    writeFileSync(path.join(p.root, 'src/a.ts'), '// LEGACY-1\n// LEGACY-2\n');
    writeFileSync(path.join(p.root, 'src/new.ts'), '// LEGACY-9\n');
    const result = p.run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /src\/a\.ts: 2 hits, allowed 1\. Link the tracker issue/);
    assert.match(result.stderr, /src\/a\.ts:1/);
    assert.match(result.stderr, /src\/new\.ts: 1 hits, allowed 0/);
    const write = p.run('--write');
    assert.equal(write.status, 0);
    assert.deepEqual(p.baseline().files, { 'src/a.ts': 1 }, '--write never raises a count and never adds a file');
  } finally {
    p.cleanup();
  }
});

test('failure path: an improvement not written to the baseline is stale; --write then passes', () => {
  const p = project({ 'src/a.ts': '// LEGACY-1\n// LEGACY-2\n' });
  try {
    p.run('--write');
    writeFileSync(path.join(p.root, 'src/a.ts'), '// LEGACY-1\n');
    const stale = p.run();
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /stale baseline \(2 allowed, 1 found\)/);
    assert.equal(p.run('--write').status, 0);
    assert.equal(p.run().status, 0);
    writeFileSync(path.join(p.root, 'src/a.ts'), 'clean\n');
    p.run('--write');
    assert.deepEqual(p.baseline(), { maxTotal: 0, files: {} });
  } finally {
    p.cleanup();
  }
});

test('failure path: a hand-edited maxTotal, a missing baseline and a root that matches nothing are all errors', () => {
  const p = project({ 'src/a.ts': '// LEGACY-1\n' });
  try {
    assert.equal(p.run().status, 2, 'missing baseline');
    p.run('--write');
    const file = path.join(p.root, 'regex-ratchet-baseline.json');
    writeFileSync(file, JSON.stringify({ maxTotal: 99, files: { 'src/a.ts': 1 } }));
    const bad = p.run();
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /maxTotal is 99 but the counts add up to 1/);
    rmSync(path.join(p.root, 'src'), { recursive: true });
    mkdirSync(path.join(p.root, 'src'));
    const empty = p.run();
    assert.equal(empty.status, 2);
    assert.match(empty.stderr, /scanned zero files/);
  } finally {
    p.cleanup();
  }
});
