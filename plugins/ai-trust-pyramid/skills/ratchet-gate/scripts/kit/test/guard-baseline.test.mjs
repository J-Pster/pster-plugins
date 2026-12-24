import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateGuard, protectedPatternsOf } from '../guard-baseline.mjs';
import { loadConfig } from '../lib/config.mjs';
import { resolveBaseSha } from '../lib/git.mjs';
import { gatedRepo, makeRepo, violations } from './helpers.mjs';

const BASELINE = 'trust-baseline.json';
const gated = (t, extra = {}) => {
  const repo = gatedRepo({ files: { 'src/a.ts': violations('r/a', 3), 'src/b.ts': 'clean\n' }, ...extra });
  t.after(repo.cleanup);
  return repo;
};
const editBaseline = (repo, mutate) => {
  const data = repo.readJson(BASELINE);
  mutate(data);
  repo.write(BASELINE, `${JSON.stringify(data, null, 2)}\n`);
};
const ci = (repo, sha, extra = []) => repo.guard('ci', [`--base=${sha}`, ...extra]);
const head = (repo) => repo.git('rev-parse', 'HEAD');

test('an unchanged baseline passes in ci and pre-commit', (t) => {
  const repo = gated(t);
  assert.equal(ci(repo, head(repo)).status, 0);
  assert.equal(repo.guard('pre-commit').status, 0);
});

test('P1 a hand-raised count fails in ci and in pre-commit', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.violations['src/a.ts']['r/a'] = 5;
  });
  repo.stage(BASELINE);
  const staged = repo.guard('pre-commit');
  assert.equal(staged.status, 1, staged.out);
  assert.match(staged.stderr, /src\/a\.ts {2}r\/a: 3 -> 5/);
  repo.commit('raise');
  const result = ci(repo, base);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /3 -> 5/);
  assert.match(result.stderr, /do not edit the baseline, turn a rule off or widen a scope/);
});

test('P1 shrinking is always allowed', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.violations['src/a.ts']['r/a'] = 1;
  });
  repo.commit('shrink');
  assert.equal(ci(repo, base).status, 0);
});

test('P2 removing a rule from enabledRules fails', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.enabledRules = data.enabledRules.filter((rule) => rule !== 'r/b');
  });
  repo.commit('turn rule off');
  const result = ci(repo, base);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /r\/b: no longer enforced/);
});

test('P3 moving counts to a new file fails; a rename inherits the old entries', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.violations = { 'src/new.ts': { 'r/a': 3 } };
  });
  repo.commit('move counts');
  const moved = ci(repo, base);
  assert.equal(moved.status, 1);
  assert.match(moved.stderr, /src\/new\.ts {2}r\/a: 0 -> 3/);

  const renamed = gated(t);
  const renamedBase = head(renamed);
  renamed.git('mv', 'src/a.ts', 'src/renamed.ts');
  editBaseline(renamed, (data) => {
    data.violations = { 'src/renamed.ts': { 'r/a': 3 } };
  });
  renamed.commit('rename');
  assert.equal(ci(renamed, renamedBase).status, 0, 'git diff -M carries the entries across a real rename');
});

test('P4 deleting the baseline fails; a missing BASE baseline (first introduction) passes', (t) => {
  const repo = gated(t);
  const base = head(repo);
  repo.git('rm', '-q', BASELINE);
  const staged = repo.guard('pre-commit');
  assert.equal(staged.status, 1);
  assert.match(staged.stderr, /was deleted/);
  repo.commit('delete');
  assert.equal(ci(repo, base).status, 1);

  const intro = makeRepo({ files: { 'src/a.ts': violations('r/a', 3) } });
  t.after(intro.cleanup);
  const first = intro.commit('no baseline yet');
  assert.equal(intro.ratchet('update').status, 0);
  intro.commit('introduce baseline');
  assert.equal(ci(intro, first).status, 0);
});

test('P5 an unknown base sha exits 2 and is never read as "no baseline at the base"', (t) => {
  const repo = gated(t);
  const unknown = ci(repo, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /is not a commit in this checkout/);
  assert.equal(ci(repo, '--upload-pack=x').status, 2, 'option-like values are refused');
});

