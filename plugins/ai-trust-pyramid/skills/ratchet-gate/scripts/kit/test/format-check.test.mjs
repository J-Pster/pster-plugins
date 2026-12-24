import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadFormatConfig, main, runFormatter } from '../format-check.mjs';
import { KitError } from '../lib/cli.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;

const FORMATTER = [
  "const fs = require('node:fs');",
  'let bad = 0;',
  "for (const file of process.argv.slice(2)) if (fs.readFileSync(file, 'utf8').includes('UGLY')) { console.log('not formatted: ' + file); bad = 1; }",
  'process.exit(bad);',
  '',
].join('\n');

const setup = (t, config = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-format-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'dev@example.test');
  git('config', 'user.name', 'Dev');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(dir, 'formatter.cjs'), FORMATTER);
  writeFileSync(path.join(dir, 'trust-kit-format.config.json'), JSON.stringify({ formatCommand: [process.execPath, 'formatter.cjs', '{files}'], extensions: ['.ts'], fixCommand: 'fmt --write {files}', ...config }));
  writeFileSync(path.join(dir, 'ok.ts'), 'const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return { dir, git, write: (name, text) => writeFileSync(path.join(dir, name), text) };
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

test('pre-commit passes a formatted staged file and fails an unformatted one', async (t) => {
  const { dir, git, write } = setup(t);
  write('new.ts', 'const b = 2;\n');
  git('add', 'new.ts');
  assert.equal(await quiet(() => main(['--mode=pre-commit'], dir)), 0);
  write('new.ts', 'const UGLY = 2;\n');
  git('add', 'new.ts');
  assert.equal(await quiet(() => main(['--mode=pre-commit'], dir)), 1);
});

test('pre-commit refuses a partially staged file, because the formatter would read the disk copy', async (t) => {
  const { dir, git, write } = setup(t);
  write('new.ts', 'const b = 2;\n');
  git('add', 'new.ts');
  write('new.ts', 'const UGLY = 2;\n');
  assert.equal(await quiet(() => main(['--mode=pre-commit'], dir)), 1);
});

test('files outside the configured extensions and the excluded paths are not checked', async (t) => {
  const { dir, git, write } = setup(t, { excludeContains: ['generated'] });
  write('notes.md', 'UGLY\n');
  write('generated.ts', 'UGLY\n');
  git('add', '-A');
  assert.equal(await quiet(() => main(['--mode=pre-commit'], dir)), 0);
});

test('ci mode checks files changed since the base and exits 2 for an unknown base', async (t) => {
  const { dir, git, write } = setup(t);
  const base = git('rev-parse', 'HEAD').trim();
  write('changed.ts', 'const UGLY = 3;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
  assert.equal(await quiet(() => main(['--mode=ci', `--base=${base}`], dir)), 1);
  assert.equal(await quiet(() => main(['--mode=ci', '--base=HEAD'], dir)), 0);
  await assert.rejects(() => main(['--mode=ci', '--base=0000000000000000000000000000000000000000'], dir), exits2);
});

test('loadFormatConfig exits 2 for a missing file, bad JSON, an unknown key, no {files} element and a bad extension', (t) => {
  const { dir, write } = setup(t);
  assert.equal(loadFormatConfig(dir).extensions[0], '.ts');
  write('trust-kit-format.config.json', '{');
  assert.throws(() => loadFormatConfig(dir), exits2);
  write('trust-kit-format.config.json', JSON.stringify({ formatCommand: ['x', '{files}'], extensions: ['.ts'], surprise: 1 }));
  assert.throws(() => loadFormatConfig(dir), exits2);
  write('trust-kit-format.config.json', JSON.stringify({ formatCommand: ['x'], extensions: ['.ts'] }));
  assert.throws(() => loadFormatConfig(dir), exits2);
  write('trust-kit-format.config.json', JSON.stringify({ formatCommand: ['x', '{files}'], extensions: ['ts'] }));
  assert.throws(() => loadFormatConfig(dir), exits2);
  assert.throws(() => loadFormatConfig(dir, 'absent.json'), exits2);
});

test('runFormatter refuses a launcher shim and exits 2 for a missing executable', (t) => {
  const { dir } = setup(t);
  const config = { cwd: dir, formatCommand: ['npx', 'prettier', '--check', '{files}'] };
  assert.throws(() => runFormatter(config, ['ok.ts']), (error) => exits2(error) && /does not spawn without a shell/.test(error.message));
  assert.throws(() => runFormatter({ cwd: dir, formatCommand: ['trust-kit-no-such-formatter-xyz', '{files}'] }, ['ok.ts']), exits2);
});

test('main needs --mode', async (t) => {
  const { dir } = setup(t);
  await assert.rejects(() => main([], dir), exits2);
});
