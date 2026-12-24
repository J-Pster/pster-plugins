import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { compare, groupByFileAndRule, netDelta, plural } from '../lib/compare.mjs';
import { agentInstruction, debtLine, formatNewRules, formatPartialStaging, formatRegressions, formatRemovedRules, formatStale, formatStaleWarning } from '../lib/report.mjs';

const diag = (file, rule, line = 1) => ({ file, rule, message: `${rule} problem`, line, column: 2 });

test('groupByFileAndRule groups per file then rule and keeps every diagnostic', () => {
  const groups = groupByFileAndRule([diag('a.ts', 'r', 1), diag('a.ts', 'r', 2), diag('a.ts', 'q', 3), diag('b.ts', 'r', 4)]);
  assert.deepEqual(Object.keys(groups).sort(), ['a.ts', 'b.ts']);
  assert.equal(groups['a.ts'].r.length, 2);
  assert.equal(groups['a.ts'].q.length, 1);
});

test('groupByFileAndRule exits 2 (KitError) on a diagnostic without a file', () => {
  assert.throws(() => groupByFileAndRule([{ rule: 'r', message: 'x' }]), (error) => error instanceof KitError && error.code === 2 && /without a file/.test(error.message));
  assert.throws(() => groupByFileAndRule([{ rule: 'r' }], () => {
    throw new KitError('custom', 2);
  }), /custom/);
});

test('compare: count above the limit is a regression carrying every diagnostic', () => {
  const found = groupByFileAndRule([diag('a.ts', 'r', 1), diag('a.ts', 'r', 2), diag('a.ts', 'r', 3), diag('a.ts', 'r', 4)]);
  const { regressions, improvements } = compare({ 'a.ts': { r: 3 } }, found);
  assert.equal(improvements.length, 0);
  assert.equal(regressions.length, 1);
  assert.deepEqual({ ...regressions[0], diagnostics: regressions[0].diagnostics.length }, { file: 'a.ts', rule: 'r', count: 4, limit: 3, diagnostics: 4 });
});

test('compare: fewer than the limit is an improvement, equal is neither', () => {
  const found = groupByFileAndRule([diag('a.ts', 'r')]);
  assert.deepEqual(compare({ 'a.ts': { r: 3 } }, found).improvements, [{ file: 'a.ts', rule: 'r', count: 1, limit: 3 }]);
  assert.deepEqual(compare({ 'a.ts': { r: 1 } }, found), { regressions: [], improvements: [] });
});

test('compare: a rule only in the baseline is an improvement down to 0, a rule only in found starts at limit 0', () => {
  assert.deepEqual(compare({ 'gone.ts': { r: 2 } }, {}).improvements, [{ file: 'gone.ts', rule: 'r', count: 0, limit: 2 }]);
  assert.equal(compare({}, groupByFileAndRule([diag('new.ts', 'r')])).regressions[0].limit, 0);
});

test('compare: accepts numeric found counts, a whole baseline object and a file subset', () => {
  const baseline = { version: 1, enabledRules: ['r'], violations: { 'a.ts': { r: 1 }, 'b.ts': { r: 1 } } };
  const found = { 'a.ts': { r: 3 }, 'b.ts': { r: 0 } };
  assert.equal(compare(baseline, found).regressions.length, 1);
  assert.equal(compare(baseline, found).improvements.length, 1);
  assert.deepEqual(compare(baseline, found, ['b.ts']).regressions, []);
});

test('compare: results are sorted by file then rule', () => {
  const found = groupByFileAndRule([diag('z.ts', 'b'), diag('z.ts', 'a'), diag('a.ts', 'z')]);
  assert.deepEqual(compare({}, found).regressions.map((item) => `${item.file}:${item.rule}`), ['a.ts:z', 'z.ts:a', 'z.ts:b']);
});

test('netDelta adds regressions and subtracts improvements', () => {
  const found = groupByFileAndRule([diag('a.ts', 'r'), diag('a.ts', 'r'), diag('a.ts', 'r'), diag('b.ts', 'r')]);
  assert.equal(netDelta(compare({ 'a.ts': { r: 1 }, 'b.ts': { r: 4 } }, found)), 2 - 3);
  assert.equal(plural(1, 'entry', 'entries'), 'entry');
  assert.equal(plural(2, 'entry', 'entries'), 'entries');
});

const config = { baselineFile: 'trust-baseline.json', fixCommand: 'make fix', updateCommand: 'make lint-update' };

test('report: regressions list file, rule, counts, every diagnostic with help and the agent instruction', () => {
  const regression = { file: 'a.ts', rule: 'r', count: 2, limit: 1, diagnostics: [{ ...diag('a.ts', 'r', 5), help: 'write X instead' }, diag('a.ts', 'r', 9)] };
  const text = formatRegressions([regression], config).join('\n');
  assert.match(text, /FAIL 1 file\/rule pair has violations/);
  assert.match(text, /a\.ts {2}r {2}\(found 2, baseline allows 1\)/);
  assert.match(text, /5:2 {2}r problem/);
  assert.match(text, /write X instead/);
  assert.match(text, /`make fix` applies the safe auto-fixes/);
  assert.match(text, /Do not add disable comments or edit trust-baseline\.json: the baseline only shrinks\./);
  assert.match(text, /Code moved to a new file is new code to the gate/);
});

test('report: hints come from config, never from a package manager; no fixCommand means no fix hint', () => {
  const lines = agentInstruction({ baselineFile: 'b.json', fixCommand: null });
  assert.equal(lines[0], 'Fix the root cause each error names.');
  const stale = formatStale([{ file: 'a.ts', rule: 'r', count: 0, limit: 2 }], config).join('\n');
  assert.match(stale, /`make lint-update`/);
  assert.doesNotMatch(stale, /npm /);
  assert.match(formatStaleWarning([{}], config)[0], /WARN 1 baseline entry no longer occurs/);
});

test('report: a regression on a rule the baseline does not enforce says how to freeze it on purpose', () => {
  const regression = { file: 'a.ts', rule: 'fresh', count: 1, limit: 0, diagnostics: [diag('a.ts', 'fresh')] };
  assert.match(formatRegressions([regression], config, ['fresh']).join('\n'), /Rule\(s\) fresh are not enforced in trust-baseline\.json yet.*make lint-update/);
  assert.doesNotMatch(formatRegressions([regression], config, []).join('\n'), /not enforced/);
});

test('report: partial staging, removed and new rules name what to do', () => {
  assert.match(formatPartialStaging(['src/a.ts']).join('\n'), /git add <file>/);
  assert.match(formatRemovedRules(['r/b'], config).join('\n'), /cannot be switched off/);
  assert.match(formatNewRules(['r/new'], config).join('\n'), /make lint-update/);
});

test('report: debt line wording and sign', () => {
  assert.equal(debtLine({ total: 12, rules: 3, delta: -2 }), 'debt: 12 violations across 3 rules (delta vs baseline: -2)');
  assert.equal(debtLine({ total: 1, rules: 1, delta: 4 }), 'debt: 1 violation across 1 rule (delta vs baseline: +4)');
  assert.equal(debtLine({ total: 0, rules: 0, delta: 0, label: ' (staged files)' }), 'debt: 0 violations across 0 rules (delta vs baseline (staged files): 0)');
});
