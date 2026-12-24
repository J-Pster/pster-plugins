import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { isLintedFile, loadConfig, normalizeRoot } from '../lib/config.mjs';
import { lintedFiles } from '../lib/linted-files.mjs';
import { inAnyScope, isCatchAllScope, matchesScope, normalizeScope } from '../lib/scope.mjs';
import { makeRepo } from './helpers.mjs';

test('a scope without * is a path prefix', () => {
  assert.equal(matchesScope('test/a.ts', 'test/'), true);
  assert.equal(matchesScope('src/test/a.ts', 'test/'), false);
  assert.equal(matchesScope('testing/a.ts', 'test/'), false);
  assert.equal(matchesScope('test/deep/er/a.ts', 'test/'), true);
});

test('a scope with * is a glob: ** crosses folders, **/ also matches zero folders, * stays in one', () => {
  assert.equal(matchesScope('a.controller.ts', '**/*.controller.ts'), true);
  assert.equal(matchesScope('src/x/a.controller.ts', '**/*.controller.ts'), true);
  assert.equal(matchesScope('src/x/a.service.ts', '**/*.controller.ts'), false);
  assert.equal(matchesScope('src/a.ts', 'src/*.ts'), true);
  assert.equal(matchesScope('src/x/a.ts', 'src/*.ts'), false);
  assert.equal(matchesScope('src/x/a.ts', 'src/**'), true);
  assert.equal(matchesScope('src/x/y/a.ts', 'src/**/a.ts'), true);
  assert.equal(matchesScope('src/a.ts', 'src/**/a.ts'), true);
});

test('glob characters are regex-escaped: a dot is a dot and parentheses are literal', () => {
  assert.equal(matchesScope('aXts', '*.ts'), false);
  assert.equal(matchesScope('a.ts', '*.ts'), true);
  assert.equal(matchesScope('a(1).ts', 'a(1)*'), true);
  assert.equal(matchesScope('a1.ts', 'a(1)*'), false);
  assert.equal(matchesScope('x+y.ts', 'x+y.*'), true);
});

test('scopes and paths are normalized (backslashes, leading ./)', () => {
  assert.equal(matchesScope('test\\a.ts', 'test/'), true);
  assert.equal(matchesScope('./test/a.ts', '.\\test\\'), true);
  assert.equal(normalizeScope('./test/'), 'test/');
  assert.equal(inAnyScope('test/a.ts', ['src/', 'test/']), true);
  assert.equal(inAnyScope('lib/a.ts', ['src/', 'test/']), false);
  assert.equal(inAnyScope('lib/a.ts', []), false);
});

test('catch-all scopes are detected: empty, root, wildcard-only and anything matching every probe', () => {
  for (const scope of ['', ' ', '.', './', '/', '*', '**', '**/*', './**', '*/**', '**/**', '.\\**', '**/*/', 42, null, undefined]) {
    assert.equal(isCatchAllScope(scope), true, `catch-all: ${JSON.stringify(scope)}`);
  }
  for (const scope of ['src/', 'test/', '**/*.controller.ts', '*.ts', 'src/**', 'packages/web/', '**/migrations/**']) {
    assert.equal(isCatchAllScope(scope), false, `scoped: ${scope}`);
  }
});

test('normalizeRoot: ./src, src/, .\\src and src are the same root; "." stays the whole repo', () => {
  for (const root of ['./src', 'src/', '.\\src', './src/', 'src']) assert.equal(normalizeRoot(root), 'src', root);
  assert.equal(normalizeRoot('.'), '.');
  assert.equal(normalizeRoot('./'), '.');
  assert.equal(normalizeRoot('.\\app\\lib\\'), 'app/lib');
});

const repoWithConfig = (t, config = {}, files = {}) => {
  const repo = makeRepo({
    config: { extensions: ['.ts'], ...config },
    files: { 'src/a.ts': 'a\n', 'src/deep/b.ts': 'b\n', 'src/c.js': 'c\n', 'node_modules/x/y.ts': 'n\n', 'other/d.ts': 'd\n', ...files },
  });
  t.after(repo.cleanup);
  return { repo, config: loadConfig(repo.dir, repo.configName) };
};

test('isLintedFile: root, extension, exclusions, gate artifacts, node_modules and .git', (t) => {
  const { config } = repoWithConfig(t, { excludeContains: ['legacy/'] });
  assert.equal(isLintedFile(config, 'src/a.ts'), true);
  assert.equal(isLintedFile(config, 'src/c.js'), false, 'extension');
  assert.equal(isLintedFile(config, 'other/d.ts'), false, 'outside the roots');
  assert.equal(isLintedFile(config, 'src/legacy/x.ts'), false, 'excludeContains');
  assert.equal(isLintedFile(config, 'src/node_modules/x.ts'), false, 'node_modules');
  assert.equal(isLintedFile(config, 'srcother/a.ts'), false, 'a root is a path segment prefix, not a string prefix');
  const gate = loadConfig(config.cwd, config.configFile);
  assert.equal(isLintedFile({ ...gate, roots: ['.'], extensions: [] }, 'trust-baseline.json'), false, 'the baseline is never linted');
  assert.equal(isLintedFile({ ...gate, roots: ['.'], extensions: [] }, `config-snapshot.${gate.name}.json`), false, 'nor the snapshot');
  assert.equal(isLintedFile({ ...gate, roots: ['.'], extensions: [] }, '.git/config'), false);
});

test('lintedFiles walks directories, skips node_modules, sorts and de-duplicates', (t) => {
  const { config } = repoWithConfig(t, { roots: ['src', 'src/deep', 'src'] });
  assert.deepEqual(lintedFiles(config), ['src/a.ts', 'src/deep/b.ts']);
});

test('lintedFiles: a root may be a single file; "." is the whole repo through git and honors .gitignore', (t) => {
  const single = repoWithConfig(t, { roots: ['src/a.ts'] });
  assert.deepEqual(lintedFiles(single.config), ['src/a.ts']);
  const whole = repoWithConfig(t, { roots: ['.'] }, { '.gitignore': 'ignored/\n', 'ignored/z.ts': 'z\n', 'fresh-untracked.ts': 'u\n' });
  const files = lintedFiles(whole.config);
  assert.ok(files.includes('fresh-untracked.ts'), 'untracked files count');
  assert.ok(files.includes('other/d.ts'));
  assert.ok(!files.includes('ignored/z.ts'), 'ignored files do not');
  assert.ok(!files.some((file) => file.includes('node_modules')));
});

test('lintedFiles: a missing root exits 2 (KitError) and names the root', (t) => {
  const { config } = repoWithConfig(t, { roots: ['src', 'gone'] });
  assert.throws(() => lintedFiles(config), (error) => error instanceof KitError && error.code === 2 && /root "gone" does not exist/.test(error.message));
});

test('empty extensions means every extension under the roots', (t) => {
  const { config } = repoWithConfig(t, { extensions: [] });
  assert.deepEqual(lintedFiles(config), ['src/a.ts', 'src/c.js', 'src/deep/b.ts']);
});
