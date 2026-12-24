import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { buildAdapterConfig, fillTemplate, fillTextTemplate, install, main } from '../../install.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;

const tempRepo = (t, { commit = true } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-install-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'dev@example.test');
  git('config', 'user.name', 'Dev');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'index.js'), 'export const answer = 42;\n');
  if (commit) {
    git('add', '-A');
    git('commit', '-q', '-m', 'init');
  }
  return { dir, git };
};

const listFiles = (dir) => {
  const out = [];
  const walk = (relative) => {
    for (const item of readdirSync(path.join(dir, relative), { withFileTypes: true })) {
      if (item.name === '.git') continue;
      const child = relative === '' ? item.name : `${relative}/${item.name}`;
      if (item.isDirectory()) walk(child);
      else out.push(child);
    }
  };
  walk('');
  return out.sort();
};

const quiet = async (fn) => {
  const log = console.log;
  const error = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
};

const base = { adapters: ['pattern'], hooks: 'none', ci: 'none' };

test('installing the pattern adapter vendors the kit, writes config, baseline and state, and the result verifies', async (t) => {
  const { dir } = tempRepo(t);
  const result = await install({ repo: dir, ...base });
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.needsInput, []);
  for (const file of ['tools/trust-kit/ratchet.mjs', 'tools/trust-kit/VERSION.json', 'trust-kit.pattern.config.json', 'trust-baseline.pattern.json', '.trust-pyramid/config.json', '.trust-pyramid/ledger.md']) {
    assert.ok(existsSync(path.join(dir, file)), file);
  }
  const config = JSON.parse(readFileSync(path.join(dir, 'trust-kit.pattern.config.json'), 'utf8'));
  assert.equal(config.adapter, 'pattern');
  assert.equal(config.baseline, 'trust-baseline.pattern.json');
  assert.ok(!JSON.stringify(config).includes('{{'), 'no unfilled placeholder is left in the config');
  const verify = await import('../verify-vendor.mjs');
  assert.equal(await quiet(() => verify.main(['--dir', path.join(dir, 'tools/trust-kit'), '--repo', dir], dir)), 0);
});

test('installing twice is idempotent: configs are unchanged and nothing fails', async (t) => {
  const { dir } = tempRepo(t);
  await install({ repo: dir, ...base });
  const before = Object.fromEntries(listFiles(dir).map((file) => [file, readFileSync(path.join(dir, file), 'utf8')]));
  const second = await install({ repo: dir, ...base });
  assert.deepEqual(second.failures, []);
  const status = (target) => second.actions.find((action) => action.path === target)?.status;
  assert.equal(status('trust-kit.pattern.config.json'), 'unchanged');
  assert.equal(status('.trust-pyramid/config.json'), 'unchanged');
  const after = Object.fromEntries(listFiles(dir).map((file) => [file, readFileSync(path.join(dir, file), 'utf8')]));
  assert.deepEqual(Object.keys(after), Object.keys(before));
  assert.equal(after['trust-kit.pattern.config.json'], before['trust-kit.pattern.config.json']);
});

test('an existing file with different content is kept, never overwritten', async (t) => {
  const { dir } = tempRepo(t);
  writeFileSync(path.join(dir, 'trust-kit.pattern.config.json'), '{ "adapter": "pattern", "mine": true }\n');
  const result = await install({ repo: dir, ...base });
  assert.equal(result.actions.find((action) => action.path === 'trust-kit.pattern.config.json').status, 'kept');
  assert.match(readFileSync(path.join(dir, 'trust-kit.pattern.config.json'), 'utf8'), /"mine": true/);
});

test('--dry-run writes nothing at all', async (t) => {
  const { dir, git } = tempRepo(t);
  const before = listFiles(dir);
  const result = await install({ repo: dir, dryRun: true, adapters: ['pattern'], hooks: 'githooks', ci: 'github' });
  assert.deepEqual(listFiles(dir), before);
  assert.equal(git('status', '--porcelain').trim(), '');
  assert.throws(() => git('config', '--local', '--get', 'core.hooksPath'), 'core.hooksPath stays unset');
  assert.ok(result.actions.some((action) => action.status === 'would-sync'));
  assert.ok(result.actions.every((action) => action.status !== 'created' && action.status !== 'synced'));
});

test('githooks writes the hooks and points core.hooksPath at them; github CI writes the workflow', async (t) => {
  const { dir, git } = tempRepo(t);
  await install({ repo: dir, adapters: ['pattern'], hooks: 'githooks', ci: 'github' });
  for (const file of ['.githooks/pre-commit', '.githooks/pre-push', '.githooks/commit-msg', 'scripts/lint/run.sh', '.github/workflows/trust-lint.yml']) assert.ok(existsSync(path.join(dir, file)), file);
  assert.equal(git('config', '--local', '--get', 'core.hooksPath').trim(), '.githooks');
});

