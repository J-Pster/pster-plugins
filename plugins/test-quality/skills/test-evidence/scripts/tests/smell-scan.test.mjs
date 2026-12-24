import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, fixturesDir, tsModule, tmpDir } from './helpers.mjs';

const scan = (extra = []) => {
  const out = path.join(tmpDir('smell'), 'out.json');
  const res = run('smell-scan.mjs', ['--repo', fixturesDir, '--no-git', '--ts', tsModule, '--tests', '--out', out, ...extra]);
  return { res, report: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
};

const rulesFor = (report, file) => new Set(report.findings.filter((f) => f.file.endsWith(file)).map((f) => f.rule));

test('--help prints usage and exits 0', () => {
  const res = run('smell-scan.mjs', ['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /smell-scan/);
});

test('exits 3 when typescript cannot be resolved', () => {
  const dir = tmpDir('nots');
  const res = run('smell-scan.mjs', ['--repo', dir, '--ts', path.join(dir, 'missing')]);
  assert.equal(res.status, 3);
  assert.match(res.stderr, /typescript/);
});

test('exits 2 when no spec file is read', { skip: !tsModule && 'typescript not available' }, () => {
  const dir = tmpDir('empty');
  const res = run('smell-scan.mjs', ['--repo', dir, '--no-git', '--ts', tsModule]);
  assert.equal(res.status, 2);
});

test('every rule fires on bad.spec.ts', { skip: !tsModule && 'typescript not available' }, () => {
  const { res, report } = scan();
  assert.equal(res.status, 0, res.stderr);
  const fired = rulesFor(report, 'bad.spec.ts');
  for (const rule of [
    'NO_ASSERT', 'FOCUSED', 'DISABLED', 'TODO', 'TAUTOLOGY', 'WEAK_ONLY', 'SCAFFOLD', 'CONDITIONAL_EXPECT', 'EMPTY_CATCH',
    'UNAWAITED_ASYNC_EXPECT', 'SNAPSHOT_ONLY', 'SLEEP', 'STATUS_ONLY', 'IMPLICIT_ASSERT_ONLY', 'RETRY', 'MOCK_PERMISSION_TRUE',
    'GUARD_OVERRIDE', 'TLS_DISABLED',
  ]) {
    assert.ok(fired.has(rule), `${rule} should fire on bad.spec.ts, got ${[...fired].join(',')}`);
  }
});

test('findings carry file, line, test title and a short snippet', { skip: !tsModule && 'typescript not available' }, () => {
  const { report } = scan();
  const noAssert = report.findings.find((f) => f.rule === 'NO_ASSERT');
  assert.equal(noAssert.file, 'bad.spec.ts');
  assert.equal(noAssert.line, 4);
  assert.equal(noAssert.test, 'bad suite > has no assertion');
  assert.ok(noAssert.snippet.length <= 160);
});

test('guard override is reported with allowAll', { skip: !tsModule && 'typescript not available' }, () => {
  const { report } = scan();
  const hit = report.findings.find((f) => f.rule === 'GUARD_OVERRIDE');
  assert.equal(hit.allowAll, true);
  assert.equal(report.guardOverride.filesWithOverride, 1);
  assert.equal(report.guardOverride.allowAllFiles, 1);
});

test('strong tests in good.spec.ts raise no gating smells', { skip: !tsModule && 'typescript not available' }, () => {
  const { report } = scan();
  const fired = rulesFor(report, 'good.spec.ts');
  const allowed = new Set(['IMPLICIT_ASSERT_ONLY']);
  for (const rule of fired) assert.ok(allowed.has(rule), `${rule} must not fire on good.spec.ts`);
  const good = report.tests.filter((t) => t.file === 'good.spec.ts');
  assert.equal(good.length, 14);
  const rntl = good.find((t) => t.title.endsWith('renders the label'));
  assert.deepEqual(rntl.smells, ['IMPLICIT_ASSERT_ONLY']);
});

test('production scan finds test branches with the enclosing function and skips test dirs', { skip: !tsModule && 'typescript not available' }, () => {
  const { report } = scan();
  const byFn = Object.fromEntries(report.prod.map((p) => [p.function, p.file]));
  assert.deepEqual(Object.keys(byFn).sort(), ['Svc.run', 'buildClient', 'flag']);
  assert.ok(report.prod.every((p) => p.file === 'src/prod.ts'));
  assert.equal(report.summary.TEST_BRANCH_IN_PROD, 3);
  const tls = report.findings.find((f) => f.rule === 'TLS_DISABLED' && f.scope === 'src');
  assert.equal(tls.file, 'src/prod.ts');
});

test('secret-like values are reported masked and never printed', { skip: !tsModule && 'typescript not available' }, () => {
  const dir = tmpDir('secret');
  fs.mkdirSync(path.join(dir, 'fixtures'));
  const live = ['sk', 'live', 'a1B2c3D4e5F6g7H8'].join('_');
  const aws = `AKIA${'Q7ZXV3NB5MRT2PLK'}`;
  fs.writeFileSync(path.join(dir, 'a.spec.ts'), `it('x', () => { expect(cfg('${live}')).toBe(1); });\n`);
  fs.writeFileSync(path.join(dir, 'fixtures', 'creds.json'), JSON.stringify({ key: aws, doc: 'AKIAIOSFODNN7EXAMPLE' }));
  const out = path.join(dir, 'out.json');
  const res = run('smell-scan.mjs', ['--repo', dir, '--no-git', '--ts', tsModule, '--out', out]);
  assert.equal(res.status, 0);
  const raw = fs.readFileSync(out, 'utf8');
  const secrets = JSON.parse(raw).findings.filter((f) => f.rule === 'SECRET_LIKE');
  assert.equal(secrets.length, 2);
  assert.ok(!raw.includes(live) && !raw.includes(aws));
  assert.ok(!res.stderr.includes(live));
});

test('--files restricts the scan to explicit files', { skip: !tsModule && 'typescript not available' }, () => {
  const { report } = scan(['--files', path.join(fixturesDir, 'good.spec.ts')]);
  assert.equal(report.filesExamined, 1);
  assert.ok(report.findings.every((f) => f.file === 'good.spec.ts' || f.scope === 'src'));
});
