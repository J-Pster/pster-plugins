import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixClasses, mine, parseProseGrowth, parseSince, revertClasses } from './correction-miner.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'correction-miner.mjs');
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'miner-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  let n = 0;
  return {
    dir,
    commit(message, files) {
      n += 1;
      for (const [rel, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        writeFileSync(path.join(dir, rel), content.replaceAll('{n}', String(n)));
      }
      git('add', '-A');
      git('commit', '-q', '-m', message);
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('parseSince', () => {
  assert.equal(parseSince('1d', new Date('2026-01-02T00:00:00Z')), '2026-01-01T00:00:00.000Z');
  assert.throws(() => parseSince('whenever'), /not Nd, Nw/);
});

test('revertClasses and fixClasses group by folder and file, ignoring lockfiles', () => {
  const commits = [
    { sha: 'a1', subject: 'Revert "feat: x"', files: ['src/auth/a.ts'] },
    { sha: 'a2', subject: 'Revert "feat: y"', files: ['src/auth/b.ts'] },
    { sha: 'a3', subject: 'fix: money rounding', files: ['src/pay/money.ts', 'package-lock.json'] },
    { sha: 'a4', subject: 'fix(pay): rounding again', files: ['src/pay/money.ts'] },
    { sha: 'a5', subject: 'chore: bump', files: ['package-lock.json'] },
  ];
  const reverts = revertClasses(commits);
  assert.deepEqual(reverts.map((c) => [c.key, c.count]), [['src/auth', 2]]);
  const fixes = fixClasses(commits);
  assert.deepEqual(fixes.map((c) => [c.key, c.count]), [['src/pay/money.ts', 2]]);
});

test('parseProseGrowth counts commits, keeps imperative lines first, skips headings and short lines', () => {
  const log = [
    '\x1eaaaaaaaa11\x1f2026-01-01T00:00:00Z\n+++ b/CLAUDE.md\n+## Heading\n+Never edit generated files by hand.\n+ok\n',
    '\x1ebbbbbbbb22\x1f2026-01-02T00:00:00Z\n+++ b/CLAUDE.md\n+Remember the tone of voice for docs.\n+++ b/api/AGENTS.md\n+Always run the unit tests first.\n',
  ].join('');
  const classes = parseProseGrowth(log);
  const claude = classes.find((c) => c.key === 'CLAUDE.md');
  assert.equal(claude.count, 2);
  assert.equal(claude.linesAdded, 2);
  assert.match(claude.examples[0], /Never edit generated files/);
  assert.equal(classes.find((c) => c.key === 'api/AGENTS.md').count, 1);
});

test('mine() on a real repo reports only classes with at least two occurrences', () => {
  const repo = makeRepo();
  try {
    repo.commit('init', { 'src/auth/a.ts': 'export {};\n', 'src/pay/money.ts': '// v{n}\n', 'src/util.ts': '// eslint-disable-next-line\n// eslint-disable-line\n// workaround later\n' });
    repo.commit('Revert "feat: login"', { 'src/auth/a.ts': '// {n}\n' });
    repo.commit('Revert "feat: logout"', { 'src/auth/a.ts': '// {n}\n' });
    repo.commit('Revert "feat: one off"', { 'src/other/o.ts': '// {n}\n' });
    repo.commit('fix: rounding', { 'src/pay/money.ts': '// v{n}\n' });
    repo.commit('fix: rounding again', { 'src/pay/money.ts': '// v{n}\n' });
    repo.commit('docs: rule one', { 'CLAUDE.md': 'Never use var in new code.\n' });
    repo.commit('docs: rule two', { 'CLAUDE.md': 'Never use var in new code.\nAlways name things by domain.\n' });
    const result = mine({ root: repo.dir, since: '30d' });
    const keys = result.classes.map((c) => `${c.signal}:${c.key}`);
    assert.ok(keys.includes('revert:src/auth'));
    assert.ok(!keys.includes('revert:src/other'), 'a single revert is not a class');
    assert.ok(keys.includes('fix:src/pay/money.ts'));
    assert.ok(keys.includes('prose-growth:CLAUDE.md'));
    assert.ok(keys.includes('suppression:eslint-disable'));
    assert.ok(!keys.includes('suppression:todo-hack-workaround'), 'one marker is not a class');
    assert.ok(result.classes.every((c) => c.count >= 2));
    assert.deepEqual(result.classes.map((c) => c.id), result.classes.map((_, i) => `M${String(i + 1).padStart(2, '0')}`));
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', repo.dir, '--since', '30d', '--json'], { encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.ok(JSON.parse(cli.stdout).classes.length >= 4);
  } finally {
    repo.cleanup();
  }
});

test('an empty history is reported honestly, not as a failure', () => {
  const repo = makeRepo();
  try {
    repo.commit('init', { 'a.txt': 'x\n' });
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', repo.dir], { encoding: 'utf8' });
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /No class reached 2 occurrences/);
  } finally {
    repo.cleanup();
  }
});

test('--reviews that cannot run is reported as skipped, never as clean', () => {
  const repo = makeRepo();
  try {
    repo.commit('init', { 'a.txt': 'x\n' });
    const result = mine({ root: repo.dir, since: '30d', reviews: true });
    assert.equal(result.unavailable.length, 1);
    assert.match(result.unavailable[0], /^reviews:/);
  } finally {
    repo.cleanup();
  }
});

test('failure path: not a git repo, bad since and bad flag exit 2', () => {
  const plain = mkdtempSync(path.join(tmpdir(), 'miner-plain-'));
  try {
    const notRepo = spawnSync(process.execPath, [SCRIPT, '--root', plain], { encoding: 'utf8' });
    assert.equal(notRepo.status, 2);
    assert.match(notRepo.stderr, /not inside a git work tree/);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--root', plain, '--since', 'soon'], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});
