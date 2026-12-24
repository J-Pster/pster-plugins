import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, tmpDir, scriptsDir } from './helpers.mjs';
import { createAccumulator, buildReport, guessSubject } from '../git-cochange.mjs';

const S = '@@COMMIT@@';

function feed(log, tracked) {
  const specs = tracked.filter((f) => /\.spec\./.test(f));
  const acc = createAccumulator({ tracked, specs });
  for (const line of log.split('\n')) acc.line(line);
  return acc.finish();
}

test('guessSubject strips the spec suffix and tolerates extension changes', () => {
  const tracked = new Set(['src/a.service.ts', 'src/Button.tsx', 'src/__tests__/util.ts']);
  assert.equal(guessSubject('src/a.service.spec.ts', tracked), 'src/a.service.ts');
  assert.equal(guessSubject('src/Button.test.js', tracked), 'src/Button.tsx');
  assert.equal(guessSubject('src/__tests__/x.spec.ts', new Set(['src/x.ts'])), 'src/x.ts');
  assert.equal(guessSubject('src/none.spec.ts', tracked), null);
});

test('accumulator computes commits, co-change, snapshots and bug links', () => {
  const tracked = ['src/a.ts', 'src/a.spec.ts', 'src/__snapshots__/a.spec.ts.snap', 'src/b.ts', 'src/b.spec.ts'];
  const log = [
    `${S}c5\t2026-05-05\tfix: authorization leak in a`,
    'src/a.ts',
    'src/__snapshots__/a.spec.ts.snap',
    '',
    `${S}c4\t2026-04-04\tfeat: tweak b`,
    'src/b.spec.ts',
    '',
    `${S}c3\t2026-03-03\tfeat: more a`,
    'src/a.ts',
    'src/a.spec.ts',
    '',
    `${S}c2\t2026-02-02\tchore: spec only`,
    'src/a.spec.ts',
    '',
    `${S}c1\t2026-01-01\thotfix a`,
    'src/a.ts',
    'src/a.spec.ts',
    'src/__snapshots__/a.spec.ts.snap',
  ].join('\n');
  const { commitsScanned, specs } = feed(log, tracked);
  assert.equal(commitsScanned, 5);
  const a = specs.find((s) => s.file === 'src/a.spec.ts');
  assert.equal(a.subject, 'src/a.ts');
  assert.equal(a.commits, 3);
  assert.equal(a.sameCommitCoChange, 2);
  assert.equal(a.coChangeRatio, 0.667);
  assert.equal(a.snapshotCommits, 1);
  assert.deepEqual(a.bugLinked.map((b) => b.sha), ['c5', 'c1']);
  assert.equal(a.firstSeen, '2026-01-01');
  assert.equal(a.lastTouched, '2026-03-03');
  const b = specs.find((s) => s.file === 'src/b.spec.ts');
  assert.equal(b.subject, 'src/b.ts');
  assert.equal(b.commits, 1);
  assert.equal(b.coChangeRatio, 0);
  assert.equal(b.bugLinked.length, 0);
});

test('mass commits do not create bug links', () => {
  const tracked = ['src/a.ts', 'src/a.spec.ts'];
  const files = Array.from({ length: 150 }, (_, i) => `other/f${i}.ts`).join('\n');
  const { specs } = feed(`${S}m1\t2026-01-01\tfix: lint everywhere\nsrc/a.spec.ts\n${files}\n`, tracked);
  assert.equal(specs[0].bugLinked.length, 0);
});

test('buildReport picks change-detector candidates and regression keepers', () => {
  const base = { subject: 's', snapshotCommits: 0, bugLinkedTotal: 0, bugLinked: [], firstSeen: 'a', lastTouched: 'b' };
  const specs = [
    { ...base, file: 'x', commits: 6, sameCommitCoChange: 6, coChangeRatio: 1 },
    { ...base, file: 'y', commits: 4, sameCommitCoChange: 4, coChangeRatio: 1 },
    { ...base, file: 'z', commits: 10, sameCommitCoChange: 8, coChangeRatio: 0.8, bugLinkedTotal: 1, bugLinked: [{ sha: 's', date: 'd', subject: 'fix' }] },
  ];
  const report = buildReport({ repo: '/r', top: 50, specs, commitsScanned: 3 });
  assert.deepEqual(report.changeDetectorCandidates.map((s) => s.file), ['x', 'z']);
  assert.deepEqual(report.regressionKeep.map((s) => s.file), ['z']);
  assert.match(report.note, /triage hint/);
  assert.equal(report.specs, undefined);
});

test('CLI runs against a real repository and emits the report shape', () => {
  const repo = path.resolve(scriptsDir, '..', '..', '..', '..', '..');
  const out = path.join(tmpDir('cochange'), 'out.json');
  const res = run('git-cochange.mjs', ['--repo', repo, '--since', '10.years', '--top', '5', '--out', out]);
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(report.tool, 'git-cochange');
  assert.ok(report.commitsScanned > 0);
  assert.ok(Array.isArray(report.changeDetectorCandidates));
  assert.ok(Array.isArray(report.regressionKeep));
});

test('--help states the rename limitation', () => {
  const res = run('git-cochange.mjs', ['--help']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /rename/i);
});
