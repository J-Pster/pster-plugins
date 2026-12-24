import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LayoutError, detectLayout, requireLayout } from './layout.mjs';

function repo(t, files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [relative, text] of Object.entries(files)) {
    const full = path.join(dir, relative);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
const mustThrow = (fn, pattern) => assert.throws(fn, (error) => error instanceof LayoutError && error.code === 2 && pattern.test(error.message));

test('a repo with no gate files has no layout, and .trust-pyramid alone is not a marker', (t) => {
  assert.equal(detectLayout(repo(t, { 'README.md': '# x' })), null);
  assert.equal(detectLayout(repo(t, { '.trust-pyramid/ledger.md': 'notes', '.trust-pyramid/inventories/a.json': {} })), null);
});

test('trust-kit: configs (not the commit config), baselines, snapshots, vendored kit, version and commands', (t) => {
  const dir = repo(t, {
    'trust-kit.config.json': { adapter: 'pattern', baseline: 'trust-baseline.json' },
    'trust-kit.text.config.json': { adapter: 'pattern', baseline: 'trust-baseline.text.json' },
    'trust-kit.commit.config.json': {},
    'trust-baseline.json': {},
    'trust-baseline.text.json': {},
    'config-snapshot.pattern.json': {},
    'tools/trust-kit/VERSION.json': { version: '0.2.0', sha256: 'x', sourceId: 'ai-trust-pyramid@0.2.0' },
    'tools/trust-kit/rules-doc.mjs': '// doc',
  });
  const layout = detectLayout(dir);
  assert.equal(layout.id, 'trust-kit');
  assert.equal(layout.kitDir, 'tools/trust-kit');
  assert.equal(layout.scriptsDir, 'tools/trust-kit');
  assert.equal(layout.vendored, true);
  assert.equal(layout.version, '0.2.0');
  assert.deepEqual(layout.configs, ['trust-kit.config.json', 'trust-kit.text.config.json']);
  assert.deepEqual(layout.baselines, ['trust-baseline.json', 'trust-baseline.text.json']);
  assert.deepEqual(layout.snapshots, ['config-snapshot.pattern.json']);
  assert.equal(layout.commands.check, 'node tools/trust-kit/ratchet.mjs --mode=check && node tools/trust-kit/ratchet.mjs --mode=check --config=trust-kit.text.config.json');
  assert.equal(layout.commands.update.split(' && ').length, 2);
  assert.deepEqual(layout.commands.rulesDoc, { script: 'tools/trust-kit/rules-doc.mjs', write: 'node tools/trust-kit/rules-doc.mjs --write', check: 'node tools/trust-kit/rules-doc.mjs --check' });
  assert.equal(layout.commands.verifyVendor, 'node tools/trust-kit/verify-vendor.mjs');
  assert.match(layout.commands.coverage, /trust-coverage\/scripts\/coverage\.mjs --root/);
});

test('trust-kit honours kitDir of .trust-pyramid/config.json', (t) => {
  const dir = repo(t, { 'trust-kit.config.json': { adapter: 'pattern' }, '.trust-pyramid/config.json': { kitDir: 'vendor\\gate\\' }, 'vendor/gate/VERSION.json': { version: '0.1.0' } });
  const layout = detectLayout(dir);
  assert.equal(layout.kitDir, 'vendor/gate');
  assert.equal(layout.version, '0.1.0');
  assert.equal(layout.commands.rulesDoc, null, 'a kit without rules-doc.mjs reports null, which is "not available", not an error');
});

test('lint-kit: configs, baselines, version from the tag, scripts under src, npm scripts preferred, rules doc when vendored', (t) => {
  const dir = repo(t, {
    'lint-kit.config.json': { adapter: 'oxlint' },
    'lint-kit.text.json': { adapter: 'text', baseline: 'lint-baseline.text.json' },
    'lint-baseline.json': {},
    'lint-baseline.text.json': {},
    'config-snapshot.oxlint.json': {},
    'tools/lint-kit/VERSION.json': { tag: 'v1.19.1', commit: 'abc', sha256: 'x' },
    'tools/lint-kit/src/rules-doc.mjs': '// doc',
    'package.json': { scripts: { lint: 'node tools/lint-kit/src/ratchet.mjs --mode=check', 'lint:update': 'node tools/lint-kit/src/ratchet.mjs --mode=update' } },
  });
  const layout = detectLayout(dir);
  assert.equal(layout.id, 'lint-kit');
  assert.equal(layout.kitDir, 'tools/lint-kit');
  assert.equal(layout.scriptsDir, 'tools/lint-kit/src');
  assert.equal(layout.version, '1.19.1');
  assert.deepEqual(layout.configs, ['lint-kit.config.json', 'lint-kit.text.json']);
  assert.deepEqual(layout.baselines, ['lint-baseline.json', 'lint-baseline.text.json']);
  assert.equal(layout.commands.check, 'npm run lint');
  assert.equal(layout.commands.update, 'npm run lint:update');
  assert.deepEqual(layout.commands.ratchetCheck, ['node tools/lint-kit/src/ratchet.mjs --mode=check', 'node tools/lint-kit/src/ratchet.mjs --mode=check --config=lint-kit.text.json']);
  assert.equal(layout.commands.rulesDoc.check, 'node tools/lint-kit/src/rules-doc.mjs --check');
  assert.equal(layout.commands.verifyVendor, 'node tools/lint-kit/verify-vendor.mjs');
  assert.match(layout.commands.coverage, /<lint-kit repo>\/coverage\.mjs/);
});

test('lint-kit without npm scripts falls back to the ratchet invocations of every config', (t) => {
  const layout = detectLayout(repo(t, { 'lint-kit.config.json': { adapter: 'oxlint' }, 'lint-kit.stylelint.json': { adapter: 'stylelint' } }));
  assert.equal(layout.vendored, false);
  assert.equal(layout.version, null);
  assert.equal(layout.commands.check, 'node tools/lint-kit/src/ratchet.mjs --mode=check && node tools/lint-kit/src/ratchet.mjs --mode=check --config=lint-kit.stylelint.json');
});

test('any single marker is enough: a baseline file or the vendored directory alone', (t) => {
  assert.equal(detectLayout(repo(t, { 'lint-baseline.json': {} })).id, 'lint-kit');
  assert.equal(detectLayout(repo(t, { 'trust-baseline.json': {} })).id, 'trust-kit');
  assert.equal(detectLayout(repo(t, { 'tools/lint-kit/VERSION.json': { tag: 'v1.0.0' } })).id, 'lint-kit');
});

test('both layouts is an error that names the markers of each and what to do', (t) => {
  const dir = repo(t, { 'trust-kit.config.json': {}, 'lint-baseline.json': {}, 'tools/lint-kit/VERSION.json': { tag: 'v1.0.0' } });
  mustThrow(() => detectLayout(dir), /two layouts[\s\S]*trust-kit: trust-kit\.config\.json[\s\S]*lint-kit: lint-baseline\.json, tools\/lint-kit\/[\s\S]*Keep one gate/);
});

test('a malformed marker file is an error, never read as "no layout"', (t) => {
  mustThrow(() => detectLayout(repo(t, { 'lint-kit.config.json': {}, 'tools/lint-kit/VERSION.json': '{ nope' })), /VERSION\.json is not valid JSON/);
  mustThrow(() => detectLayout(repo(t, { 'trust-kit.config.json': {}, '.trust-pyramid/config.json': '{ nope' })), /\.trust-pyramid\/config\.json is not valid JSON/);
  mustThrow(() => detectLayout(repo(t, { 'lint-kit.config.json': '{ nope' })), /lint-kit\.config\.json is not valid JSON/);
  mustThrow(() => detectLayout(path.join(tmpdir(), 'trust-layout-does-not-exist')), /is not a directory/);
});

test('requireLayout explains how to get a gate when there is none', (t) => {
  mustThrow(() => requireLayout(repo(t, { 'README.md': 'x' }), 'the burn-down'), /the burn-down has nothing to work on[\s\S]*ratchet-gate/);
  assert.equal(requireLayout(repo(t, { 'lint-baseline.json': {} })).id, 'lint-kit');
});
