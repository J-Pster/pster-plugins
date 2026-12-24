import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { diffReports } from '../mutant-replay-diff.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (n) => path.join(here, 'fixtures', 'stryker', n);
const load = (n) => JSON.parse(readFileSync(fx(n), 'utf8'));
const script = path.join(here, '..', 'mutant-replay-diff.mjs');
const run = (after) => spawnSync(process.execPath, [script, '--before', fx('replay-before.json'), '--after', fx(after)], { encoding: 'utf8' });

test('regression plus improvement', () => {
  const r = diffReports(load('replay-before.json'), load('replay-after-regression.json'));
  assert.equal(r.regressions.length, 1);
  assert.deepEqual(r.regressions[0].killedByBefore, ['src/r.spec.ts::first']);
  assert.equal(r.regressions[0].line, 3);
  assert.equal(r.improvements.length, 1);
  assert.equal(r.unchanged, 8);
  assert.equal(r.exitCode, 1);
});

test('exit codes via CLI: 1 regression, 0 improvement or same, 3 drift', () => {
  const reg = run('replay-after-regression.json');
  assert.equal(reg.status, 1);
  assert.match(reg.stderr, /REGRESSIONS \(1\)/);
  assert.match(reg.stderr, /src\/r\.ts:3/);
  assert.equal(run('replay-after-improvement.json').status, 0);
  assert.equal(run('replay-after-same.json').status, 0);
  const drift = run('replay-after-drift.json');
  assert.equal(drift.status, 3);
  assert.match(drift.stderr, /--force/);
  const j = JSON.parse(drift.stdout);
  assert.equal(j.unmatchedBefore, 3);
  assert.equal(j.unmatchedAfter, 3);
});

test('timeout-as-killed changes what counts as detected', () => {
  const b = load('replay-before.json');
  const a = structuredClone(b);
  b.files['src/r.ts'].mutants[0].status = 'Timeout';
  a.files['src/r.ts'].mutants[0].status = 'Survived';
  assert.equal(diffReports(b, a).regressions.length, 0);
  assert.equal(diffReports(b, a, { timeoutAsKilled: true }).regressions.length, 1);
});
