import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildQueue, compileTiers, entriesOf, main, moduleOf, QueueError } from './triage-queue.mjs';

const tiers = {
  default: 'T3',
  tiers: [
    { id: 'T0', priority: 0, match: ['security', 'tenant'], action: 'deep-review' },
    { id: 'T4', priority: 4, match: ['column'], action: 'propose-only' },
    { id: 'T2', priority: 2, match: ['misused-promises'] },
    { id: 'T3', priority: 3, match: ['no-unsafe-'] },
  ],
};

test('first matching tier wins, priority orders the output', () => {
  const tierOf = compileTiers(tiers);
  assert.equal(tierOf('x/tenant-entity-column').id, 'T0');
  assert.equal(tierOf('x/no-float-column').id, 'T4');
  assert.equal(tierOf('unknown-rule').id, 'T3');
  const entries = entriesOf({ violations: { 'src/a/b.ts': { 'x/no-float-column': 2, 'sec/security-x': 1 } } }, 'b.json');
  const q = buildQueue(entries, tierOf, { moduleDepth: 2, maxSlice: 80 });
  assert.deepEqual(q.tiers.map((t) => t.id), ['T0', 'T4']);
  assert.equal(q.total, 3);
});

test('flat list baselines are accepted', () => {
  const entries = entriesOf({ violations: [{ file: 'a.ts', ruleId: 'r', count: 3 }] }, 'x');
  assert.deepEqual(entries, [{ source: 'x', file: 'a.ts', rule: 'r', count: 3 }]);
});

test('a baseline without violations is a setup error', () => {
  assert.throws(() => entriesOf({}, 'x'), QueueError);
});

test('slices split at maxSlice and stay within one module', () => {
  const violations = {};
  for (let i = 0; i < 5; i++) violations[`src/m/f${i}.ts`] = { 'typescript/no-unsafe-call': 30 };
  violations['src/n/g.ts'] = { 'typescript/no-unsafe-call': 1 };
  const q = buildQueue(entriesOf({ violations }, 'x'), compileTiers(tiers), { moduleDepth: 2, maxSlice: 80 });
  const m = q.slices.filter((s) => s.module === 'src/m');
  assert.equal(m.length, 3);
  assert.ok(m.every((s) => s.total <= 80 || s.files.length === 1));
  assert.equal(q.slices.at(-1).module, 'src/n');
});

test('moduleOf keeps top-level files usable', () => {
  assert.equal(moduleOf('app.config.ts', 2), 'app.config.ts');
  assert.equal(moduleOf('src/core/x.ts', 2), 'src/core');
});

test('main prints text and json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tq-'));
  const b = path.join(dir, 'b.json');
  const t = path.join(dir, 't.json');
  writeFileSync(b, JSON.stringify({ violations: { 'src/a/b.ts': { 'sec/security-x': 1 } } }));
  writeFileSync(t, JSON.stringify(tiers));
  assert.match(main([`--baseline=${b}`, `--tiers=${t}`]), /T0\s+1/);
  assert.equal(JSON.parse(main([`--baseline=${b}`, `--tiers=${t}`, '--json'])).slices.length, 1);
  assert.match(main(['--help']), /Usage/);
  assert.throws(() => main([]), /baseline/);
});

test('the shipped default tiers file loads and routes the common families', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tq-'));
  const b = path.join(dir, 'b.json');
  writeFileSync(
    b,
    JSON.stringify({
      violations: {
        'src/x.ts': {
          'acme-security/no-role-name-comparison': 1,
          'acme-money/no-raw-cents-conversion': 1,
          'typescript/no-misused-promises': 1,
          'typescript/no-unsafe-member-access': 1,
          'acme/foreign-key-indexed': 1,
          'color-no-hex': 1,
        },
      },
    }),
  );
  const q = JSON.parse(main([`--baseline=${b}`, '--json']));
  assert.deepEqual(q.tiers.map((t) => t.id), ['T0-security', 'T1-money', 'T2-runtime', 'T3-type-safety', 'T4-schema-gated', 'T5-style']);
});