test('base sha resolution order: --base, TRUST_BASE_SHA, GITHUB_BASE_SHA, merge-base fallback', (t) => {
  const repo = gated(t);
  const first = head(repo);
  repo.write('src/b.ts', 'second\n');
  const second = repo.commit('second');
  const cwd = repo.dir;
  assert.deepEqual(resolveBaseSha({ base: first, env: { TRUST_BASE_SHA: second }, cwd }), { sha: first, source: '--base' });
  assert.deepEqual(resolveBaseSha({ env: { TRUST_BASE_SHA: first, GITHUB_BASE_SHA: second }, cwd }), { sha: first, source: 'TRUST_BASE_SHA' });
  assert.deepEqual(resolveBaseSha({ env: { GITHUB_BASE_SHA: second }, cwd }), { sha: second, source: 'GITHUB_BASE_SHA' });
  assert.equal(resolveBaseSha({ env: { CI_MERGE_REQUEST_DIFF_BASE_SHA: first }, cwd }).source, 'CI_MERGE_REQUEST_DIFF_BASE_SHA');
  assert.equal(resolveBaseSha({ env: { BITBUCKET_PR_DESTINATION_COMMIT: first }, cwd }).source, 'BITBUCKET_PR_DESTINATION_COMMIT');
  assert.equal(resolveBaseSha({ env: {}, baseRef: 'main', cwd }).sha, second);
  assert.throws(() => resolveBaseSha({ env: { TRUST_BASE_SHA: 'nope' }, cwd }), /not a commit/);
  assert.throws(() => resolveBaseSha({ env: {}, baseRef: 'origin/missing', cwd }), /cannot resolve a base commit/);
  // the CLI reads the environment too
  editBaseline(repo, (data) => {
    data.violations['src/a.ts']['r/a'] = 9;
  });
  repo.commit('raise');
  assert.equal(repo.guard('ci', [], { env: { TRUST_BASE_SHA: first } }).status, 1);
  assert.equal(repo.guard('ci', [], { env: { TRUST_BASE_SHA: 'nope' } }).status, 2);
});

test('merge-base fallback against the configured baseRef catches a raise on a feature branch', (t) => {
  const repo = gated(t, { config: { baseRef: 'main' } });
  repo.git('checkout', '-q', '-b', 'feature');
  editBaseline(repo, (data) => {
    data.violations['src/a.ts']['r/a'] = 8;
  });
  repo.commit('raise on feature');
  assert.equal(repo.guard('ci').status, 1);
  repo.setConfig({ baseRef: 'origin/does-not-exist' });
  assert.equal(repo.guard('ci').status, 2, 'an unresolvable base ref fails loud');
});

test('P6 a newly enabled rule needs a lint config change in the same diff', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.enabledRules.push('r/smuggled');
  });
  repo.commit('enable without config');
  const without = ci(repo, base);
  assert.equal(without.status, 1);
  assert.match(without.stderr, /r\/smuggled: newly added to enabledRules without a lint config change/);

  repo.setConfig({ _note: 'config touched with the new rule' });
  repo.commit('config change');
  assert.equal(ci(repo, base).status, 0, 'the same range now carries a kit config edit');
});

test('P6 frozenScopes: catch-alls fail even with a config change; a scope needs a config change; removal fails', (t) => {
  const repo = gated(t);
  const base = head(repo);
  repo.setConfig({ _note: 'touch' });
  for (const scope of ['**', '.', '**/*', '*']) {
    editBaseline(repo, (data) => {
      data.frozenScopes = [scope];
    });
    repo.commit(`scope ${scope}`);
    const result = ci(repo, base);
    assert.equal(result.status, 1, `scope ${scope}: ${result.out}`);
    assert.match(result.stderr, /matches every path/);
  }

  const bare = gated(t);
  const bareBase = head(bare);
  editBaseline(bare, (data) => {
    data.frozenScopes = ['test/'];
  });
  bare.commit('scope without config');
  const result = ci(bare, bareBase);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /without a lint config change/);

  const good = gated(t);
  const goodBase = head(good);
  good.setConfig({ _note: 'widened test/' });
  editBaseline(good, (data) => {
    data.frozenScopes = ['test/'];
    data.violations['test/t.ts'] = { 'r/a': 2 };
  });
  good.commit('widen with config');
  assert.equal(ci(good, goodBase).status, 0, 'a real scope with a config change may add untracked pairs');
  const scopedBase = head(good);
  editBaseline(good, (data) => {
    data.frozenScopes = [];
  });
  good.commit('drop scope');
  const removed = ci(good, scopedBase);
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /"test\/" was removed/);
});

test('P6 under a trusted new scope a tracked pair still cannot be raised', (t) => {
  const repo = gated(t);
  const base = head(repo);
  repo.setConfig({ _note: 'widen' });
  editBaseline(repo, (data) => {
    data.frozenScopes = ['src/'];
    data.violations['src/a.ts']['r/a'] = 7;
  });
  repo.commit('raise under scope');
  assert.equal(ci(repo, base).status, 1);
});

