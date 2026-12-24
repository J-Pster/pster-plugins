import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, describeConfig, isSkippedPath, normalizeRules, stripComments } from '../adapters/pattern.mjs';
import { KitError } from '../lib/cli.mjs';
import { makeRepo } from './helpers.mjs';

const EM = String.fromCharCode(0x2014);
const C_LIKE = { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'] };
const HASH = { line: ['#'], block: [], quotes: ['"', "'"] };
const HTML = { line: [], block: [['<!--', '-->']], quotes: [] };

/** The repo catalog the rules doc needs: one entry per pattern rule id. */
const documented = (repo, ...ids) => {
  const rules = ids.map((id) => ({ id, summary: `Fixture rule ${id}.`, reason: 'Test fixture.', level: 'L2' }));
  repo.write('trust-rules.catalog.json', `${JSON.stringify({ version: 1, rules }, null, 2)}
`);
};

const patternRepo = (t, { files = {}, config = {} } = {}) => {
  const repo = makeRepo({
    files,
    config: {
      adapter: 'pattern',
      roots: ['src'],
      extensions: [],
      rules: [{ id: 'text/no-todo', pattern: 'FORBIDDEN', include: ['**/*.ts'], stripComments: 'auto', message: 'm', help: 'h' }],
      ...config,
    },
  });
  t.after(repo.cleanup);
  return repo;
};

test('stripComments blanks comments, keeps newlines and positions, and respects quotes', () => {
  const source = 'a // gone\nb /* gone\nstill */ c\nconst s = "// kept"; // gone';
  const stripped = stripComments(source, C_LIKE);
  assert.equal(stripped.length, source.length);
  assert.equal(stripped.split('\n').length, 4);
  assert.equal(stripped.split('\n')[0], 'a'.padEnd('a // gone'.length));
  assert.match(stripped, /\n {9}c\n/);
  assert.ok(stripped.includes('"// kept"'));
  assert.ok(!stripped.includes('gone'));
  assert.equal(stripComments('x = 1 # note', HASH), 'x = 1       ');
  assert.equal(stripComments('<!-- hide -->show', HTML), ' '.repeat(13) + 'show');
  assert.equal(stripComments('const t = `a // b`;', C_LIKE), 'const t = `a // b`;');
});

test('a quote never spans lines, so one stray apostrophe cannot hide the rest of the file', () => {
  const stripped = stripComments("it's\n// gone\nkept", C_LIKE);
  assert.ok(!stripped.includes('gone'));
  assert.ok(stripped.includes('kept'));
});

test('normalizeRules exits 2 on a duplicate id, a bad regex, no rules, an unknown key and a bad maxTotal', () => {
  const failing = (config) => assert.throws(() => normalizeRules(config), (error) => error instanceof KitError && error.code === 2);
  failing({ rules: [{ id: 'a', pattern: 'x' }, { id: 'a', pattern: 'y' }] });
  failing({ rules: [{ id: 'a', pattern: '(' }] });
  failing({});
  failing({ rules: [] });
  failing({ rules: [{ id: 'a', pattern: 'x', surprise: true }] });
  failing({ rules: [{ id: 'a', pattern: 'x', maxTotal: -1 }] });
  failing({ rules: [{ id: 'a', pattern: 'x', stripComments: 'maybe' }] });
  failing({ forbiddenChars: [{ id: 'a', chars: '' }] });
});

test('isSkippedPath ignores vendored, generated, lock and gate files', () => {
  for (const file of ['node_modules/x/a.js', 'a/dist/b.js', 'package-lock.json', 'app.min.js', 'a.js.map', 'trust-baseline.pattern.json', 'x/config-snapshot.pattern.json', 'infra/.terraform.lock.hcl']) {
    assert.equal(isSkippedPath(file), true, file);
  }
  assert.equal(isSkippedPath('src/app.ts'), false);
});

test('analyze counts one diagnostic per match with line and column, and a forbiddenChars preset catches the em dash', async (t) => {
  const repo = patternRepo(t, {
    files: { 'src/a.ts': 'ok\nlet FORBIDDEN = FORBIDDEN;\n', 'src/b.md': `fine\nbad ${EM} here\n` },
    config: { forbiddenChars: [{ id: 'text/no-em-dash', chars: EM, include: ['**/*.md'] }] },
  });
  const config = { cwd: repo.dir, ...repo.readJson('trust-kit.config.json') };
  const result = await analyze({ cwd: repo.dir, files: ['src/a.ts', 'src/b.md'], whole: true, config });
  assert.deepEqual(result.enabledRules.sort(), ['text/no-em-dash', 'text/no-todo']);
  const todo = result.diagnostics.filter((d) => d.rule === 'text/no-todo');
  assert.deepEqual(todo.map((d) => [d.line, d.column]), [[2, 5], [2, 17]]);
  const dash = result.diagnostics.find((d) => d.rule === 'text/no-em-dash');
  assert.deepEqual([dash.file, dash.line, dash.column], ['src/b.md', 2, 5]);
});

test('stripComments auto ignores a documentation mention; none scans prose as written', async (t) => {
  const repo = patternRepo(t, {
    files: { 'src/a.ts': '// FORBIDDEN in a comment\n/* FORBIDDEN */\nconst ok = 1;\n', 'src/b.ts': 'const x = "FORBIDDEN";\n' },
  });
  const base = { cwd: repo.dir, ...repo.readJson('trust-kit.config.json') };
  const auto = await analyze({ cwd: repo.dir, files: ['src/a.ts', 'src/b.ts'], whole: true, config: base });
  assert.deepEqual(auto.diagnostics.map((d) => d.file), ['src/b.ts']);
  const none = await analyze({ cwd: repo.dir, files: ['src/a.ts'], whole: true, config: { ...base, rules: [{ ...base.rules[0], stripComments: 'none' }] } });
  assert.equal(none.diagnostics.length, 2);
});

test('binary, generated and lock files are never scanned', async (t) => {
  const repo = patternRepo(t, { config: { rules: [{ id: 'r', pattern: 'FORBIDDEN', include: ['**/*'] }] } });
  repo.write('src/bin.dat', 'FORBIDDEN\0\0');
  repo.write('src/gen.ts', '// @generated\nFORBIDDEN\n');
  repo.write('src/package-lock.json', 'FORBIDDEN\n');
  repo.write('src/real.ts', 'FORBIDDEN\n');
  const config = { cwd: repo.dir, ...repo.readJson('trust-kit.config.json') };
  const result = await analyze({ cwd: repo.dir, files: ['src/bin.dat', 'src/gen.ts', 'src/package-lock.json', 'src/real.ts'], whole: true, config });
  assert.deepEqual(result.diagnostics.map((d) => d.file), ['src/real.ts']);
});

test('an unreadable file exits 2 and never reads as clean', async (t) => {
  const repo = patternRepo(t);
  const config = { cwd: repo.dir, ...repo.readJson('trust-kit.config.json') };
  await assert.rejects(() => analyze({ cwd: repo.dir, files: ['src/missing.ts'], whole: true, config }), (error) => error instanceof KitError && error.code === 2 && /cannot read/.test(error.message));
});

test('end to end: update freezes legacy hits, a new violation in a new file fails, a fix needs the baseline shrunk', (t) => {
  const repo = patternRepo(t, { files: { 'src/old.ts': 'FORBIDDEN\nFORBIDDEN\n', 'src/clean.ts': 'fine\n' } });
  documented(repo, 'text/no-todo');
  const update = repo.ratchet('update');
  assert.equal(update.status, 0, update.out);
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, { 'src/old.ts': { 'text/no-todo': 2 } });
  repo.commit('frozen');
  assert.equal(repo.ratchet('check').status, 0);
  repo.write('src/new.ts', 'FORBIDDEN\n');
  const regression = repo.ratchet('check');
  assert.equal(regression.status, 1);
  assert.match(regression.out, /src\/new\.ts/);
  repo.remove('src/new.ts');
  repo.write('src/old.ts', 'FORBIDDEN\n');
  assert.equal(repo.ratchet('check').status, 1);
  assert.equal(repo.ratchet('pre-push').status, 0);
});

