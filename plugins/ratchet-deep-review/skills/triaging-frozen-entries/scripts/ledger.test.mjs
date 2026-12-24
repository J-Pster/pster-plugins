import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { coverage, fingerprintOf, main, sample, validateRecord } from './ledger.mjs';

const base = {
  rule: 'typescript/no-misused-promises',
  file: 'src/a/guard.ts',
  claim: 'async permission check in an if without await always passes',
  status: 'underReview',
  date: '2026-12-10',
  excerpt: 'if (this.can(user, action)) {',
};
const trueBug = { ...base, verdict: 'TRUE_BUG', severity: 'high', evidence_class: 'traced_path', evidence: [{ file: 'src/a/guard.ts', line: 12 }] };
const harmless = {
  ...base,
  excerpt: 'items.forEach(async (i) => audit(i))',
  verdict: 'HARMLESS',
  justification: 'cannot_be_controlled_by_adversary',
  evidence: [{ file: 'src/a/guard.ts', line: 3, note: 'value comes from config' }],
  invalidation: 'reopen if the value is read from the request',
};

test('a well-formed TRUE_BUG and HARMLESS pass', () => {
  assert.deepEqual(validateRecord(trueBug), []);
  assert.deepEqual(validateRecord(harmless), []);
});

test('HARMLESS without a cited control or invalidation is refused', () => {
  const errors = validateRecord({ ...harmless, evidence: [], invalidation: undefined });
  assert.ok(errors.some((e) => e.includes('evidence citation')));
  assert.ok(errors.some((e) => e.includes('invalidation')));
});

test('an agent cannot accept its own record', () => {
  assert.ok(validateRecord({ ...trueBug, status: 'accepted' }).some((e) => e.includes('underReview')));
  assert.deepEqual(validateRecord({ ...trueBug, status: 'accepted' }, { human: true }), []);
});

test('a high TRUE_BUG cannot rest on pattern_only evidence', () => {
  assert.ok(validateRecord({ ...trueBug, evidence_class: 'pattern_only' }).some((e) => e.includes('pattern_only')));
});

test('a fixed TRUE_BUG needs its regression test', () => {
  assert.ok(validateRecord({ ...trueBug, fix: { state: 'fixed' } }).some((e) => e.includes('fix.test')));
  assert.deepEqual(validateRecord({ ...trueBug, fix: { state: 'fixed', test: 'src/a/guard.spec.ts' } }), []);
});

test('a record must identify its entry', () => {
  const { excerpt, ...anon } = trueBug;
  void excerpt;
  assert.ok(validateRecord(anon).some((e) => e.includes('excerpt')));
  assert.deepEqual(validateRecord({ ...anon, scope: 'file-rule' }), []);
});

test('UNDETERMINED needs the deciding fact', () => {
  assert.ok(validateRecord({ ...base, verdict: 'UNDETERMINED' }).some((e) => e.includes('deciding_fact')));
});

test('fingerprint ignores whitespace in the excerpt', () => {
  assert.equal(fingerprintOf({ ...base, excerpt: 'if (can(x))  {' }), fingerprintOf({ ...base, excerpt: ' if (can(x)) { ' }));
});

test('sample is reproducible and never empty when the pool is not', () => {
  const pool = Array.from({ length: 25 }, (_, i) => ({ ...harmless, file: `f${i}.ts`, fingerprint: `${i}`.padStart(8, '0') }));
  const a = sample(pool, { pct: 10, seed: 's' });
  assert.equal(a.length, 3);
  assert.deepEqual(a, sample(pool, { pct: 10, seed: 's' }));
});

test('coverage lists unreviewed pairs and refuses an empty baseline', () => {
  const c = coverage([trueBug], [{ violations: { 'src/a/guard.ts': { 'typescript/no-misused-promises': 1 }, 'src/b.ts': { x: 2 } } }]);
  assert.equal(c.pairs, 2);
  assert.equal(c.reviewed, 1);
  assert.deepEqual(c.missing, [{ file: 'src/b.ts', rule: 'x', count: 2 }]);
  assert.throws(() => coverage([], [{ violations: {} }]), /zero entries/);
});

test('append validates, fills fingerprint and date, and stats reads it back', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ledger-'));
  const ledger = path.join(dir, 'ledger.jsonl');
  const recordFile = path.join(dir, 'r.json');
  const { date, ...noDate } = trueBug;
  void date;
  writeFileSync(recordFile, JSON.stringify([noDate, harmless]));
  assert.equal(main(['append', `--ledger=${ledger}`, `--record=${recordFile}`], { today: '2026-12-10' }).code, 0);
  const first = JSON.parse(readFileSync(ledger, 'utf8').split('\n')[0]);
  assert.equal(first.date, '2026-12-10');
  assert.match(first.fingerprint, /^[0-9a-f]{16}$/);
  assert.equal(main(['validate', `--ledger=${ledger}`]).code, 0);
  const s = JSON.parse(main(['stats', `--ledger=${ledger}`, '--json']).out);
  assert.equal(s.verdict.TRUE_BUG, 1);
  assert.equal(s.verdict.HARMLESS, 1);

  writeFileSync(recordFile, JSON.stringify({ ...harmless, evidence: [] }));
  assert.equal(main(['append', `--ledger=${ledger}`, `--record=${recordFile}`]).code, 1);
});

test('validate fails on an empty ledger instead of reporting success', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ledger-'));
  assert.equal(main(['validate', `--ledger=${path.join(dir, 'none.jsonl')}`]).code, 1);
});
