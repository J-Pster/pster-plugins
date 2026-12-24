import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadAdapter, resolveAdapterPath, validateAnalysis } from '../lib/adapter.mjs';
import {
  emptyBaseline, freezeNew, parseBaseline, readBaseline, rulesWithDebt, serializeBaseline, shrink, totalViolations, writeBaseline,
} from '../lib/baseline.mjs';
import { canonicalJson, hashOf, sortKeys } from '../lib/canonical-json.mjs';
import { KitError } from '../lib/cli.mjs';
import { assertKnownKeys, loadConfig } from '../lib/config.mjs';
import { makeRepo } from './helpers.mjs';

const sample = () => ({ enabledRules: ['z/rule', 'a/rule'], violations: { 'src/b.ts': { 'z/rule': 2, 'a/rule': 1 }, 'src/a.ts': { 'a/rule': 3 } }, frozenScopes: ['test/', 'lib/'] });

test('serializeBaseline is deterministic: sorted keys, one file per line, trailing newline, LF', () => {
  const text = serializeBaseline(sample());
  assert.ok(text.endsWith('}\n'));
  assert.ok(!text.includes('\r'));
  assert.deepEqual(parseBaseline(text).enabledRules, ['a/rule', 'z/rule']);
  assert.ok(text.indexOf('src/a.ts') < text.indexOf('src/b.ts'));
  assert.match(text, /"src\/b\.ts": \{ "a\/rule": 1, "z\/rule": 2 \}/);
  assert.ok(text.indexOf('"lib/"') < text.indexOf('"test/"'));
  assert.equal(serializeBaseline(sample()), text, 'same input, same bytes');
});

test('serializeBaseline drops files without rules and omits empty frozenScopes', () => {
  const text = serializeBaseline({ enabledRules: ['r'], violations: { 'a.ts': {}, 'b.ts': { r: 1 } } });
  assert.doesNotMatch(text, /a\.ts/);
  assert.doesNotMatch(text, /frozenScopes/);
  assert.deepEqual(JSON.parse(serializeBaseline(emptyBaseline())), { version: 1, enabledRules: [], violations: {} });
});

test('parseBaseline round-trips and rejects every malformed shape with a KitError (exit 2)', () => {
  const round = parseBaseline(serializeBaseline(sample()));
  assert.deepEqual(round.violations['src/b.ts'], { 'a/rule': 1, 'z/rule': 2 });
  assert.deepEqual(round.frozenScopes, ['lib/', 'test/']);
  const bad = [
    '{ nope',
    '[]',
    JSON.stringify({ version: 2, enabledRules: [], violations: {} }),
    JSON.stringify({ enabledRules: 'r', violations: {} }),
    JSON.stringify({ enabledRules: [], violations: [] }),
    JSON.stringify({ enabledRules: [], violations: { 'a.ts': { r: 0 } } }),
    JSON.stringify({ enabledRules: [], violations: { 'a.ts': { r: 1.5 } } }),
    JSON.stringify({ enabledRules: [], violations: { 'a.ts': [] } }),
    JSON.stringify({ enabledRules: [], violations: {}, frozenScopes: 'test/' }),
  ];
  for (const text of bad) {
    assert.throws(() => parseBaseline(text, 'b.json'), (error) => error instanceof KitError && error.code === 2, text);
  }
  assert.equal(parseBaseline('{"enabledRules":[],"violations":{}}').version, 1, 'a missing version is read as 1');
});

test('readBaseline: a missing file is an error unless missingOk; writeBaseline writes only on change', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-baseline-'));
  try {
    const file = path.join(dir, 'b.json');
    assert.throws(() => readBaseline(file), /does not exist/);
    assert.deepEqual(readBaseline(file, { missingOk: true }), emptyBaseline());
    assert.equal(writeBaseline(file, sample()), true);
    assert.equal(writeBaseline(file, sample()), false, 'identical bytes are not rewritten');
    assert.deepEqual(readBaseline(file).enabledRules, ['a/rule', 'z/rule']);
    writeFileSync(file, '{ broken');
    assert.throws(() => readBaseline(file), /not valid JSON/);
    writeFileSync(file, `﻿${serializeBaseline(sample())}`);
    assert.equal(readBaseline(file).enabledRules.length, 2, 'a BOM is tolerated');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shrink lowers counts, deletes a rule at 0 and a file with no rules, and never raises', () => {
  const violations = { 'a.ts': { r: 3, q: 1 }, 'b.ts': { r: 2 } };
  shrink(violations, [
    { file: 'a.ts', rule: 'r', count: 1 },
    { file: 'a.ts', rule: 'q', count: 0 },
    { file: 'b.ts', rule: 'r', count: 0 },
    { file: 'ghost.ts', rule: 'r', count: 0 },
  ]);
  assert.deepEqual(violations, { 'a.ts': { r: 1 } });
  shrink(violations, [{ file: 'a.ts', rule: 'r', count: 9 }]);
  assert.deepEqual(violations, { 'a.ts': { r: 1 } }, 'a higher count is ignored: shrink cannot raise');
});

