import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as sarif from '../adapters/sarif.mjs';
import { KitError } from '../lib/cli.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;
const CWD = path.resolve('/repo');

const tempRepo = (t, files = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-sarif-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
};

const sarifReport = (results, extra = {}) => ({ runs: [{ ...extra, results }] });
const result = (ruleId, uri, line = 1) => ({ ruleId, message: { text: `${ruleId} finding` }, locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: line, startColumn: 2 } } }] });

test('parseSarif maps results to repo-relative diagnostics', () => {
  const diagnostics = sarif.parseSarif(sarifReport([result('TF001', 'main.tf', 4), result('TF002', 'mod/x.tf')]), CWD, CWD);
  assert.deepEqual(diagnostics.map((d) => [d.file, d.rule, d.line, d.column]), [['main.tf', 'TF001', 4, 2], ['mod/x.tf', 'TF002', 1, 2]]);
});

test('parseSarif exits 2 on a missing runs array, a failed execution, a missing rule id, a missing file and a path outside the repo', () => {
  assert.throws(() => sarif.parseSarif({}, CWD, CWD), exits2);
  assert.throws(() => sarif.parseSarif(sarifReport([], { invocations: [{ executionSuccessful: false }] }), CWD, CWD), exits2);
  assert.throws(() => sarif.parseSarif(sarifReport([{ message: { text: 'x' }, locations: [{ physicalLocation: { artifactLocation: { uri: 'a.tf' } } }] }]), CWD, CWD), exits2);
  assert.throws(() => sarif.parseSarif(sarifReport([{ ruleId: 'R', message: { text: 'x' }, locations: [] }]), CWD, CWD), exits2);
  assert.throws(() => sarif.parseSarif(sarifReport([result('R', '../../elsewhere/a.tf')]), CWD, CWD), exits2);
});

test('parseRuffJson: code is the rule, a code-less finding is parse-error, a missing file exits 2', () => {
  const data = [
    { code: 'E501', filename: path.join(CWD, 'a.py'), message: 'line too long', location: { row: 3, column: 9 } },
    { code: null, filename: path.join(CWD, 'b.py'), message: 'SyntaxError', location: { row: 1, column: 1 } },
  ];
  assert.deepEqual(sarif.parseRuffJson(data, CWD, CWD).map((d) => [d.file, d.rule, d.line]), [['a.py', 'E501', 3], ['b.py', 'parse-error', 1]]);
  assert.throws(() => sarif.parseRuffJson({}, CWD, CWD), exits2);
  assert.throws(() => sarif.parseRuffJson([{ code: 'E1' }], CWD, CWD), exits2);
});

test('parseGolangciJson: FromLinter is the rule, a missing linter or file exits 2, no issues is empty', () => {
  const data = { Issues: [{ FromLinter: 'errcheck', Text: 'unchecked', Pos: { Filename: 'pkg/a.go', Line: 8, Column: 3 } }] };
  assert.deepEqual(sarif.parseGolangciJson(data, CWD, CWD).map((d) => [d.file, d.rule, d.line]), [['pkg/a.go', 'errcheck', 8]]);
  assert.deepEqual(sarif.parseGolangciJson({ Issues: null }, CWD, CWD), []);
  assert.throws(() => sarif.parseGolangciJson({ Issues: [{ Text: 'x', Pos: { Filename: 'a.go' } }] }, CWD, CWD), exits2);
  assert.throws(() => sarif.parseGolangciJson({ Issues: [{ FromLinter: 'x', Pos: {} }] }, CWD, CWD), exits2);
  assert.throws(() => sarif.parseGolangciJson([], CWD, CWD), exits2);
});

test('parseReport dispatches by format, handles eslint-json and exits 2 on an unknown format or invalid JSON', () => {
  const eslintOut = JSON.stringify([{ filePath: path.join(CWD, 'a.js'), messages: [{ ruleId: 'no-debugger', message: 'm', line: 1, column: 1 }] }]);
  assert.equal(sarif.parseReport('eslint-json', eslintOut, { cwd: CWD, runDir: CWD })[0].rule, 'no-debugger');
  assert.throws(() => sarif.parseReport('xml', '{}', { cwd: CWD, runDir: CWD }), exits2);
  assert.throws(() => sarif.parseReport('sarif', '<html>', { cwd: CWD, runDir: CWD }), exits2);
});