test('an adapter that needs a config file is reported needs-input, and the CLI exits 2', async (t) => {
  const { dir } = tempRepo(t);
  const result = await install({ repo: dir, adapters: ['eslint'], hooks: 'none', ci: 'none' });
  assert.equal(result.needsInput.length, 1);
  assert.equal(result.needsInput[0].adapter, 'eslint');
  assert.ok(!existsSync(path.join(dir, 'trust-kit.eslint.config.json')));
  const { dir: other } = tempRepo(t);
  assert.equal(await quiet(() => main(['--repo', other, '--adapter', 'eslint', '--hooks', 'none', '--ci', 'none'], other)), 2);
  const { dir: ok } = tempRepo(t);
  assert.equal(await quiet(() => main(['--repo', ok, '--adapter', 'pattern', '--hooks', 'none', '--ci', 'none', '--json'], ok)), 0);
});

test('install exits 2 for an unknown adapter, hook mechanism or CI kind, and for a directory that is not a git repo', async (t) => {
  const { dir } = tempRepo(t);
  await assert.rejects(() => install({ repo: dir, adapters: ['nope'] }), exits2);
  await assert.rejects(() => install({ repo: dir, hooks: 'shout' }), exits2);
  await assert.rejects(() => install({ repo: dir, ci: 'jenkins' }), exits2);
  const plain = mkdtempSync(path.join(tmpdir(), 'trust-kit-plain-'));
  t.after(() => rmSync(plain, { recursive: true, force: true }));
  await assert.rejects(() => install({ repo: plain, ...base }), exits2);
  await assert.rejects(() => main([], dir), exits2);
});

test('buildAdapterConfig reports what is missing instead of guessing', (t) => {
  const { dir } = tempRepo(t);
  const facts = { sourceRoot: 'src', baseRef: 'origin/main', languages: ['javascript'], runner: 'npx' };
  const eslint = buildAdapterConfig('eslint', { repo: dir, facts, tools: [] });
  assert.equal(eslint.ready, false);
  assert.match(eslint.missing, /no eslint config file/);
  writeFileSync(path.join(dir, 'eslint.config.mjs'), 'export default [];\n');
  const ready = buildAdapterConfig('eslint', { repo: dir, facts, tools: [] });
  assert.equal(ready.ready, true);
  assert.equal(ready.object.eslintConfig, 'eslint.config.mjs');
  assert.equal(buildAdapterConfig('sarif', { repo: dir, facts, tools: [] }).ready, false);
});

test('fillTemplate drops keys and items whose placeholder has no value; fillTextTemplate drops the line and its step name', () => {
  assert.deepEqual(fillTemplate({ a: '{{X}}', b: '{{Y}}', _note: 'ignored', list: ['{{X}}', '{{Y}}', 'plain'] }, { X: 'one' }), { a: 'one', list: ['one', 'plain'] });
  const text = ['steps:', '  - name: install', '    run: {{INSTALL_COMMAND}}', '  - name: test', '    run: npm test'].join('\n');
  assert.equal(fillTextTemplate(text, {}), ['steps:', '  - name: test', '    run: npm test'].join('\n'));
  assert.match(fillTextTemplate(text, { INSTALL_COMMAND: 'npm ci' }), /run: npm ci/);
});

test('a rerun after the kit is vendored keeps config.json unchanged even though detected languages now include the kit itself', async (t) => {
  const { dir } = tempRepo(t);
  await install({ repo: dir, ...base });
  const configPath = path.join(dir, '.trust-pyramid/config.json');
  const first = JSON.parse(readFileSync(configPath, 'utf8'));
  writeFileSync(configPath, `${JSON.stringify({ ...first, languages: ['javascript', 'python'] }, null, 2)}\n`);
  const second = await install({ repo: dir, ...base });
  assert.equal(second.actions.find((action) => action.path === '.trust-pyramid/config.json').status, 'unchanged');
  writeFileSync(configPath, `${JSON.stringify({ ...first, kitDir: 'elsewhere' }, null, 2)}\n`);
  const third = await install({ repo: dir, ...base });
  assert.equal(third.actions.find((action) => action.path === '.trust-pyramid/config.json').status, 'kept');
});

test('a repo without an origin remote gets a manual note that the pre-push guard cannot see main', async (t) => {
  const { dir } = tempRepo(t);
  const result = await install({ repo: dir, ...base });
  const note = result.actions.find((action) => action.path === 'baseRef');
  assert.equal(note?.status, 'manual');
  assert.match(note.detail, /CI is then the only check/);
});

test('a sarif install that needs input stops the next-steps list and a CI install of sarif notes the missing tool setup', async (t) => {
  const { dir } = tempRepo(t);
  const incomplete = await install({ repo: dir, adapters: ['sarif'], hooks: 'none', ci: 'github' });
  assert.equal(incomplete.needsInput.length, 1);
  assert.equal(incomplete.nextSteps.length, 1);
  assert.match(incomplete.nextSteps[0], /rerun this installer/);
  writeFileSync(path.join(dir, '.trust-rules.sarif.json'), '["E501"]\n');
  writeFileSync(path.join(dir, 'pyproject.toml'), '[tool.ruff]\n');
  const detect = path.join(dir, 'detect.json');
  writeFileSync(detect, JSON.stringify({ path: '.', linters: ['ruff'], languages: ['python'], recommendedAdapters: ['sarif'] }));
  const ready = await install({ repo: dir, adapters: ['sarif'], hooks: 'none', ci: 'github', detectJson: detect });
  const note = ready.actions.find((action) => action.path === 'CI' && action.status === 'manual');
  assert.match(note?.detail ?? '', /installs the external tool/);
});
