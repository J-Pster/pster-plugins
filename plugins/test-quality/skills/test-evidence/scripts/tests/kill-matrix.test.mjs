import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { analyze, minimalKillerSets, greedyCover, toMarkdown } from '../kill-matrix.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (n) => JSON.parse(readFileSync(path.join(here, 'fixtures', 'stryker', n), 'utf8'));
const U = 'src/a.spec.ts::unique';
const R = 'src/a.spec.ts::redundant';

test('basic report: buckets, cover, survivors, vacuity, scores', () => {
  const r = analyze(load('basic.json'));
  assert.equal(r.bailSuspected, false);
  assert.deepEqual(r.cover, [U]);
  assert.deepEqual(r.minimalSets, [[U]]);
  assert.equal(r.tests[U].bucket, 'unique-killer');
  assert.equal(r.tests[U].uniqueKills, 1);
  assert.equal(r.tests[R].bucket, 'redundant-killer');
  assert.equal(r.tests['src/a.spec.ts::covers only'].bucket, 'covering-no-kill');
  assert.equal(r.tests['src/a.spec.ts::covers nothing'].bucket, 'not-covering');
  assert.deepEqual(r.redundancyCandidates, [{ test: R, kills: 1, minimalSets: [], essentialAlsoCovering: [] }]);
  assert.deepEqual(r.survivors, [
    { file: 'src/a.ts', line: 10, count: 2, mutators: ['BooleanLiteral', 'EqualityOperator'], replacements: ['<=', 'false'], coveredByTests: 1 },
    { file: 'src/a.ts', line: 20, count: 1, mutators: ['ConditionalExpression'], replacements: ['true'], coveredByTests: 0 },
  ]);
  assert.deepEqual(r.vacuousFiles, ['src/b.ts']);
  assert.equal(r.scores.valid, 6);
  assert.equal(r.scores.detected, 2);
  assert.equal(r.scores.mutationScore, 2 / 6);
  assert.equal(r.scores.coveredScore, 2 / 5);
  assert.match(r.note, /never licences/);
});

test('timeout-as-killed promotes the timeout killer to essential', () => {
  const r = analyze(load('basic.json'), { timeoutAsKilled: true });
  assert.deepEqual(r.cover, [R, U].sort());
  assert.equal(r.tests[R].bucket, 'unique-killer');
  assert.deepEqual(r.redundancyCandidates, []);
});

test('bail-like report flags bailSuspected and emits no redundancy candidates', () => {
  const r = analyze(load('bail.json'));
  assert.equal(r.bailSuspected, true);
  assert.deepEqual(r.redundancyCandidates, []);
  assert.deepEqual(r.cover, []);
  assert.match(r.warnings[0], /disableBail: true/);
  assert.ok(Object.values(r.tests).every((t) => t.bucket !== 'unique-killer' && t.bucket !== 'redundant-killer'));
});

test('subsumption drops supersets and dedupes; greedy is deterministic', () => {
  const sets = minimalKillerSets([['a', 'b'], ['b', 'a'], ['a'], ['c', 'd'], ['d', 'e']]);
  assert.deepEqual(sets, [['a'], ['c', 'd'], ['d', 'e']]);
  assert.deepEqual([...greedyCover(sets)].sort(), ['a', 'd']);
  assert.deepEqual([...greedyCover([['x', 'y']])], ['x']);
});

test('falls back to ids when testFiles is absent', () => {
  const rep = load('bail.json');
  delete rep.testFiles;
  const r = analyze(rep);
  assert.ok('t0' in r.tests);
});

test('CLI emits JSON, markdown and --help', () => {
  const script = path.join(here, '..', 'kill-matrix.mjs');
  const fx = path.join(here, 'fixtures', 'stryker', 'basic.json');
  const j = spawnSync(process.execPath, [script, fx], { encoding: 'utf8' });
  assert.equal(j.status, 0);
  assert.equal(JSON.parse(j.stdout).cover[0], U);
  assert.match(j.stderr, /Candidates only/);
  const m = spawnSync(process.execPath, [script, fx, '--markdown'], { encoding: 'utf8' });
  assert.match(m.stdout, /# Kill matrix/);
  assert.match(toMarkdown(analyze(load('basic.json'))), /Vacuous files/);
  const b = spawnSync(process.execPath, [script, path.join(here, 'fixtures', 'stryker', 'bail.json')], { encoding: 'utf8' });
  assert.match(b.stderr, /BAIL SUSPECTED/);
  assert.equal(spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }).status, 0);
});