test('freezeNew adds only untracked pairs and never overwrites a tracked one', () => {
  const violations = { 'a.ts': { r: 1 } };
  const frozen = freezeNew(violations, [
    { file: 'a.ts', rule: 'r', count: 9 },
    { file: 'a.ts', rule: 'q', count: 2 },
    { file: 'b.ts', rule: 'q', count: 3 },
    { file: 'c.ts', rule: 'q', count: 0 },
  ]);
  assert.equal(frozen, 5);
  assert.deepEqual(violations, { 'a.ts': { r: 1, q: 2 }, 'b.ts': { q: 3 } });
  assert.equal(totalViolations(violations), 6);
  assert.equal(rulesWithDebt(violations), 2);
});

test('canonical JSON: key order never changes the text or the hash; arrays keep their order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 1, c: 2 } }), '{"a":{"c":2,"d":1},"b":1}');
  assert.equal(hashOf({ a: 1, b: 2 }), hashOf({ b: 2, a: 1 }));
  assert.notEqual(hashOf([1, 2]), hashOf([2, 1]));
  assert.deepEqual(sortKeys({ b: [{ z: 1, y: 2 }] }), { b: [{ y: 2, z: 1 }] });
  assert.equal(canonicalJson(undefined), 'undefined');
  assert.notEqual(canonicalJson(null), canonicalJson(undefined));
});

const configRepo = (t, config = {}) => {
  const repo = makeRepo({ config, files: { 'src/a.ts': 'x\n' } });
  t.after(repo.cleanup);
  return repo;
};

test('loadConfig applies defaults, normalizes roots and ignores keys starting with _', (t) => {
  const repo = configRepo(t, { roots: ['./src/'], _comment: 'note', _other: { any: 1 } });
  const config = loadConfig(repo.dir, repo.configName);
  assert.deepEqual(config.roots, ['src']);
  assert.equal(config.baselineFile, 'trust-baseline.json');
  assert.equal(config.baseRef, 'origin/main');
  assert.equal(config.fixCommand, 'FIX-CMD');
  assert.deepEqual(config.typecheckCommands, []);
  assert.equal(config.name, 'fake-adapter');
  assert.ok(!('_comment' in config.raw));
});

test('loadConfig: the default update hint is a node command for this kit, never npm', (t) => {
  const repo = makeRepo({ files: { 'src/a.ts': 'x\n' }, config: { updateCommand: undefined } });
  t.after(repo.cleanup);
  const config = loadConfig(repo.dir, repo.configName);
  assert.match(config.updateCommand, /^node .*ratchet\.mjs --mode=update$/);
  assert.doesNotMatch(config.updateCommand, /npm|npx|yarn|pnpm/);
  const named = makeRepo({ files: { 'src/a.ts': 'x\n' }, configName: 'trust-kit.style.config.json', config: { updateCommand: undefined } });
  t.after(named.cleanup);
  const namedConfig = loadConfig(named.dir, named.configName);
  assert.match(namedConfig.updateCommand, /--config=trust-kit\.style\.config\.json$/);
  assert.equal(namedConfig.name, 'style');
});

test('loadConfig rejects bad values with a KitError (exit 2)', (t) => {
  const repo = configRepo(t);
  const cases = [
    { adapter: 3 },
    { roots: [] },
    { roots: 'src' },
    { extensions: ['ts'] },
    { excludeContains: [1] },
    { baseline: '' },
    { baseRef: '--evil' },
    { fixCommand: 5 },
    { updateCommand: '' },
    { relatedTestCommand: 'jest' },
    { typecheckCommands: [''] },
    { moduleRoots: [] },
    { scopes: [{ config: 'x' }] },
    { protectedConfigGlobs: ['(unclosed'] },
    { proof: [] },
  ];
  for (const patch of cases) {
    repo.setConfig({ adapter: './fake-adapter.mjs', roots: ['src'], extensions: ['.ts'], excludeContains: undefined, baseline: undefined, baseRef: undefined, fixCommand: undefined, updateCommand: 'U', ...patch });
    assert.throws(() => loadConfig(repo.dir, repo.configName), (error) => error instanceof KitError && error.code === 2, JSON.stringify(patch));
  }
  assert.throws(() => loadConfig(repo.dir, 'missing.json'), /not found/);
});