test('loadManifest rejects a missing file, bad JSON, an empty list, a non-string entry and a duplicate', (t) => {
  const dir = tempRepo(t, { 'ok.json': '["A","B"]', 'bad.json': '{', 'empty.json': '[]', 'num.json': '[1]', 'dup.json': '["A","A"]' });
  assert.deepEqual(sarif.loadManifest(dir, 'ok.json'), ['A', 'B']);
  for (const file of [undefined, 'missing.json', 'bad.json', 'empty.json', 'num.json', 'dup.json']) assert.throws(() => sarif.loadManifest(dir, file), exits2, String(file));
});

const toolScript = (report) => `process.stdout.write(${JSON.stringify(JSON.stringify(report))});`;

const sarifConfig = (dir, overrides = {}) => ({ cwd: dir, configFile: 'trust-kit.config.json', command: [process.execPath, 'tool.mjs'], format: 'sarif', rulesManifest: 'rules.json', ...overrides });

test('analyze runs the tool without a shell, keeps findings of the run files and builds enabledRules from the manifest', async (t) => {
  const dir = tempRepo(t, {
    'rules.json': '["TF001","TF002"]',
    'a.tf': 'resource {}\n',
    'b.tf': 'resource {}\n',
    'tool.mjs': toolScript(sarifReport([result('TF001', 'a.tf', 2), result('TF002', 'other.tf')])),
  });
  const out = await sarif.analyze({ cwd: dir, files: ['a.tf', 'b.tf'], config: sarifConfig(dir) });
  assert.deepEqual(out.enabledRules.sort(), ['TF001', 'TF002', 'disable-directive', 'parse-error']);
  assert.deepEqual(out.diagnostics.map((d) => [d.file, d.rule, d.line]), [['a.tf', 'TF001', 2]]);
});

test('analyze exits 2 for a rule that is not in the manifest, a tool crash, and a non-JSON report', async (t) => {
  const dir = tempRepo(t, {
    'rules.json': '["TF001"]',
    'a.tf': 'x\n',
    'tool.mjs': toolScript(sarifReport([result('NEW9', 'a.tf')])),
    'crash.mjs': 'process.stderr.write("boom"); process.exit(3);',
    'junk.mjs': 'process.stdout.write("not json");',
  });
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.tf'], config: sarifConfig(dir) }), (error) => exits2(error) && /not in rules\.json/.test(error.message));
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.tf'], config: sarifConfig(dir, { command: [process.execPath, 'crash.mjs'] }) }), (error) => exits2(error) && /exited with code 3/.test(error.message));
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.tf'], config: sarifConfig(dir, { command: [process.execPath, 'junk.mjs'] }) }), exits2);
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.tf'], config: sarifConfig(dir, { command: ['trust-kit-no-such-tool-xyz'] }) }), exits2);
});

test('analyze counts suppressionPatterns as disable-directive and rejects a bad pattern or format', async (t) => {
  const dir = tempRepo(t, {
    'rules.json': '["E1"]',
    'a.py': 'x = 1  # noqa\ny = 2\n',
    'tool.mjs': toolScript(sarifReport([])),
  });
  const config = sarifConfig(dir, { suppressionPatterns: ['#\\s*noqa\\b'] });
  const out = await sarif.analyze({ cwd: dir, files: ['a.py'], config });
  assert.deepEqual(out.diagnostics.map((d) => [d.file, d.rule, d.line]), [['a.py', 'disable-directive', 1]]);
  const described = await sarif.describeConfig({ cwd: dir, config, files: ['a.py'] });
  assert.equal(described.counts['disable-directive'], 1);
  assert.deepEqual(Object.keys(described.sets.rules), ['E1']);
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.py'], config: sarifConfig(dir, { suppressionPatterns: ['('] }) }), exits2);
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.py'], config: sarifConfig(dir, { format: 'yaml' }) }), exits2);
  await assert.rejects(() => sarif.analyze({ cwd: dir, files: ['a.py'], config: sarifConfig(dir, { command: [] }) }), exits2);
});