test('maxTotal is a second ceiling: above it exits 1, and raising it is LOOSENED in the config snapshot', (t) => {
  const repo = patternRepo(t, { files: { 'src/old.ts': 'FORBIDDEN\nFORBIDDEN\n' } });
  documented(repo, 'text/no-todo');
  repo.setConfig({ rules: [{ id: 'text/no-todo', pattern: 'FORBIDDEN', include: ['**/*.ts'], maxTotal: 2 }] });
  assert.equal(repo.ratchet('update').status, 0);
  repo.commit('frozen');
  assert.equal(repo.ratchet('check').status, 0);
  repo.write('src/more.ts', 'FORBIDDEN\n');
  const over = repo.ratchet('check');
  assert.equal(over.status, 1, over.out);
  assert.match(over.out, /maxTotal/);
  repo.remove('src/more.ts');
  repo.setConfig({ rules: [{ id: 'text/no-todo', pattern: 'FORBIDDEN', include: ['**/*.ts'], maxTotal: 9 }] });
  const raised = repo.snapshot('check');
  assert.equal(raised.status, 1, raised.out);
  assert.match(raised.out, /maxTotal\.text\/no-todo/);
});

test('narrowing a rule or dropping one is LOOSENED in the config snapshot (P22)', (t) => {
  const repo = patternRepo(t, { files: { 'src/a.ts': 'fine\n' } });
  documented(repo, 'r/one', 'r/two');
  repo.setConfig({ rules: [{ id: 'r/one', pattern: 'ONE', include: ['**/*.ts'] }, { id: 'r/two', pattern: 'TWO', include: ['**/*.ts'] }] });
  assert.equal(repo.ratchet('update').status, 0);
  repo.commit('frozen');
  repo.setConfig({ rules: [{ id: 'r/one', pattern: 'ONE', include: ['**/*.tsx'] }, { id: 'r/two', pattern: 'TWO', include: ['**/*.ts'] }] });
  const narrowed = repo.snapshot('check');
  assert.equal(narrowed.status, 1, narrowed.out);
  assert.match(narrowed.out, /r\/one/);
  repo.setConfig({ rules: [{ id: 'r/two', pattern: 'TWO', include: ['**/*.ts'] }] });
  const dropped = repo.snapshot('check');
  assert.equal(dropped.status, 1, dropped.out);
});

test('describeConfig hashes each rule definition and reports maxTotal counts', async () => {
  const described = await describeConfig({ config: { rules: [{ id: 'a', pattern: 'x', maxTotal: 3 }, { id: 'b', pattern: 'y' }] } });
  assert.deepEqual(Object.keys(described.sets.rules), ['a', 'b']);
  assert.match(described.sets.rules.a, /^[0-9a-f]{64}$/);
  assert.deepEqual(described.counts, { 'maxTotal.a': 3 });
});

test('stripComments keeps regex literals in JS and TS, so a "//" inside one does not hide the rest of the line', () => {
  const JS = { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'], regex: true };
  const source = [
    'const r = /\\//; console.log(2);',
    'const t = x.split(/\\/\\//); console.log(4);',
    'const c = /[/]`/; console.log(5);',
    'const d = a / b; // console.log(9)',
  ].join('\n');
  const stripped = stripComments(source, JS);
  assert.equal(stripped.length, source.length);
  for (const kept of ['console.log(2)', 'console.log(4)', 'console.log(5)']) assert.ok(stripped.includes(kept), kept);
  assert.ok(!stripped.includes('console.log(9)'), 'a real comment after a division is still blanked');
});