test('assertKnownKeys: a typo or an unlisted adapter key exits 2, a declared adapter key is fine', (t) => {
  const repo = configRepo(t, { rules: [], fakeLabel: 'x' });
  const config = loadConfig(repo.dir, repo.configName);
  assert.throws(() => assertKnownKeys(config, ['fakeLabel']), /unknown key\(s\) "rules"/);
  assert.doesNotThrow(() => assertKnownKeys(config, ['fakeLabel', 'rules']));
  assert.doesNotThrow(() => assertKnownKeys({ ...config, raw: { adapter: 'x', roots: ['a'], fixCommand: null } }, []));
});

test('resolveAdapterPath: built-ins, repo-local paths, outside paths and unknown names', (t) => {
  const repo = configRepo(t);
  const config = loadConfig(repo.dir, repo.configName);
  assert.match(resolveAdapterPath({ ...config, adapter: 'pattern' }).replaceAll('\\', '/'), /kit\/adapters\/pattern\.mjs$/);
  assert.equal(resolveAdapterPath({ ...config, adapter: './fake-adapter.mjs' }), path.join(repo.dir, 'fake-adapter.mjs'));
  assert.throws(() => resolveAdapterPath({ ...config, adapter: '../outside.mjs' }), /must live inside the repo/);
  assert.throws(() => resolveAdapterPath({ ...config, adapter: 'mystery' }), /unknown adapter "mystery"/);
});

test('validateAnalysis: sorted unique rules, repo-relative files, and exit 2 on every contract breach', () => {
  const cwd = path.resolve(tmpdir(), 'repo');
  const context = { cwd, adapter: 'x' };
  const ok = validateAnalysis({ enabledRules: ['b', 'a', 'a'], diagnostics: [{ file: '.\\src\\a.ts', rule: 'a' }, { file: path.join(cwd, 'src', 'b.ts'), rule: 'b', message: 7 }] }, context);
  assert.deepEqual(ok.enabledRules, ['a', 'b']);
  assert.deepEqual(ok.diagnostics.map((item) => item.file), ['src/a.ts', 'src/b.ts']);
  assert.equal(ok.diagnostics[1].message, '7');
  const breaches = [
    undefined,
    'text',
    { enabledRules: 'a', diagnostics: [] },
    { enabledRules: [], diagnostics: [] },
    { enabledRules: ['a'], diagnostics: 'none' },
    { enabledRules: ['a'], diagnostics: [null] },
    { enabledRules: ['a'], diagnostics: [{ rule: 'a' }] },
    { enabledRules: ['a'], diagnostics: [{ file: 'f.ts' }] },
    { enabledRules: ['a'], diagnostics: [{ file: 'f.ts', rule: 'ghost' }] },
    { enabledRules: ['a'], diagnostics: [{ file: path.resolve(cwd, '..', 'elsewhere.ts'), rule: 'a' }] },
  ];
  for (const result of breaches) {
    assert.throws(() => validateAnalysis(result, context), (error) => error instanceof KitError && error.code === 2, JSON.stringify(result));
  }
});

test('loadAdapter wraps analyze, exposes optional hooks and refuses a module that cannot load', async (t) => {
  const repo = configRepo(t);
  const config = loadConfig(repo.dir, repo.configName);
  const adapter = await loadAdapter(config);
  assert.equal(typeof adapter.describeConfig, 'function');
  const result = await adapter.analyze({ files: ['src/a.ts'], whole: false });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.enabledRules, ['disable-directive', 'r/a', 'r/b']);
  const plain = await loadAdapter({ ...config, adapter: './fake-adapter-plain.mjs', raw: { ...config.raw, adapter: './fake-adapter-plain.mjs' } });
  assert.equal(plain.describeConfig, undefined);
  repo.write('broken-adapter.mjs', 'export const nothing = 1;\n');
  await assert.rejects(loadAdapter({ ...config, adapter: './broken-adapter.mjs' }), /must export analyze\(\)/);
  await assert.rejects(loadAdapter({ ...config, adapter: './does-not-exist.mjs' }), /cannot load adapter/);
  repo.write('keys-adapter.mjs', 'export const configKeys = 7; export async function analyze() { return {}; }\n');
  await assert.rejects(loadAdapter({ ...config, adapter: './keys-adapter.mjs' }), /"configKeys" that is not an array/);
  assert.equal(readFileSync(path.join(repo.dir, 'violations.json'), 'utf8').includes('enabledRules'), true);
});
