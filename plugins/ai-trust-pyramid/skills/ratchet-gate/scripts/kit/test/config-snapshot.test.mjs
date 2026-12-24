import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENFORCEMENT_SETS, compareSnapshots, normalizeSnapshot } from '../config-snapshot.mjs';
import { makeRepo, violations } from './helpers.mjs';

const snap = (parts = {}) => ({ adapter: 'x', values: {}, sets: {}, counts: {}, ...parts });

test('compareSnapshots: identical snapshots compare clean', () => {
  const value = snap({ values: { a: 1 }, sets: { overrides: { k: { v: 1 } } }, counts: { 'disable-directive': 2 } });
  assert.deepEqual(compareSnapshots(value, structuredClone(value)), { loosened: [], stale: [] });
});

test('compareSnapshots: a changed value is a loosening', () => {
  const { loosened, stale } = compareSnapshots(snap({ values: { ignore: ['dist'] } }), snap({ values: { ignore: ['dist', 'src'] } }));
  assert.equal(loosened.length, 1);
  assert.match(loosened[0], /values: ignore changed/);
  assert.equal(stale.length, 0);
});

test('compareSnapshots: plain sets, a new or changed entry loosens and a missing one is stale', () => {
  const committed = snap({ sets: { overrides: { 'a.ts': { off: ['r'] }, 'b.ts': { off: ['q'] } } } });
  const current = snap({ sets: { overrides: { 'a.ts': { off: ['r', 's'] }, 'c.ts': { off: ['z'] } } } });
  const { loosened, stale } = compareSnapshots(committed, current);
  assert.equal(loosened.length, 2, loosened.join('\n'));
  assert.match(stale.join('\n'), /overrides: entry b\.ts no longer occurs/);
});

test('compareSnapshots: ENFORCEMENT_SETS read the other way (a new rule tightens, a removed or changed one loosens)', () => {
  assert.ok(ENFORCEMENT_SETS.has('rules'));
  const committed = snap({ sets: { rules: { 'r/a': 'error', 'r/b': 'error' } } });
  assert.deepEqual(compareSnapshots(committed, snap({ sets: { rules: { 'r/a': 'error', 'r/b': 'error', 'r/c': 'error' } } })).stale.length, 1);
  assert.equal(compareSnapshots(committed, snap({ sets: { rules: { 'r/a': 'error', 'r/b': 'error', 'r/c': 'error' } } })).loosened.length, 0);
  assert.match(compareSnapshots(committed, snap({ sets: { rules: { 'r/a': 'error' } } })).loosened.join(), /rules: entry r\/b no longer occurs/);
  assert.match(compareSnapshots(committed, snap({ sets: { rules: { 'r/a': 'warn', 'r/b': 'error' } } })).loosened.join(), /rules: r\/a changed/);
});

test('compareSnapshots: counts grow = loosening, shrink = stale', () => {
  const committed = snap({ counts: { 'disable-directive': 2 } });
  assert.match(compareSnapshots(committed, snap({ counts: { 'disable-directive': 3 } })).loosened[0], /2 -> 3/);
  assert.match(compareSnapshots(committed, snap({ counts: { 'disable-directive': 1 } })).stale[0], /2 -> 1/);
  assert.equal(compareSnapshots(snap(), snap({ counts: { fresh: 1 } })).loosened.length, 1, 'a count missing from the snapshot counts as 0');
});

test('compareSnapshots: arrays of plain strings are sets, object arrays keep their order', () => {
  const left = snap({ values: { plugins: ['b', 'a', 'c'], ordered: [{ id: 1 }, { id: 2 }] } });
  const reordered = snap({ values: { plugins: ['c', 'b', 'a'], ordered: [{ id: 1 }, { id: 2 }] } });
  assert.deepEqual(compareSnapshots(left, reordered), { loosened: [], stale: [] });
  const swappedObjects = snap({ values: { plugins: ['a', 'b', 'c'], ordered: [{ id: 2 }, { id: 1 }] } });
  assert.equal(compareSnapshots(left, swappedObjects).loosened.length, 1);
  assert.deepEqual(normalizeSnapshot({ b: [3, 1, 2], a: 'x' }), { a: 'x', b: [1, 2, 3] });
});

test('compareSnapshots: kit scope, narrowing roots or extensions loosens, adding one is stale, a new exclusion loosens', () => {
  const committed = snap({ sets: { 'kit.roots': { src: true, test: true }, 'kit.extensions': { '.ts': true, '.tsx': true }, 'kit.excludeContains': {} } });
  const narrowed = snap({ sets: { 'kit.roots': { src: true }, 'kit.extensions': { '.ts': true }, 'kit.excludeContains': { 'src/legacy': true } } });
  const narrowing = compareSnapshots(committed, narrowed);
  assert.equal(narrowing.loosened.length, 3, narrowing.loosened.join('\n'));
  const widened = snap({ sets: { 'kit.roots': { src: true, test: true, lib: true }, 'kit.extensions': { '.ts': true, '.tsx': true }, 'kit.excludeContains': {} } });
  assert.deepEqual(compareSnapshots(committed, widened).loosened, []);
  assert.equal(compareSnapshots(committed, widened).stale.length, 1);
});

