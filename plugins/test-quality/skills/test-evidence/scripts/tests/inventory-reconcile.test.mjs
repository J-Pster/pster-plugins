import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, tmpDir } from './helpers.mjs';
import { parseListing, reconcile } from '../inventory-reconcile.mjs';

function makeRepo() {
  const dir = tmpDir('inv');
  for (const f of ['src/a.spec.ts', 'src/b.spec.ts', 'src/c.test.tsx', 'test/d.e2e-spec.ts', 'src/not-a-test.ts']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), '');
  }
  return dir;
}

test('parseListing detects jest, vitest and playwright', () => {
  assert.equal(parseListing('["/r/a.spec.ts","/r/b.spec.ts"]').format, 'jest');
  const vitest = parseListing('[{"name":"x","file":"/r/a.spec.ts"},{"name":"y","file":"/r/a.spec.ts","projectName":"p"}]');
  assert.equal(vitest.format, 'vitest');
  assert.deepEqual(vitest.files, ['/r/a.spec.ts']);
  const pw = parseListing(JSON.stringify({ config: { rootDir: '/r/e2e' }, suites: [{ file: 'x.spec.ts', suites: [{ file: 'x.spec.ts', specs: [{ file: 'y.spec.ts' }] }] }] }));
  assert.equal(pw.format, 'playwright');
  assert.deepEqual(pw.files.sort(), ['x.spec.ts', 'y.spec.ts']);
  assert.equal(parseListing('not json'), null);
  assert.equal(parseListing('{"a":1}'), null);
});

test('parseListing tolerates a preamble before the JSON', () => {
  assert.equal(parseListing('npm warn something\n["/r/a.spec.ts"]\n').format, 'jest');
});

test('reconcile matches Windows style absolute paths case-insensitively', () => {
  const result = reconcile({
    repo: 'C:/Repos/app',
    tracked: ['src/a.spec.ts'],
    listings: [{ label: 'jest:x', format: 'jest', roots: [], files: ['c:\\repos\\app\\src\\a.spec.ts'] }],
  });
  assert.deepEqual(result.neverRun, []);
  assert.deepEqual(result.untrackedListed, []);
});

test('CLI reports NEVER_RUN, UNTRACKED_LISTED and duplicates', () => {
  const dir = makeRepo();
  const jest = path.join(dir, 'jest.json');
  const vitest = path.join(dir, 'vitest.json');
  fs.writeFileSync(jest, JSON.stringify([path.join(dir, 'src/a.spec.ts'), path.join(dir, 'src/ghost.spec.ts')]));
  fs.writeFileSync(vitest, JSON.stringify([{ name: 't', file: path.join(dir, 'src/a.spec.ts') }, { name: 't', file: path.join(dir, 'src/c.test.tsx') }]));
  const out = path.join(dir, 'out.json');
  const res = run('inventory-reconcile.mjs', ['--repo', dir, '--no-git', '--listed', jest, '--listed', vitest, '--out', out]);
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(report.trackedSpecs, 4);
  const never = report.findings.filter((f) => f.rule === 'NEVER_RUN').map((f) => f.file).sort();
  assert.deepEqual(never, ['src/b.spec.ts', 'test/d.e2e-spec.ts']);
  const untracked = report.findings.filter((f) => f.rule === 'UNTRACKED_LISTED');
  assert.deepEqual(untracked.map((f) => f.file), ['src/ghost.spec.ts']);
  assert.deepEqual(report.duplicates.map((d) => d.file), ['src/a.spec.ts']);
  assert.equal(report.runners.length, 2);
  assert.equal(report.runners[0].format, 'jest');
});

test('exit 2 when no listed input parses', () => {
  const dir = makeRepo();
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, 'garbage');
  assert.equal(run('inventory-reconcile.mjs', ['--repo', dir, '--no-git', '--listed', bad]).status, 2);
  assert.equal(run('inventory-reconcile.mjs', ['--repo', dir, '--no-git', '--listed', path.join(dir, 'missing.json')]).status, 2);
});

test('--help exits 0', () => {
  const res = run('inventory-reconcile.mjs', ['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /NEVER_RUN/);
});
