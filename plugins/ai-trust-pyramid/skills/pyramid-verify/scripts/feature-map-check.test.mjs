import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseExtractor } from './feature-map-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'feature-map-check.mjs');

const baseFeatures = () => [
  { id: 'billing.invoices', userTypes: ['admin'], routes: ['app/invoices'], twin: 'billing.invoices', coveredBy: ['e2e:invoices'] },
  { id: 'billing.settings', userTypes: ['admin'], routes: ['app/settings'], twin: { none: 'platform-native' }, coveredBy: ['e2e:settings'] },
];

function fixture({ features = baseFeatures(), screens, config = {}, baselines = {}, sibling } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fmap-test-'));
  const write = (relative, value) => {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), typeof value === 'string' ? value : JSON.stringify(value));
  };
  write('feature-map.json', { features });
  write('screens.json', screens ?? ['app/invoices', 'app/settings']);
  write('extract.mjs', "import fs from 'node:fs'; process.stdout.write(fs.readFileSync('screens.json', 'utf8'));\n");
  write('e2e/invoices.spec.ts', '// spec\n');
  write('e2e/settings.spec.ts', '// spec\n');
  for (const [name, value] of Object.entries(baselines)) write(`${name}-baseline.json`, value);
  if (sibling) write('sibling.json', sibling);
  write('fmap.config.json', {
    map: 'feature-map.json',
    extractor: 'node extract.mjs',
    userTypes: ['admin', 'member'],
    reasons: ['platform-native', 'planned', 'real-gap'],
    coverageResolvers: { e2e: 'e2e/{value}.spec.ts' },
    baselines: Object.fromEntries(Object.keys(baselines).map((name) => [name, `${name}-baseline.json`])),
    ...(sibling ? { sibling: 'sibling.json' } : {}),
    ...config,
  });
  return {
    dir,
    write,
    run: (extra = []) => {
      const result = spawnSync(process.execPath, [SCRIPT, '--config=fmap.config.json', ...extra], { cwd: dir, encoding: 'utf8' });
      return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const types = (result) => new Set(JSON.parse(result.stdout).failures.map((failure) => failure.type));

test('a consistent map passes', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 0, result.out);
});

test('a screen the map does not claim fails until it is classified (P57), and a vanished screen fails too', (t) => {
  const f = fixture({ screens: ['app/invoices', 'app/settings', 'app/new-screen'] });
  t.after(f.cleanup);
  assert.ok(types(f.run(['--json'])).has('unmapped-screen'));
  f.write('screens.json', ['app/invoices']);
  assert.ok(types(f.run(['--json'])).has('unknown-route'));
});

test('id grammar, duplicate ids, unknown user types, claimed-twice screens and bad parents fail', (t) => {
  const features = [
    { id: 'Billing_Bad', userTypes: ['admin'], routes: ['app/invoices'], twin: 'x', coveredBy: ['e2e:invoices'] },
    { id: 'billing.settings', userTypes: ['nobody'], routes: ['app/settings'], twin: 'x', coveredBy: ['e2e:settings'] },
    { id: 'billing.settings', userTypes: ['admin'], routes: ['app/settings'], parent: 'missing', twin: 'x', coveredBy: ['e2e:settings'] },
  ];
  const f = fixture({ features });
  t.after(f.cleanup);
  const found = types(f.run(['--json']));
  for (const type of ['bad-id', 'duplicate-id', 'bad-user-type', 'bad-parent']) assert.ok(found.has(type), type);
});

test('planned and real-gap parity reasons require a ticket; bare "none" is undecided (P55-P57 family)', (t) => {
  const features = baseFeatures();
  features[1].twin = { none: 'planned' };
  const f = fixture({ features });
  t.after(f.cleanup);
  const noTicket = f.run();
  assert.equal(noTicket.status, 1);
  assert.match(noTicket.out, /ticket-required/);
  features[1].twin = { none: 'planned', ticket: 'PROJ-42' };
  f.write('feature-map.json', { features });
  assert.equal(f.run().status, 0);
  features[1].twin = 'none';
  f.write('feature-map.json', { features });
  const undecided = f.run(['--json']);
  assert.ok(types(undecided).has('undecided-parity'));
});

