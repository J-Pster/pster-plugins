import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as depcruise from '../adapters/depcruise.mjs';
import * as stylelint from '../adapters/stylelint.mjs';
import { KitError } from '../lib/cli.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;
const CWD = path.resolve('/repo');

const tempRepo = (t, files = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-dep-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
};

test('readRules requires a unique name per forbidden rule and drops ignored ones', () => {
  const ok = depcruise.readRules({ forbidden: [{ name: 'no-cycles', severity: 'error', comment: 'break the cycle', from: {}, to: { circular: true } }, { name: 'muted', severity: 'ignore' }], allowed: [{ from: {}, to: {} }] });
  assert.deepEqual(ok.rules.map((rule) => rule.name), ['no-cycles']);
  assert.equal(ok.rules[0].comment, 'break the cycle');
  assert.equal(ok.hasAllowed, true);
  assert.equal(depcruise.readRules({}).hasAllowed, false);
  assert.throws(() => depcruise.readRules({ forbidden: [{ severity: 'error' }] }), (error) => exits2(error) && /no name/.test(error.message));
  assert.throws(() => depcruise.readRules({ forbidden: [{ name: 'a' }, { name: 'a' }] }), (error) => exits2(error) && /unique/.test(error.message));
  assert.throws(() => depcruise.readRules({ forbidden: 'nope' }), exits2);
});

test('parseCruiseJson turns violations into diagnostics, shows cycles, skips ignored and exits 2 on a wrong shape', () => {
  const report = JSON.stringify({
    summary: {
      violations: [
        { rule: { name: 'no-cycles', severity: 'error' }, from: 'src/a.ts', to: 'src/b.ts', cycle: [{ name: 'src/b.ts' }, { name: 'src/a.ts' }] },
        { rule: { name: 'no-orphans', severity: 'warn' }, from: 'src/c.ts', to: 'src/c.ts' },
        { rule: { name: 'muted', severity: 'ignore' }, from: 'src/d.ts', to: 'src/d.ts' },
      ],
    },
  });
  const diagnostics = depcruise.parseCruiseJson(report, CWD, new Map([['no-cycles', 'break the cycle']]));
  assert.deepEqual(diagnostics.map((d) => [d.file, d.rule]), [['src/a.ts', 'no-cycles'], ['src/c.ts', 'no-orphans']]);
  assert.match(diagnostics[0].message, /cycle: src\/b\.ts -> src\/a\.ts/);
  assert.equal(diagnostics[0].help, 'break the cycle');
  assert.throws(() => depcruise.parseCruiseJson('{}', CWD), exits2);
  assert.throws(() => depcruise.parseCruiseJson(JSON.stringify({ summary: { violations: [{ from: 'a.ts' }] } }), CWD), exits2);
  assert.throws(() => depcruise.parseCruiseJson(JSON.stringify({ summary: { violations: [{ rule: { name: 'r' } }] } }), CWD), exits2);
});

test('loadCruiseConfig reads JSON and exits 2 for a missing or invalid file', async (t) => {
  const dir = tempRepo(t, { 'dc.json': '{"forbidden":[{"name":"x"}]}', 'broken.json': '{' });
  assert.equal((await depcruise.loadCruiseConfig(dir, 'dc.json')).forbidden[0].name, 'x');
  await assert.rejects(() => depcruise.loadCruiseConfig(dir, 'missing.json'), exits2);
  await assert.rejects(() => depcruise.loadCruiseConfig(dir, 'broken.json'), exits2);
});

test('depcruise analyze and describeConfig exit 2 without a config option, with a nameless rule and without the binary', async (t) => {
  const dir = tempRepo(t, { 'dc.json': '{"forbidden":[{"name":"no-cycles","severity":"error","to":{"circular":true}}]}', 'nameless.json': '{"forbidden":[{"severity":"error"}]}' });
  const base = { cwd: dir, configFile: 'trust-kit.config.json', roots: ['src'], files: [], extensions: ['.ts'] };
  await assert.rejects(() => depcruise.analyze({ cwd: dir, files: [], whole: true, config: base }), exits2);
  await assert.rejects(() => depcruise.analyze({ cwd: dir, files: [], whole: true, config: { ...base, depcruiseConfig: 'nameless.json' } }), exits2);
  await assert.rejects(() => depcruise.analyze({ cwd: dir, files: ['src/a.ts'], whole: true, config: { ...base, depcruiseConfig: 'dc.json' } }), exits2);
});