const describe = (patch = {}) => ({ describe: { values: { hash: 'h1', plugins: ['a', 'b'] }, sets: { overrides: {}, rules: { 'r/a': 'error' } }, counts: { 'disable-directive': 0 }, ...patch } });
const gated = (t, fixture = describe()) => {
  const repo = makeRepo({ files: { 'src/a.ts': violations('r/a', 1) }, fixture });
  t.after(repo.cleanup);
  assert.equal(repo.ratchet('update').status, 0);
  repo.commit('initial');
  return repo;
};

test('cli: a missing snapshot fails check, update creates it, check then passes', (t) => {
  const repo = makeRepo({ files: { 'src/a.ts': 'x\n' }, fixture: describe() });
  t.after(repo.cleanup);
  const missing = repo.snapshot('check');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /config-snapshot\.fake-adapter\.json does not exist/);
  const update = repo.snapshot('update');
  assert.equal(update.status, 0, update.out);
  assert.match(update.stdout, /created; 0 loosened, 0 tightened/);
  assert.equal(repo.snapshot('check').status, 0);
  assert.equal(repo.snapshot('pre-push').status, 0);
  const written = repo.readJson('config-snapshot.fake-adapter.json');
  assert.deepEqual(Object.keys(written), ['adapter', 'counts', 'sets', 'values']);
  assert.deepEqual(written.sets['kit.roots'], { src: true });
});

test('probe: a new override entry (loosening) fails check and pre-push; update prints LOOSENED', (t) => {
  const repo = gated(t);
  repo.setFixture(describe({ sets: { overrides: { 'src/a.ts': { off: ['r/a'] } }, rules: { 'r/a': 'error' } } }));
  for (const mode of ['check', 'pre-push']) {
    const result = repo.snapshot(mode);
    assert.equal(result.status, 1, `${mode}: ${result.out}`);
    assert.match(result.stderr, /overrides: new entry src\/a\.ts/);
    assert.match(result.stderr, /`UPDATE-CMD`/);
  }
  const update = repo.snapshot('update');
  assert.match(update.stdout, /LOOSENED {2}overrides: new entry src\/a\.ts/);
  assert.equal(repo.snapshot('check').status, 0);
});

test('probe: an ignore key (value change), a disable comment (count growth) and a rule switched off all fail', (t) => {
  const repo = gated(t);
  repo.setFixture(describe({ values: { hash: 'h1', plugins: ['a', 'b'], ignorePatterns: ['src'] } }));
  assert.equal(repo.snapshot('check').status, 1, 'ignore patterns added');
  repo.setFixture(describe({ counts: { 'disable-directive': 1 } }));
  assert.match(repo.snapshot('check').stderr, /counts: disable-directive: 0 -> 1/);
  repo.setFixture(describe({ sets: { overrides: {}, rules: {} } }));
  const off = repo.snapshot('check');
  assert.equal(off.status, 1);
  assert.match(off.stderr, /rules: entry r\/a no longer occurs/);
});

test('probe: plugin list order does not matter (set semantics)', (t) => {
  const repo = gated(t);
  repo.setFixture(describe({ values: { hash: 'h1', plugins: ['b', 'a'] } }));
  assert.equal(repo.snapshot('check').status, 0);
});

test('stale: a stricter config fails check, only warns in pre-push', (t) => {
  const repo = gated(t);
  repo.setFixture(describe({ sets: { overrides: {}, rules: { 'r/a': 'error', 'r/new': 'error' } } }));
  const check = repo.snapshot('check');
  assert.equal(check.status, 1);
  assert.match(check.stderr, /stale entry/);
  const push = repo.snapshot('pre-push');
  assert.equal(push.status, 0, push.out);
  assert.match(push.stderr, /WARN config snapshot: 1 stale/);
});

test('an adapter without describeConfig is skipped and writes no snapshot', (t) => {
  const repo = makeRepo({ files: { 'src/a.ts': 'x\n' }, adapter: 'plain' });
  t.after(repo.cleanup);
  for (const mode of ['check', 'pre-push', 'update']) {
    const result = repo.snapshot(mode);
    assert.equal(result.status, 0, `${mode}: ${result.out}`);
    assert.match(result.stdout, /does not describe its config/);
  }
});

test('an unreadable snapshot exits 2; narrowing the kit config is reported through the standalone gate too', (t) => {
  const repo = gated(t);
  repo.setConfig({ excludeContains: ['src/'] });
  const narrowed = repo.snapshot('check');
  assert.equal(narrowed.status, 2, 'excluding everything leaves no files to lint, which is a setup error');
  repo.setConfig({ excludeContains: ['nothing-matches-this'] });
  const exclude = repo.snapshot('check');
  assert.equal(exclude.status, 1);
  assert.match(exclude.stderr, /kit\.excludeContains: new entry nothing-matches-this/);
  repo.setConfig({ excludeContains: [] });
  repo.write('config-snapshot.fake-adapter.json', '{ nope');
  assert.equal(repo.snapshot('check').status, 2);
});

test('cli: --json prints one document; a bad mode exits 2', (t) => {
  const repo = gated(t);
  const result = repo.snapshot('check', ['--json']);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { tool: 'config-snapshot', mode: 'check', status: 'ok', ok: true, loosened: [], stale: [] });
  assert.equal(repo.run('config-snapshot.mjs', ['--mode=bogus']).status, 2);
  assert.equal(repo.run('config-snapshot.mjs', ['--help']).status, 0);
});
