import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as eslint from '../adapters/eslint.mjs';
import * as oxlint from '../adapters/oxlint.mjs';
import { KitError } from '../lib/cli.mjs';
import { offRulesMap, readJsonc, severityOf, stripJsonComments } from '../lib/js-linter-common.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;
const CWD = path.resolve('/repo');
const abs = (file) => path.join(CWD, file);

const tempDir = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-lint-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('parseEslintJson maps messages to rule diagnostics and parse errors to parse-error', () => {
  const recorded = JSON.stringify([
    {
      filePath: abs('src/a.js'),
      messages: [
        { ruleId: 'no-debugger', message: 'Unexpected debugger statement.', line: 3, column: 1 },
        { ruleId: null, fatal: true, message: 'Parsing error: Unexpected token', line: 1, column: 5 },
        { ruleId: null, message: "Unused eslint-disable directive (no problems were reported from 'x').", line: 9, column: 1 },
      ],
    },
    { filePath: abs('src/b.js'), messages: [] },
  ]);
  const diagnostics = eslint.parseEslintJson(recorded, CWD);
  assert.deepEqual(diagnostics.map((d) => [d.file, d.rule, d.line]), [
    ['src/a.js', 'no-debugger', 3],
    ['src/a.js', 'parse-error', 1],
    ['src/a.js', 'unused-disable-directive', 9],
  ]);
});

test('parseEslintJson exits 2 on a non-array, a bad entry, a rule-less message and invalid JSON', () => {
  assert.throws(() => eslint.parseEslintJson('{}', CWD), exits2);
  assert.throws(() => eslint.parseEslintJson('[{"nope":1}]', CWD), exits2);
  assert.throws(() => eslint.parseEslintJson(JSON.stringify([{ filePath: abs('a.js'), messages: [{ ruleId: null, message: 'mystery' }] }]), CWD), exits2);
  assert.throws(() => eslint.parseEslintJson('not json', CWD), exits2);
});

test('rulesOfPrintConfig returns the rules map and rejects anything else', () => {
  assert.deepEqual(eslint.rulesOfPrintConfig({ rules: { a: 2 } }), { a: 2 });
  assert.throws(() => eslint.rulesOfPrintConfig({}), exits2);
  assert.throws(() => eslint.rulesOfPrintConfig(null), exits2);
});

test('eslint analyze exits 2 for a missing config option, a missing file, a missing binary and a stray .eslintignore', async (t) => {
  const dir = tempDir(t);
  const base = { cwd: dir, configFile: 'trust-kit.config.json', files: [], extensions: ['.js'] };
  await assert.rejects(() => eslint.analyze({ cwd: dir, files: [], config: base }), (error) => exits2(error) && /eslintConfig/.test(error.message));
  await assert.rejects(() => eslint.analyze({ cwd: dir, files: [], config: { ...base, eslintConfig: 'missing.mjs' } }), exits2);
  writeFileSync(path.join(dir, 'eslint.config.mjs'), 'export default [];\n');
  await assert.rejects(() => eslint.analyze({ cwd: dir, files: [], config: { ...base, eslintConfig: 'eslint.config.mjs' } }), exits2);
  writeFileSync(path.join(dir, '.eslintignore'), 'dist\n');
  await assert.rejects(() => eslint.analyze({ cwd: dir, files: [], config: { ...base, eslintConfig: 'eslint.config.mjs' } }), (error) => exits2(error) && /eslintignore/.test(error.message));
});