test('an explicit parent inherits the parity decision of its parent', (t) => {
  const features = baseFeatures();
  features.push({ id: 'billing.invoices-detail', userTypes: ['admin'], routes: ['app/detail'], parent: 'billing.invoices', coveredBy: ['e2e:invoices'] });
  const f = fixture({ features, screens: ['app/invoices', 'app/settings', 'app/detail'] });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0);
});

test('coverage must resolve to a file, unknown kinds fail, uncovered features must be frozen', (t) => {
  const features = baseFeatures();
  features[0].coveredBy = ['e2e:does-not-exist', 'cypress:x'];
  features[1].coveredBy = [];
  const f = fixture({ features });
  t.after(f.cleanup);
  const found = types(f.run(['--json']));
  for (const type of ['covered-by-missing', 'bad-covered-by', 'uncovered']) assert.ok(found.has(type), type);
});

test('baselines: maxEntries must equal the entry count (P56), stale entries fail, frozen entries pass', (t) => {
  const features = baseFeatures();
  features[1].coveredBy = [];
  const ok = fixture({ features, baselines: { coverage: { maxEntries: 1, ids: ['billing.settings'] } } });
  t.after(ok.cleanup);
  assert.equal(ok.run().status, 0, ok.run().out);
  const loose = fixture({ features, baselines: { coverage: { maxEntries: 5, ids: ['billing.settings'] } } });
  t.after(loose.cleanup);
  assert.ok(types(loose.run(['--json'])).has('baseline-cap'));
  const stale = fixture({ baselines: { coverage: { maxEntries: 1, ids: ['billing.invoices'] } } });
  t.after(stale.cleanup);
  const staleResult = stale.run(['--json']);
  assert.ok(types(staleResult).has('stale-baseline'));
  const dup = fixture({ features, baselines: { coverage: { maxEntries: 2, ids: ['billing.settings', 'billing.settings'] } } });
  t.after(dup.cleanup);
  assert.ok(types(dup.run(['--json'])).has('duplicate-baseline-entry'));
});

test('extractor blind spots are loud: rawCount mismatch and duplicate keys (P54)', (t) => {
  const f = fixture({ screens: { keys: ['app/invoices', 'app/settings'], rawCount: 3 } });
  t.after(f.cleanup);
  assert.ok(types(f.run(['--json'])).has('extractor-blind-spot'));
  f.write('screens.json', ['app/invoices', 'app/settings', 'app/settings']);
  assert.ok(types(f.run(['--json'])).has('duplicate-screen-key'));
});

test('a sibling map is REQUIRED when configured (P55): missing exits 2, unknown twin fails, known twin passes', (t) => {
  const f = fixture({ sibling: { features: [{ id: 'billing.invoices' }] } });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0);
  f.write('sibling.json', { features: [{ id: 'other.thing' }] });
  assert.ok(types(f.run(['--json'])).has('unknown-twin'));
  rmSync(path.join(f.dir, 'sibling.json'));
  const missing = f.run();
  assert.equal(missing.status, 2);
  assert.match(missing.out, /never silently skipped/);
});

test('setup errors exit 2: failing extractor, empty extractor, config typo, bad baseline file', (t) => {
  const crash = fixture({ config: { extractor: 'node nothing.mjs' } });
  t.after(crash.cleanup);
  assert.equal(crash.run().status, 2);
  const empty = fixture({ screens: [] });
  t.after(empty.cleanup);
  assert.equal(empty.run().status, 2);
  const typo = fixture({ config: { usertypes: [] } });
  t.after(typo.cleanup);
  assert.match(typo.run().out, /unknown key/);
  const bad = fixture({ baselines: { coverage: { nope: true } } });
  t.after(bad.cleanup);
  assert.equal(bad.run().status, 2);
});

test('parseExtractor accepts arrays, objects and lines', () => {
  assert.deepEqual(parseExtractor('["a","b"]'), { keys: ['a', 'b'], rawCount: null });
  assert.deepEqual(parseExtractor('{"keys":["a"],"rawCount":2}'), { keys: ['a'], rawCount: 2 });
  assert.deepEqual(parseExtractor('a\n b \n'), { keys: ['a', 'b'], rawCount: null });
  assert.throws(() => parseExtractor('[1]'), /non-empty string keys/);
});
