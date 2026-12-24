import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeHistory, comparePair, historyForRepo, parseBaselineText, parseSince } from './baseline-history.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'baseline-history.mjs');
const baseline = (enabledRules, violations, frozenScopes) => `${JSON.stringify({ version: 1, enabledRules, violations, ...(frozenScopes ? { frozenScopes } : {}) }, null, 2)}\n`;

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'bl-history-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  return {
    dir,
    commit(content, message, file = 'trust-baseline.json') {
      writeFileSync(path.join(dir, file), content);
      git('add', '-A');
      git('commit', '-q', '-m', message);
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('parseSince handles relative units, ISO dates and rejects junk', () => {
  const now = new Date('2026-01-31T00:00:00Z');
  assert.equal(parseSince('30d', now), '2026-01-01T00:00:00.000Z');
  assert.equal(parseSince('1w', now), '2026-01-24T00:00:00.000Z');
  assert.equal(parseSince(undefined, now), undefined);
  assert.match(parseSince('2025-06-01', now), /^2025-06-01/);
  assert.throws(() => parseSince('soon', now), /not Nd, Nw/);
});

test('like-for-like: new rules are widening, not regression; shrink is shrink', () => {
  const prev = parseBaselineText(baseline(['a', 'b'], { 'x.ts': { a: 5 }, 'y.ts': { b: 3 } }));
  const widened = parseBaselineText(baseline(['a', 'b', 'c'], { 'x.ts': { a: 5 }, 'y.ts': { b: 3 }, 'z.ts': { c: 100 } }));
  const w = comparePair(prev, widened);
  assert.equal(w.kind, 'widening');
  assert.deepEqual(w.likeForLike, { rules: 2, before: 8, after: 8, delta: 0 });
  assert.deepEqual(w.newRules, [{ rule: 'c', frozen: 100 }]);
  assert.equal(w.rawTotal.after, 108);
  const shrunk = comparePair(prev, parseBaselineText(baseline(['a', 'b'], { 'x.ts': { a: 2 }, 'y.ts': { b: 3 } })));
  assert.equal(shrunk.kind, 'shrink');
  assert.equal(shrunk.likeForLike.delta, -3);
});

test('growth without widening is GROWTH; a removed rule is REMOVED; added scope explains growth', () => {
  const prev = parseBaselineText(baseline(['a', 'b'], { 'x.ts': { a: 5, b: 1 } }));
  assert.equal(comparePair(prev, parseBaselineText(baseline(['a', 'b'], { 'x.ts': { a: 9, b: 1 } }))).kind, 'GROWTH');
  assert.equal(comparePair(prev, parseBaselineText(baseline(['a'], { 'x.ts': { a: 5 } }))).kind, 'REMOVED');
  const scoped = comparePair(prev, parseBaselineText(baseline(['a', 'b'], { 'x.ts': { a: 5, b: 1 }, 'test/t.ts': { a: 20 } }, ['test/'])));
  assert.equal(scoped.kind, 'widening');
  assert.deepEqual(scoped.scopesAdded, ['test/']);
});

test('reads real git history: baseline, widening, shrink', () => {
  const repo = makeRepo();
  try {
    repo.commit(baseline(['a'], { 'x.ts': { a: 10 } }), 'freeze');
    repo.commit(baseline(['a', 'b'], { 'x.ts': { a: 10 }, 'y.ts': { b: 40 } }), 'enable b');
    repo.commit(baseline(['a', 'b'], { 'x.ts': { a: 4 }, 'y.ts': { b: 40 } }), 'burn down a');
    const [history] = historyForRepo(repo.dir);
    assert.deepEqual(history.entries.map((e) => e.kind), ['baseline', 'widening', 'shrink']);
    assert.equal(history.entries[0].total, 10);
    assert.equal(history.entries[2].likeForLike.delta, -6);
    assert.equal(history.growth, 0);
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', repo.dir, '--json'], { encoding: 'utf8' });
    assert.equal(cli.status, 0);
    assert.equal(JSON.parse(cli.stdout).histories[0].commits, 3);
  } finally {
    repo.cleanup();
  }
});

test('failure path: growth exits 1 naming the guard gap; an unreadable commit is reported, not skipped', () => {
  const repo = makeRepo();
  try {
    repo.commit(baseline(['a'], { 'x.ts': { a: 1 } }), 'freeze');
    repo.commit(baseline(['a'], { 'x.ts': { a: 3 } }), 'sneak growth');
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', repo.dir], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /grew the like-for-like frozen count/);
    repo.commit('{ broken json', 'corrupt');
    const history = analyzeHistory({ repo: repo.dir, file: 'trust-baseline.json' });
    assert.equal(history.entries.at(-1).kind, 'UNREADABLE');
    assert.ok(history.warnings.length === 1);
  } finally {
    repo.cleanup();
  }
});

test('failure path: setup errors exit 2 (not a repo, no baseline, bad flag)', () => {
  const plain = mkdtempSync(path.join(tmpdir(), 'bl-history-plain-'));
  try {
    const notRepo = spawnSync(process.execPath, [SCRIPT, '--root', plain], { encoding: 'utf8' });
    assert.equal(notRepo.status, 2);
    assert.match(notRepo.stderr, /not a git repository root/);
    const repo = makeRepo();
    try {
      repo.commit('x\n', 'init', 'a.txt');
      const none = spawnSync(process.execPath, [SCRIPT, '--root', repo.dir], { encoding: 'utf8' });
      assert.equal(none.status, 2);
      assert.match(none.stderr, /no trust-baseline/);
    } finally {
      repo.cleanup();
    }
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});
