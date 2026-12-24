import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluate, globToRegExp, normalizeConfig, parseKeys } from './inventory-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'inventory-check.mjs');

function fixture({ keys = ['GET /a', 'POST /b', 'POST /hook'], rows, config = {}, discoverSource } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'inv-test-'));
  const write = (relative, text) => {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), text);
  };
  write('discover.mjs', discoverSource ?? `console.log(JSON.stringify(${JSON.stringify(keys)}));\n`);
  write('registry.json', JSON.stringify(rows ?? [
    { key: 'GET /a', kind: 'read-only', how: 'a read only route without effects' },
    { key: 'POST /b', kind: 'KNOWN_GAP', how: 'redelivery not pinned by a spec yet' },
    { key: 'POST /hook', kind: 'claim-store', how: 'claims the delivery id by unique insert' },
  ]));
  write('inv.json', JSON.stringify({
    name: 'entry-points',
    discover: { command: 'node discover.mjs' },
    registry: 'registry.json',
    kinds: ['claim-store', 'unique-key', 'natural-state', 'read-only', 'KNOWN_GAP'],
    ceiling: 1,
    canary: ['POST /hook'],
    minCount: 3,
    ...config,
  }));
  return {
    dir,
    write,
    run: (extra = []) => {
      const result = spawnSync(process.execPath, [SCRIPT, '--config=inv.json', ...extra], { cwd: dir, encoding: 'utf8' });
      return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('a registry that matches discovery with a tight ceiling passes', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /discovered 3, registry 3, KNOWN_GAP 1 \(ceiling 1\)/);
});

test('a discovered key with no row fails and says how to add it', (t) => {
  const f = fixture({ keys: ['GET /a', 'POST /b', 'POST /hook', 'POST /new'] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /FAIL missing/);
  assert.match(result.out, /"POST \/new" is discovered but not in the registry/);
  assert.match(result.out, /Add a row/);
});

test('a row that matches nothing is stale and must be deleted', (t) => {
  const f = fixture({ keys: ['GET /a', 'POST /hook', 'GET /c'], config: { minCount: 3 }, rows: [
    { key: 'GET /a', kind: 'read-only', how: 'a read only route without effects' },
    { key: 'POST /hook', kind: 'claim-store', how: 'claims the delivery id by unique insert' },
    { key: 'GET /c', kind: 'read-only', how: 'a read only route without effects' },
    { key: 'POST /gone', kind: 'KNOWN_GAP', how: 'was removed from the code last month' },
  ] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /FAIL stale/);
  assert.match(result.out, /"POST \/gone" matches nothing/);
});

test('duplicate rows, invalid kinds and a short "how" each fail', (t) => {
  const f = fixture({ rows: [
    { key: 'GET /a', kind: 'read-only', how: 'a read only route without effects' },
    { key: 'GET /a', kind: 'read-only', how: 'a read only route without effects' },
    { key: 'POST /b', kind: 'made-up', how: 'x' },
    { key: 'POST /hook', kind: 'claim-store', how: 'claims the delivery id by unique insert' },
  ], config: { ceiling: 0 } });
  t.after(f.cleanup);
  const result = f.run(['--json']);
  const parsed = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  const types = new Set(parsed.failures.map((failure) => failure.type));
  for (const type of ['duplicate', 'invalid-kind', 'how-too-short']) assert.ok(types.has(type), `expected ${type}`);
});

test('the known-gap ceiling is two-sided: growth fails and slack fails', (t) => {
  const grown = fixture({ config: { ceiling: 0 } });
  t.after(grown.cleanup);
  const over = grown.run();
  assert.equal(over.status, 1);
  assert.match(over.out, /gap-over-ceiling/);
  assert.match(over.out, /never raise the ceiling/);
  const slack = fixture({ config: { ceiling: 5 } });
  t.after(slack.cleanup);
  const loose = slack.run();
  assert.equal(loose.status, 1);
  assert.match(loose.out, /ceiling-slack/);
  assert.match(loose.out, /Lower "ceiling" to 1/);
});

test('a broken discoverer fails through the canary and the minimum count (it cannot pass by finding less)', (t) => {
  const f = fixture({ keys: ['GET /a'] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /canary-absent|canary "POST \/hook" was not discovered/);
  assert.match(result.out, /below minCount 3/);
});

test('a discoverer that finds nothing fails (exit 1), a discoverer that crashes is a setup error (exit 2)', (t) => {
  const empty = fixture({ keys: [] });
  t.after(empty.cleanup);
  const none = empty.run();
  assert.equal(none.status, 1);
  assert.match(none.out, /nothing-discovered|found no keys/);
  const crash = fixture({ discoverSource: 'process.exit(3);\n' });
  t.after(crash.cleanup);
  const failed = crash.run();
  assert.equal(failed.status, 2);
  assert.match(failed.out, /never read as "nothing found"/);
});

test('setup errors exit 2: unknown config key, missing registry, missing config option', (t) => {
  const f = fixture({ config: { cieling: 1 } });
  t.after(f.cleanup);
  const typo = f.run();
  assert.equal(typo.status, 2);
  assert.match(typo.out, /unknown key\(s\) cieling/);
  const g = fixture();
  t.after(g.cleanup);
  rmSync(path.join(g.dir, 'registry.json'));
  assert.equal(g.run().status, 2);
  const none = spawnSync(process.execPath, [SCRIPT], { cwd: g.dir, encoding: 'utf8' });
  assert.equal(none.status, 2);
});

test('glob plus regex discovery works and a bad key group is a setup error', (t) => {
  const f = fixture({ config: { discover: { glob: 'src/**/*.txt', regex: 'route\\("([^"]+)"\\)', keyGroup: 1 }, minCount: 2, canary: ['/x'], ceiling: 0 }, rows: [
    { key: '/x', kind: 'read-only', how: 'a read only route without effects' },
    { key: '/y', kind: 'read-only', how: 'a read only route without effects' },
  ] });
  t.after(f.cleanup);
  f.write('src/one/a.txt', 'route("/x")\nroute("/y")\n');
  f.write('src/b.md', 'route("/ignored")\n');
  const ok = f.run();
  assert.equal(ok.status, 0, ok.out);
  const bad = fixture({ config: { discover: { glob: 'src/**/*.txt', regex: 'route\\("([^"]+)"\\)', keyGroup: 4 } } });
  t.after(bad.cleanup);
  bad.write('src/a.txt', 'route("/x")\n');
  assert.equal(bad.run().status, 2);
});

test('helpers: parseKeys, globToRegExp, normalizeConfig, evaluate', () => {
  assert.deepEqual(parseKeys('a\n\n b \n', 'x'), ['a', 'b']);
  assert.deepEqual(parseKeys('[{"key":"k"},"j"]', 'x'), ['k', 'j']);
  assert.throws(() => parseKeys('[1]', 'x'), /without a string key/);
  assert.ok(globToRegExp('src/**/*.ts').test('src/a/b/c.ts'));
  assert.ok(globToRegExp('src/**/*.ts').test('src/c.ts'));
  assert.ok(!globToRegExp('src/*.ts').test('src/a/c.ts'));
  assert.throws(() => normalizeConfig({ name: 'x', discover: {}, registry: 'r', kinds: ['KNOWN_GAP'], ceiling: -1 }), /ceiling/);
  const config = normalizeConfig({ name: 'x', discover: { command: 'node a' }, registry: 'r', kinds: ['KNOWN_GAP', 'ok'], ceiling: 0, _note: 'ignored' });
  assert.deepEqual(evaluate(config, ['k'], [{ key: 'k', kind: 'ok', how: 'long enough text' }]), []);
});