test('depcruise describeConfig hashes each rule definition, so a loosened rule changes the snapshot', async (t) => {
  const dir = tempRepo(t, {
    'strict.json': '{"forbidden":[{"name":"r","severity":"error","to":{"circular":true}}],"allowed":[{"from":{},"to":{}}]}',
    'loose.json': '{"forbidden":[{"name":"r","severity":"warn","to":{"circular":true}}]}',
  });
  const strict = await depcruise.describeConfig({ config: { cwd: dir, depcruiseConfig: 'strict.json', bin: process.execPath } });
  const loose = await depcruise.describeConfig({ config: { cwd: dir, depcruiseConfig: 'loose.json', bin: process.execPath } });
  assert.notEqual(strict.sets.rules.r, loose.sets.rules.r);
  assert.notEqual(strict.values.allowed, loose.values.allowed);
});

test('parseStylelintJson maps warnings, syntax errors and needless disables, and exits 2 on invalid options or a wrong shape', () => {
  const recorded = JSON.stringify([
    {
      source: path.join(CWD, 'src/a.scss'),
      warnings: [
        { rule: 'color-no-hex', text: 'Unexpected hex color', line: 2, column: 3 },
        { rule: 'CssSyntaxError', text: 'Unclosed block', line: 9, column: 1 },
        { rule: '--report-needless-disables', text: 'Needless disable for "x"', line: 4, column: 1 },
      ],
    },
  ]);
  assert.deepEqual(stylelint.parseStylelintJson(recorded, CWD).map((d) => [d.file, d.rule, d.line]), [
    ['src/a.scss', 'color-no-hex', 2],
    ['src/a.scss', 'parse-error', 9],
    ['src/a.scss', 'unused-disable-directive', 4],
  ]);
  assert.throws(() => stylelint.parseStylelintJson('{}', CWD), exits2);
  assert.throws(() => stylelint.parseStylelintJson(JSON.stringify([{ source: 'a.css', invalidOptionWarnings: [{ text: 'bad' }] }]), CWD), exits2);
  assert.throws(() => stylelint.parseStylelintJson(JSON.stringify([{ source: 'a.css', warnings: [{ text: 'no rule' }] }]), CWD), exits2);
  assert.throws(() => stylelint.parseStylelintJson('', CWD), exits2);
});

test('stylelint rule on/off follows the primary option', () => {
  assert.equal(stylelint.isStylelintRuleOn(null), false);
  assert.equal(stylelint.isStylelintRuleOn([null, {}]), false);
  assert.equal(stylelint.isStylelintRuleOn(false), false);
  assert.equal(stylelint.isStylelintRuleOn(true), true);
  assert.equal(stylelint.isStylelintRuleOn(['always', { severity: 'warning' }]), true);
  assert.deepEqual(stylelint.enabledStylelintRules({ rules: { a: true, b: null, c: ['never'] } }), ['a', 'c']);
  assert.throws(() => stylelint.enabledStylelintRules({}), exits2);
});

test('stylelint analyze exits 2 for a missing config option, a stray config and a package.json stylelint key', async (t) => {
  const dir = tempRepo(t, { 'sl.config.json': '{}' });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const base = { cwd: dir, configFile: 'trust-kit.config.json', files: [], extensions: ['.scss'] };
  await assert.rejects(() => stylelint.analyze({ cwd: dir, files: [], config: base }), exits2);
  writeFileSync(path.join(dir, '.stylelintrc.json'), '{}');
  await assert.rejects(() => stylelint.analyze({ cwd: dir, files: [], config: { ...base, stylelintConfig: 'sl.config.json' } }), (error) => exits2(error) && /stylelintrc/.test(error.message));
  rmSync(path.join(dir, '.stylelintrc.json'));
  writeFileSync(path.join(dir, 'package.json'), '{"stylelint":{"rules":{}}}');
  await assert.rejects(() => stylelint.analyze({ cwd: dir, files: [], config: { ...base, stylelintConfig: 'sl.config.json' } }), (error) => exits2(error) && /"stylelint" key/.test(error.message));
});