test('buildFixOnlyConfigSource imports the repo config and turns every rule outside the allowlist off', () => {
  const source = eslint.buildFixOnlyConfigSource(path.join(CWD, 'eslint.config.mjs'), ['a', 'b', 'c'], ['b']);
  assert.match(source, /^import base from "file:/);
  assert.match(source, /"a":"off"/);
  assert.match(source, /"c":"off"/);
  assert.ok(!source.includes('"b":"off"'));
});

test('eslint fix needs a rule allowlist', async () => {
  await assert.rejects(() => eslint.fix({ cwd: CWD, config: {}, target: 'a.js', rules: [] }), exits2);
});

test('canonicalRuleId normalizes the oxlint spellings', () => {
  assert.equal(oxlint.canonicalRuleId('eslint(no-debugger)'), 'eslint/no-debugger');
  assert.equal(oxlint.canonicalRuleId('no-debugger'), 'eslint/no-debugger');
  assert.equal(oxlint.canonicalRuleId('@typescript-eslint/no-explicit-any'), 'typescript/no-explicit-any');
  assert.equal(oxlint.canonicalRuleId('typescript-eslint(no-explicit-any)'), 'typescript/no-explicit-any');
  assert.equal(oxlint.canonicalRuleId('eslint-plugin-react/jsx-key'), 'react/jsx-key');
  assert.equal(oxlint.canonicalRuleId('jsx-a11y/alt-text'), 'jsx_a11y/alt-text');
});

test('parseOxlintJson reads recorded diagnostics: rule codes, unused directives, parse errors', () => {
  const recorded = JSON.stringify({
    diagnostics: [
      { filename: 'src/a.ts', code: 'eslint(no-debugger)', message: '`debugger` statement is not allowed', help: 'Remove it', labels: [{ span: { line: 4, column: 2 } }] },
      { filename: abs('src/b.ts'), message: 'Unused eslint-disable directive (no problems were reported).', labels: [{ span: { line: 7, column: 1 } }] },
      { filename: 'src/c.ts', message: 'Unexpected token', labels: [] },
    ],
  });
  const diagnostics = oxlint.parseOxlintJson(recorded, CWD);
  assert.deepEqual(diagnostics.map((d) => [d.file, d.rule, d.line]), [
    ['src/a.ts', 'eslint/no-debugger', 4],
    ['src/b.ts', 'unused-disable-directive', 7],
    ['src/c.ts', 'parse-error', undefined],
  ]);
  assert.equal(diagnostics[0].help, 'Remove it');
});

test('parseOxlintJson exits 2 on a wrong shape or a diagnostic without a filename', () => {
  assert.throws(() => oxlint.parseOxlintJson('[]', CWD), exits2);
  assert.throws(() => oxlint.parseOxlintJson(JSON.stringify({ diagnostics: [{ code: 'x' }] }), CWD), exits2);
});

test('rulesOfPrintedConfig reports top-level rules and rules that only an override turns on', () => {
  const printed = {
    rules: { 'no-debugger': 'error', 'no-console': 'off', 'eslint/eqeqeq': ['warn', 'always'] },
    overrides: [{ files: ['**/*.test.ts'], rules: { 'typescript/no-explicit-any': 'error', 'no-alert': 'off' } }],
  };
  const { top, overrides } = oxlint.rulesOfPrintedConfig(printed);
  assert.deepEqual(top.sort(), ['eslint/eqeqeq', 'eslint/no-debugger']);
  assert.deepEqual(overrides.map((o) => o.rule), ['typescript/no-explicit-any']);
  assert.throws(() => oxlint.rulesOfPrintedConfig(null), exits2);
});

test('buildFixOnlyConfig keeps only the allowed rules and refuses one the repo config does not enable', () => {
  const base = { plugins: ['typescript'], categories: { correctness: 'warn' }, rules: { 'no-debugger': 'error', 'no-console': 'error' } };
  const built = oxlint.buildFixOnlyConfig(base, ['eslint/no-debugger']);
  assert.deepEqual(built.rules, { 'no-debugger': 'error' });
  assert.deepEqual(built.categories, { correctness: 'off' });
  assert.deepEqual(built.plugins, ['typescript']);
  assert.throws(() => oxlint.buildFixOnlyConfig(base, ['eslint/eqeqeq']), exits2);
});

test('oxlint analyze exits 2 without a config option, without a binary and with a boolean typeAware', async (t) => {
  const dir = tempDir(t);
  const base = { cwd: dir, configFile: 'trust-kit.config.json', scopes: [], files: [], extensions: ['.ts'] };
  await assert.rejects(() => oxlint.analyze({ cwd: dir, files: [], config: base }), (error) => exits2(error) && /oxlintConfig/.test(error.message));
  writeFileSync(path.join(dir, '.oxlintrc.json'), '{}\n');
  await assert.rejects(() => oxlint.analyze({ cwd: dir, files: [], config: { ...base, oxlintConfig: '.oxlintrc.json' } }), exits2);
  mkdirSync(path.join(dir, 'node_modules'));
  await assert.rejects(() => oxlint.analyze({ cwd: dir, files: [], config: { ...base, oxlintConfig: '.oxlintrc.json', typeAware: true } }), exits2);
});

test('shared helpers: severity, off-rule map, JSONC comments', () => {
  assert.equal(severityOf('off'), 0);
  assert.equal(severityOf(['error', {}]), 2);
  assert.equal(severityOf(1), 1);
  assert.deepEqual(offRulesMap(['a', 'b'], ['a']), { b: 'off' });
  assert.equal(JSON.parse(stripJsonComments('{ // c\n "a": "// not a comment", /* x */ "b": 1 }')).b, 1);
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-jsonc-'));
  try {
    writeFileSync(path.join(dir, 'c.json'), '{ "a": 1, // trailing\n}\n');
    assert.deepEqual(readJsonc(path.join(dir, 'c.json')), { a: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the js directive pattern counts ESLint inline config comments and other linters ignore comments', async () => {
  const { DIRECTIVE_PATTERNS, findDirectives } = await import('../lib/disable-directive.mjs');
  for (const text of ['/* eslint no-console: "off" */', '/* eslint rule: 0 */', '// biome-ignore lint: x', '// deno-lint-ignore no-explicit-any', '// @ts-nocheck', 'x(); // NOSONAR']) {
    assert.equal(findDirectives(text, DIRECTIVE_PATTERNS.js).length, 1, text);
  }
  for (const text of ['/* eslint-env node */', 'const eslint = 1;', '// no suppression here']) assert.equal(findDirectives(text, DIRECTIVE_PATTERNS.js).length, 0, text);
  assert.equal(findDirectives('x = 1  # nosec', DIRECTIVE_PATTERNS.python).length, 1);
  assert.equal(findDirectives('//lint:ignore SA1019 why', DIRECTIVE_PATTERNS.go).length, 1);
  assert.equal(findDirectives('# checkov:skip=CKV_AWS_1', DIRECTIVE_PATTERNS.terraform).length, 1);
});
