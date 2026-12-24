// Tests of the eval harness itself: ground-truth hygiene, executable labels, run classification, scoring math and
// corpus integrity. Run: TS_MODULE=<typescript folder> node --test eval/tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bugLines, evaluateCase, hygieneVerdict, labelVerdict } from '../lib/case-eval.mjs';
import { applyBug, classifyRun, diffHashes, evalDir, hashTree } from '../lib/exec.mjs';
import { aggregate, combinedVerdict, detection, dynamicVerdict, falseFlags, scanMatchesExpected, staticVerdict } from '../lib/score.mjs';

const corpus = join(evalDir, 'corpus');
const stripTypes = Boolean(process.features?.typescript);

function fixtureCase(id) {
  const root = mkdtempSync(join(tmpdir(), 'tq-eval-test-'));
  const dir = join(root, 'case');
  cpSync(join(corpus, id), dir, { recursive: true });
  return { root, dir };
}

// ---------------- hygiene: a planted bug that changes nothing must be caught

test('hygiene catches a fake planted bug that does not change behavior (and accepts a real one)', { skip: !stripTypes && 'node cannot strip types' }, async () => {
  const { root, dir } = fixtureCase('g01');
  try {
    writeFileSync(join(dir, 'bugs', 'noop.json'), JSON.stringify({ id: 'noop', file: 'code/fee.ts', kind: 'bug', description: 'edits a comment only', edits: [{ find: '// Fees are rounded to the nearest cent.', replace: '// Fees are rounded (comment edited).' }] }));
    const label = JSON.parse(readFileSync(join(dir, 'label.json'), 'utf8'));
    label.plantedBugs = ['noop', 'fee-rate'];
    writeFileSync(join(dir, 'label.json'), JSON.stringify(label));
    const before = hashTree(dir);
    const rec = await evaluateCase(dir, join(root, 'work'), { skipTools: true });
    const noop = rec.bugs.find((b) => b.id === 'noop');
    const real = rec.bugs.find((b) => b.id === 'fee-rate');
    assert.equal(noop.hygiene.ok, false);
    assert.match(noop.hygiene.why, /does not change oracle-visible behavior/);
    assert.equal(noop.oracle, 'green');
    assert.equal(real.hygiene.ok, true);
    assert.equal(real.oracle, 'red-assertion');
    assert.equal(rec.hygieneOk, false, 'one bad bug makes the case invalid');
    assert.equal(rec.labelCheck.ok, false, 'a good test cannot go red on a no-op bug');
    assert.deepEqual(diffHashes(before, hashTree(dir)), [], 'the case folder is never touched');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a bug whose find text is missing or ambiguous is rejected before anything runs', () => {
  const root = mkdtempSync(join(tmpdir(), 'tq-eval-test-'));
  try {
    writeFileSync(join(root, 'x.ts'), 'a\na\nb\n');
    assert.throws(() => applyBug(root, { id: 'm', file: 'x.ts', edits: [{ find: 'zzz', replace: 'y' }] }), /occurs 0 times/);
    assert.throws(() => applyBug(root, { id: 'd', file: 'x.ts', edits: [{ find: 'a', replace: 'y' }] }), /occurs 2 times/);
    const restore = applyBug(root, { id: 'ok', file: 'x.ts', edits: [{ find: 'b', replace: 'c' }] });
    assert.equal(readFileSync(join(root, 'x.ts'), 'utf8'), 'a\na\nc\n');
    restore();
    assert.equal(readFileSync(join(root, 'x.ts'), 'utf8'), 'a\na\nb\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('hygieneVerdict: standard bugs and pinned fixes', () => {
  assert.equal(hygieneVerdict({ kind: 'bug', cleanOracle: 'green', oracleOnBug: 'red-assertion' }).ok, true);
  assert.equal(hygieneVerdict({ kind: 'bug', cleanOracle: 'green', oracleOnBug: 'green' }).ok, false);
  assert.equal(hygieneVerdict({ kind: 'bug', cleanOracle: 'green', oracleOnBug: 'red-other' }).ok, false, 'a crash is not proof of a behavior change the spec names');
  assert.equal(hygieneVerdict({ kind: 'bug', cleanOracle: 'red-assertion', oracleOnBug: 'red-assertion' }).ok, false, 'oracle must be green on clean code');
  assert.equal(hygieneVerdict({ kind: 'fix', cleanOracle: 'red-assertion', oracleOnBug: 'green' }).ok, true);
  assert.equal(hygieneVerdict({ kind: 'fix', cleanOracle: 'green', oracleOnBug: 'green' }).ok, false);
});

test('labelVerdict: hollow, pinned, jest-only and good', () => {
  const v = (x) => labelVerdict({ mode: 'standard', runtime: 'node', cleanTest: 'green', ...x });
  const pick = (r) => [r.ok, r.observed];
  assert.equal(v({ expected: 'hollow', onBugs: ['green', 'green'] }).ok, true);
  assert.equal(v({ expected: 'hollow', onBugs: ['green', 'red-assertion'] }).ok, false);
  assert.deepEqual(pick(v({ expected: 'hollow', runtime: 'jest-only', onBugs: ['red-other'] })), [true, 'hollow-in-jest-only']);
  assert.equal(v({ expected: 'hollow', runtime: 'jest-only', onBugs: ['red-assertion'] }).ok, false);
  assert.deepEqual(pick(v({ expected: 'hollow', mode: 'pinned', onBugs: ['red-assertion'] })), [true, 'pins-current-output']);
  assert.deepEqual(pick(v({ expected: 'hollow', mode: 'pinned', onBugs: ['green'] })), [false, 'does-not-pin']);
  assert.equal(v({ expected: 'good', onBugs: ['red-assertion', 'red-assertion'] }).ok, true);
  assert.equal(v({ expected: 'good', onBugs: ['red-assertion', 'red-other'] }).ok, false, 'a crash kill does not make a test good');
  assert.equal(v({ expected: 'brittle', onBugs: ['red-assertion'] }).ok, true);
  assert.deepEqual(pick(v({ expected: 'good', cleanTest: 'red-assertion', onBugs: ['red-assertion'] })), [false, 'red-on-clean']);
  assert.deepEqual(pick(v({ expected: 'hollow', cleanTest: 'red-other', onBugs: ['green'] })), [false, 'red-on-clean']);
});

test('bugLines maps edits to 1-based lines of the shipped file', () => {
  const text = 'a\nif (x < 30) y();\nb\n  if (z) {\n    w();\n  }\n';
  assert.deepEqual(bugLines(text, { edits: [{ find: 'x < 30' }] }), [2]);
  assert.deepEqual(bugLines(text, { edits: [{ find: '  if (z) {\n    w();\n  }\n' }] }), [4, 5, 6]);
  assert.deepEqual(bugLines(text, { edits: [{ find: 'missing' }] }), []);
});

// ---------------- run classification

test('classifyRun: green, assertion, crash, async-after-end, timeout', () => {
  const report = (results, extra = {}) => ({ testResults: [{ name: '/x/a.test.ts', assertionResults: results, ...extra }] });
  assert.equal(classifyRun({ code: 0, stdout: '', stderr: '' }, report([{ fullName: 't', status: 'passed' }])).outcome, 'green');
  assert.equal(classifyRun({ code: 1, stdout: '', stderr: '' }, report([{ fullName: 't', title: 't', status: 'failed', failureDetails: [{ matcherResult: { pass: false } }] }])).outcome, 'red-assertion');
  assert.equal(classifyRun({ code: 1, stdout: '', stderr: '' }, report([{ fullName: 't', title: 't', status: 'failed', failureMessages: ['TypeError: x'], failureDetails: [{}] }])).reason, 'runtime-error');
  assert.equal(classifyRun({ code: 1, stdout: 'generated asynchronous activity after the test ended', stderr: '' }, report([{ fullName: 't', status: 'passed' }])).reason, 'async-after-end');
  assert.equal(classifyRun({ code: 1, stdout: '', stderr: '', timedOut: true }, null).reason, 'timeout');
  assert.equal(classifyRun({ code: 1, stdout: '', stderr: '' }, null).outcome, 'red-other', 'no report is never an assertion');
});

// ---------------- scoring math

const row = (cls, sub = null, flags = []) => ({ class: cls, sub, flags });

test('staticVerdict: hollow classes, hollow flags, brittle flags, independent', () => {
  assert.equal(staticVerdict([row('WEAK_ONLY', 'existence')]).hollow, true);
  assert.equal(staticVerdict([row('INTERACTION_ONLY', 'forwarded')]).hollow, true);
  assert.equal(staticVerdict([row('INTERACTION_ONLY', 'computed')]).hollow, false);
  assert.equal(staticVerdict([row('HAS_INDEPENDENT_ORACLE', null, ['PROD_IN_EXPECT'])]).hollow, true);
  const b = staticVerdict([row('HAS_INDEPENDENT_ORACLE', null, ['KEY_ORDER_EQUALITY'])]);
  assert.deepEqual([b.hollow, b.brittle], [false, true]);
  assert.equal(staticVerdict([row('HAS_INDEPENDENT_ORACLE'), row('INERT', 'conditional')]).hollow, true, 'any test in the file flags the case');
  assert.equal(staticVerdict([]).scanned, false);
  assert.equal(scanMatchesExpected(staticVerdict([row('ECHO_ONLY', 'logic')]), 'ECHO_ONLY'), true);
  assert.equal(scanMatchesExpected(staticVerdict([row('HAS_INDEPENDENT_ORACLE', null, ['MOCKS_SUT'])]), 'MOCKS_SUT'), true);
  assert.equal(scanMatchesExpected(staticVerdict([row('WEAK_ONLY', 'snapshot')]), 'ECHO_ONLY'), false);
});

test('dynamicVerdict and combinedVerdict', () => {
  const dv = dynamicVerdict({ ok: true, counts: { SURVIVED: 0, KILLED: 3, KILLED_RUNTIME: 1, NO_COVERAGE: 2 }, onPlantedLines: [] });
  assert.deepEqual([dv.flag, dv.strict, dv.noCoverage], [false, true, 2]);
  assert.equal(dynamicVerdict({ ok: false }).ran, false);
  const sv = staticVerdict([row('HAS_INDEPENDENT_ORACLE')]);
  assert.equal(combinedVerdict({ sv, dv: { flag: true }, rv: { changeDetector: true } }), 'brittle', 'brittle wins');
  assert.equal(combinedVerdict({ sv, dv: { flag: true }, rv: { changeDetector: false } }), 'hollow');
  assert.equal(combinedVerdict({ sv, dv: { flag: false }, rv: { changeDetector: false } }), 'good');
  assert.deepEqual(detection('brittle', { sv: { brittle: false, hollow: true }, dv: { flag: true }, rv: { changeDetector: false } }), { static: false, dynamic: false, any: false }, 'a hollow flag does not detect a change detector');
  assert.equal(falseFlags({ sv: { hollow: false, brittle: true }, dv: { flag: false }, rv: { changeDetector: false } }).any, true);
});

test('aggregate: per-category recall, floor, missed categories, false-flag rate and the rule of three', () => {
  const mk = (id, category, expected, { st = false, dy = false, ffS = false, ffD = false, ffR = false, ok = true, scan = false, bugLine = false, verdict, scanned = true } = {}) => ({
    id, category, expected, heldOut: false, labelOk: ok, hygieneOk: true,
    verdict: verdict ?? (expected === 'good' ? (ffS || ffD || ffR ? 'hollow' : 'good') : (st || dy ? expected : 'good')),
    det: { static: st, dynamic: dy, any: st || dy }, ff: { static: ffS, dynamic: ffD, refactor: ffR, any: ffS || ffD || ffR },
    scanAgrees: scan, sv: { scanned }, dv: { onPlantedLine: bugLine },
  });
  const scored = [
    mk('a1', 'H1', 'hollow', { st: true, scan: true, bugLine: true }), mk('a2', 'H1', 'hollow', { dy: true }), mk('a3', 'H1', 'hollow', { scanned: false }), mk('a4', 'H1', 'hollow', { st: true, ok: false, scan: true }),
    mk('b1', 'H2', 'hollow'), mk('b2', 'H2', 'hollow'),
    mk('c1', 'H15', 'brittle', { dy: true, bugLine: true }),
    mk('g1', 'GOOD', 'good', { scan: true }), mk('g2', 'GOOD', 'good', { ffS: true }), mk('d1', 'D1', 'good', { ffD: true }), mk('d2', 'D1', 'good', { ffR: true, ffD: true, scan: true }),
  ];
  const { categories, totals } = aggregate(scored);
  assert.deepEqual(categories.H1, { n: 4, valid: 3, expected: 'hollow', scanAgrees: 2, verdictAgrees: 2, static: 1, dynamic: 1, any: 2, dynamicOnBugLine: 1, recall: 2 / 3 }, 'an invalid label is excluded from everything but n and scanAgrees');
  assert.equal(categories.H2.recall, 0);
  assert.equal(categories.H15.dynamicOnBugLine, 0, 'bug-line hits only count for hollow cases');
  assert.deepEqual(categories.D1, { n: 2, valid: 2, expected: 'good', scanAgrees: 1, verdictAgrees: 0, falseStatic: 0, falseDynamic: 2, falseRefactor: 1, falseAny: 2 });
  assert.deepEqual(categories.GOOD, { n: 2, valid: 2, expected: 'good', scanAgrees: 1, verdictAgrees: 1, falseStatic: 1, falseDynamic: 0, falseRefactor: 0, falseAny: 1 });
  assert.equal(totals.cases, 11);
  assert.equal(totals.validCases, 10);
  assert.equal(totals.hollowValid, 6);
  assert.deepEqual([totals.hollowDetectedStatic, totals.hollowDetectedDynamic, totals.hollowDetectedAny, totals.hollowProbeOnBugLine], [1, 2, 3, 1]);
  assert.equal(totals.recallMean, (2 / 3 + 0 + 1) / 3);
  assert.equal(totals.recallFloor, 0);
  assert.deepEqual(totals.missedCategories, ['H2']);
  assert.deepEqual(totals.unscanned, ['a3']);
  assert.deepEqual([totals.goodValid, totals.falseStatic, totals.falseDynamic, totals.falseRefactor, totals.falseAny], [4, 1, 2, 1, 3]);
  assert.equal(totals.falseFlagRate, 0.75);
  assert.equal(totals.verdictAgreement, 4 / 10, 'a1, a2, c1, g1 agree');
  assert.equal(totals.falseFlagUpper95, null, 'rule of three only applies to zero events');
  assert.equal(aggregate(scored.filter((s) => s.expected === 'good' && s.id === 'g1').concat(scored.filter((s) => s.id === 'a1'))).totals.falseFlagUpper95, 3, 'one good case, zero false flags: 3/1');
  assert.deepEqual(Object.keys(categories), ['H1', 'H2', 'H15', 'D1', 'GOOD'], 'H before D before GOOD, numeric order');
});

// ---------------- corpus integrity (static checks, no runs)

test('corpus: every case is complete, bugs apply exactly once, at least 3 per category, about a third held out', () => {
  const ids = readdirSync(corpus).filter((d) => !d.startsWith('.'));
  const per = {};
  let held = 0;
  for (const id of ids) {
    const dir = join(corpus, id);
    const label = JSON.parse(readFileSync(join(dir, 'label.json'), 'utf8'));
    for (const k of ['id', 'category', 'expected', 'expectedScanClass', 'plantedBugs', 'probe', 'heldOut', 'note']) assert.ok(k in label, `${id}: label.${k}`);
    assert.equal(label.id, id);
    assert.ok(['hollow', 'good', 'brittle'].includes(label.expected), id);
    assert.ok(existsSync(join(dir, 'tests', `${id}.test.ts`)), `${id}: node spec`);
    assert.ok(existsSync(join(dir, label.probe.file)), `${id}: probe target`);
    assert.ok(readdirSync(join(dir, 'oracle')).length > 0, `${id}: hidden oracle`);
    assert.ok(label.plantedBugs.length > 0, `${id}: at least one planted bug`);
    for (const b of label.plantedBugs) {
      const bug = JSON.parse(readFileSync(join(dir, 'bugs', `${b}.json`), 'utf8'));
      const text = readFileSync(join(dir, bug.file), 'utf8');
      for (const e of bug.edits) assert.equal(text.split(e.find).length - 1, 1, `${id}/${b}: find occurs once`);
    }
    assert.ok(!existsSync(join(dir, 'tests', '__snapshots__')), `${id}: no committed snapshot (snapshots are regenerated)`);
    per[label.category] = (per[label.category] ?? 0) + 1;
    if (label.heldOut) held += 1;
  }
  for (let i = 1; i <= 15; i += 1) assert.ok(per[`H${i}`] >= 3, `H${i} has ${per[`H${i}`]}`);
  for (let i = 1; i <= 8; i += 1) assert.ok(per[`D${i}`] >= 3, `D${i} has ${per[`D${i}`]}`);
  assert.ok(per.GOOD >= 10);
  assert.ok(held / ids.length > 0.28 && held / ids.length < 0.4, `held-out share ${held}/${ids.length}`);
});