test('files named by the kit config and protectedConfigGlobs count as lint config files', (t) => {
  const repo = gated(t, { config: { lintConfig: 'tools/lint.rc.json', protectedConfigGlobs: ['special\\.rc$'] } });
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.enabledRules.push('r/new-one');
  });
  repo.write('tools/lint.rc.json', '{}\n');
  repo.commit('rule plus the named linter config');
  assert.equal(ci(repo, base).status, 0);

  const globbed = gated(t, { config: { protectedConfigGlobs: ['special\\.rc$'] } });
  const globbedBase = head(globbed);
  editBaseline(globbed, (data) => {
    data.enabledRules.push('r/new-one');
  });
  globbed.write('conf/special.rc', 'x\n');
  globbed.commit('rule plus a protected glob match');
  assert.equal(ci(globbed, globbedBase).status, 0);

  const unrelated = gated(t);
  const unrelatedBase = head(unrelated);
  editBaseline(unrelated, (data) => {
    data.enabledRules.push('r/new-one');
  });
  unrelated.write('README.md', 'unrelated edit\n');
  unrelated.commit('rule plus an unrelated file');
  assert.equal(ci(unrelated, unrelatedBase).status, 1);
});

test('pre-commit in a repo with no commits passes; an unreadable baseline exits 2', (t) => {
  const fresh = makeRepo({ files: { 'src/a.ts': 'x\n' } });
  t.after(fresh.cleanup);
  assert.equal(fresh.guard('pre-commit').status, 0);
  const repo = gated(t);
  const base = head(repo);
  repo.write(BASELINE, '{ nope');
  repo.commit('corrupt');
  const result = ci(repo, base);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not valid JSON/);
});

test('--json reports the problems and the cli rejects a missing or unknown mode', (t) => {
  const repo = gated(t);
  const base = head(repo);
  editBaseline(repo, (data) => {
    data.violations['src/a.ts']['r/a'] = 4;
  });
  repo.commit('raise');
  const result = ci(repo, base, ['--json']);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, false);
  assert.match(parsed.problems[0], /3 -> 4/);
  assert.equal(repo.run('guard-baseline.mjs', []).status, 2);
  assert.equal(repo.run('guard-baseline.mjs', ['--mode=bogus']).status, 2);
  assert.equal(repo.run('guard-baseline.mjs', ['--help']).status, 0);
});

test('evaluateGuard is pure: shrink passes, growth and removal are reported', (t) => {
  const repo = gated(t, { config: { lintConfig: 'a.json' } });
  const patterns = protectedPatternsOf(loadConfig(repo.dir));
  assert.ok(patterns.some((pattern) => pattern.test('x/trust-kit.config.json')));
  assert.ok(patterns.some((pattern) => pattern.test('a.json')));
  const base = { version: 1, enabledRules: ['r/a'], violations: { 'f.ts': { 'r/a': 2 } }, frozenScopes: [] };
  const input = { renames: new Map(), changedFiles: [], protectedPatterns: patterns, baselineFile: BASELINE };
  assert.deepEqual(evaluateGuard({ ...input, base, current: { ...base, violations: { 'f.ts': { 'r/a': 1 } } } }), []);
  assert.equal(evaluateGuard({ ...input, base, current: { ...base, violations: { 'f.ts': { 'r/a': 3 } } } }).length, 1);
  assert.equal(evaluateGuard({ ...input, base, current: { ...base, enabledRules: [] } }).length, 1);
  assert.equal(evaluateGuard({ ...input, base, current: null }).length, 1);
});

test('P7 deleting a secondary gate config fails; renaming it to another gate config passes', (t) => {
  const repo = gated(t);
  repo.write('trust-kit.extra.config.json', '{}\n');
  const base = repo.commit('add a secondary gate config');
  repo.git('rm', '-q', 'trust-kit.extra.config.json');
  const staged = repo.guard('pre-commit');
  assert.equal(staged.status, 1, staged.out);
  assert.match(staged.stderr, /trust-kit\.extra\.config\.json: a gate config that existed at the base was deleted/);
  repo.commit('delete the secondary gate');
  const deleted = ci(repo, base);
  assert.equal(deleted.status, 1, deleted.out);

  repo.git('reset', '--hard', '-q', base);
  repo.git('mv', 'trust-kit.extra.config.json', 'trust-kit.renamed.config.json');
  repo.commit('rename the secondary gate');
  assert.equal(ci(repo, base).status, 0);
});
