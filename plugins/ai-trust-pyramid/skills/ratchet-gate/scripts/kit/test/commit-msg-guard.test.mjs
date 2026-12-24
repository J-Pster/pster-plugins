import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkMessage, cleanMessage, loadCommitConfig, main } from '../commit-msg-guard.mjs';
import { KitError } from '../lib/cli.mjs';
import { script } from './helpers.mjs';

const exits2 = (error) => error instanceof KitError && error.code === 2;

const tempDir = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-commit-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a clean message passes', () => {
  assert.deepEqual(checkMessage('fix: handle empty input\n\nThe parser crashed on an empty file.\n'), []);
});

test('an AI co-author trailer is rejected, a human co-author is not', () => {
  const claude = checkMessage('feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.equal(claude.length, 1);
  assert.match(claude[0].problem, /co-author trailer/);
  assert.equal(claude[0].line, 3);
  assert.equal(checkMessage('feat: x\n\nCo-authored-by: Copilot <copilot@github.com>\n').length, 1);
  assert.deepEqual(checkMessage('feat: x\n\nCo-authored-by: Maria Silva <maria@example.com>\n'), []);
});

test('attribution lines and vendor links are rejected', () => {
  assert.equal(checkMessage('feat: x\n\nGenerated with Claude Code\n')[0].problem, 'AI attribution line');
  assert.equal(checkMessage('feat: x\n\nWritten using ChatGPT\n')[0].problem, 'AI attribution line');
  assert.equal(checkMessage('feat: x\n\nhttps://claude.com/claude-code\n')[0].problem, 'link to an AI coding tool');
  assert.deepEqual(checkMessage('docs: explain the claude plugin loader\n'), []);
});

test('comment lines and everything after the scissors line are ignored', () => {
  assert.equal(cleanMessage('subject\n# Co-Authored-By: Claude\n# ------------------------ >8 ------------------------\ndiff'), 'subject');
  assert.deepEqual(checkMessage('fix: y\n# Co-Authored-By: Claude <noreply@anthropic.com>\n'), []);
});

test('extra aiNames from the config extend the built-in list', () => {
  assert.deepEqual(checkMessage('feat: x\n\nCo-Authored-By: Acme Bot <bot@acme.dev>\n'), []);
  assert.equal(checkMessage('feat: x\n\nCo-Authored-By: Acme Bot <bot@acme.dev>\n', { aiNames: ['Acme Bot'] }).length, 1);
});

test('the optional subject format is enforced, with auto-generated messages exempt', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'trust-kit.commit.config.json'), JSON.stringify({ types: ['feat', 'fix'] }));
  const options = loadCommitConfig(dir);
  assert.deepEqual(checkMessage('feat(parser): add a rule\n', options), []);
  assert.deepEqual(checkMessage('fix!: drop the flag\n', options), []);
  assert.deepEqual(checkMessage('Merge branch main into x\n', options), []);
  const bad = checkMessage('stuff happened\n', options);
  assert.equal(bad.length, 1);
  assert.match(bad[0].problem, /subject does not match/);
  assert.match(bad[0].fix, /feat, fix/);
});

test('loadCommitConfig exits 2 on bad JSON, an unknown key, both format keys, a bad regex, bad types and a missing explicit file', (t) => {
  const dir = tempDir(t);
  const write = (name, value) => writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  write('bad.json', '{');
  write('unknown.json', { surprise: 1 });
  write('both.json', { subjectPattern: '^x', types: ['feat'] });
  write('regex.json', { subjectPattern: '(' });
  write('types.json', { types: [] });
  write('names.json', { aiNames: [1] });
  for (const file of ['bad.json', 'unknown.json', 'both.json', 'regex.json', 'types.json', 'names.json', 'absent.json']) assert.throws(() => loadCommitConfig(dir, file), exits2, file);
  assert.deepEqual(loadCommitConfig(dir), { aiNames: [], subjectRegex: null, hint: null });
});

test('main exits 0 for a clean file, 1 for a violation and 2 for a missing file or wrong arguments', async (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'clean.txt'), 'fix: ok\n');
  writeFileSync(path.join(dir, 'dirty.txt'), 'fix: ok\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.equal(await main(['clean.txt'], dir), 0);
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await main(['dirty.txt'], dir), 1);
  } finally {
    console.error = original;
  }
  await assert.rejects(() => main(['absent.txt'], dir), exits2);
  await assert.rejects(() => main([], dir), exits2);
});

test('wired as a real commit-msg hook it blocks an AI trailer and lets a clean commit through', (t) => {
  const dir = tempDir(t);
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  git('config', 'user.email', 'dev@example.com');
  git('config', 'user.name', 'Dev');
  git('config', 'commit.gpgsign', 'false');
  const guard = script('commit-msg-guard.mjs').replace(/\\/g, '/');
  const node = process.execPath.replace(/\\/g, '/');
  const hook = path.join(dir, '.git', 'hooks', 'commit-msg');
  writeFileSync(hook, `#!/bin/sh\n"${node}" "${guard}" "$1"\n`);
  chmodSync(hook, 0o755);
  writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git('add', 'a.txt');
  const blocked = git('commit', '-m', 'feat: add a', '-m', 'Co-Authored-By: Claude <noreply@anthropic.com>');
  assert.notEqual(blocked.status, 0, blocked.stdout + blocked.stderr);
  assert.match(blocked.stderr, /AI co-author trailer/);
  assert.notEqual(git('log', '--oneline').status, 0, 'no commit may exist');
  const allowed = git('commit', '-m', 'feat: add a');
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr);
});

test('the vendor check applies to every trailer key, not only the co-author family', () => {
  assert.equal(checkMessage('feat: x\n\nSigned-off-by: Claude <noreply@anthropic.com>\n').length, 1);
  assert.equal(checkMessage('feat: x\n\nReviewed-by: Cursor Agent <agent@cursor.sh>\n').length, 1);
  assert.deepEqual(checkMessage('feat: x\n\nSigned-off-by: Maria Silva <maria@example.com>\n'), []);
});
