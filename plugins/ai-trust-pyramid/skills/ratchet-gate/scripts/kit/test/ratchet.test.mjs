import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseArgs, KitError } from '../lib/cli.mjs';
import { DEFAULT_ENABLED, gatedRepo, makeRepo, violations } from './helpers.mjs';

const gated = (t, options) => {
  const repo = gatedRepo(options);
  t.after(repo.cleanup);
  return repo;
};
const fresh = (t, options) => {
  const repo = makeRepo(options);
  t.after(repo.cleanup);
  return repo;
};
const base = (extra = {}) => ({ files: { 'src/a.ts': violations('r/a', 3), 'src/b.ts': 'clean\n', ...extra } });

test('1 a new violation fails in check and pre-push and prints EVERY diagnostic of the offending pair', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', violations('r/a', 4));
  for (const mode of ['check', 'pre-push']) {
    const result = repo.ratchet(mode);
    assert.equal(result.status, 1, `${mode}: ${result.out}`);
    assert.match(result.stderr, /src\/a\.ts {2}r\/a {2}\(found 4, baseline allows 3\)/);
    assert.equal((result.stderr.match(/fake r\/a at line/g) ?? []).length, 4, 'all four diagnostics, not only the extra one');
    assert.match(result.stderr, /Do not add disable comments or edit trust-baseline\.json: the baseline only shrinks\./);
    assert.match(result.stderr, /`FIX-CMD`/);
    assert.match(result.stderr, /new code to the gate/);
  }
});

test('2 a new violation in a staged file fails pre-commit and writes nothing', (t) => {
  const repo = gated(t, base());
  const before = repo.read('trust-baseline.json');
  repo.write('src/b.ts', violations('r/b', 1));
  repo.stage('src/b.ts');
  const result = repo.ratchet('pre-commit');
  assert.equal(result.status, 1, result.out);
  assert.match(result.stderr, /src\/b\.ts {2}r\/b/);
  assert.equal(repo.read('trust-baseline.json'), before);
});

test('3 a new file with a violation fails pre-commit; a clean new file passes', (t) => {
  const repo = gated(t, base());
  repo.write('src/new.ts', violations('r/a', 1));
  repo.stage('src/new.ts');
  assert.equal(repo.ratchet('pre-commit').status, 1);
  repo.write('src/new.ts', 'clean\n');
  repo.stage('src/new.ts');
  assert.equal(repo.ratchet('pre-commit').status, 0);
});

test('4 a disable comment is itself a violation (the escape hatch is closed by the ratchet)', (t) => {
  const repo = gated(t, base());
  repo.write('src/b.ts', 'clean\n// trust-disable next-line\n');
  const result = repo.ratchet('check');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/b\.ts {2}disable-directive/);
});

test('5 partially staged files are refused in pre-commit', (t) => {
  const repo = gated(t, base());
  repo.write('src/b.ts', 'one\n');
  repo.stage('src/b.ts');
  repo.write('src/b.ts', 'one\ntwo\n');
  const result = repo.ratchet('pre-commit');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unstaged changes/);
  assert.match(result.stderr, / {2}src\/b\.ts/);
});

test('6 pre-commit shrinks the baseline for a fix and stages the baseline file', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', violations('r/a', 1));
  repo.stage('src/a.ts');
  const result = repo.ratchet('pre-commit');
  assert.equal(result.status, 0, result.out);
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, { 'src/a.ts': { 'r/a': 1 } });
  assert.match(repo.git('diff', '--cached', '--name-only'), /trust-baseline\.json/);
  assert.match(result.stdout, /debt: 1 violation across 1 rule \(delta vs baseline \(staged files\): -2\)/);
});

test('7 an improvement not written to the baseline fails check but only warns in pre-push', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', violations('r/a', 1));
  const check = repo.ratchet('check');
  assert.equal(check.status, 1);
  assert.match(check.stderr, /baseline entry no longer occurs/);
  assert.match(check.stderr, /`UPDATE-CMD`/);
  const push = repo.ratchet('pre-push');
  assert.equal(push.status, 0, push.out);
  assert.match(push.stderr, /WARN 1 baseline entry no longer occurs/);
});

test('8 update shrinks improvements and then check passes; update is idempotent', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', 'clean\n');
  assert.equal(repo.ratchet('update').status, 0);
  const once = repo.read('trust-baseline.json');
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, {});
  assert.equal(repo.ratchet('check').status, 0);
  assert.equal(repo.ratchet('update').status, 0);
  assert.equal(repo.read('trust-baseline.json'), once);
});

test('9 update never raises an enforced rule: a regression is blocked and nothing is written', (t) => {
  const repo = gated(t, base());
  const before = repo.read('trust-baseline.json');
  repo.write('src/a.ts', violations('r/a', 5));
  const result = repo.ratchet('update');
  assert.equal(result.status, 1, result.out);
  assert.match(result.stderr, /nothing was written/);
  assert.equal(repo.read('trust-baseline.json'), before);
});

test('10 a cleaned rule cannot be re-frozen: update refuses to raise it from zero', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', 'clean\n');
  assert.equal(repo.ratchet('update').status, 0);
  assert.ok(repo.readJson('trust-baseline.json').enabledRules.includes('r/a'), 'the rule stays enforced at zero');
  repo.write('src/a.ts', violations('r/a', 1));
  assert.equal(repo.ratchet('update').status, 1);
  assert.equal(repo.ratchet('check').status, 1);
});

test('11 a newly enabled rule is a regression until update freezes it, then check passes', (t) => {
  const repo = gated(t, base());
  repo.write('src/c.ts', violations('r/c', 2));
  repo.setFixture({ enabledRules: [...DEFAULT_ENABLED, 'r/c'] });
  const failing = repo.ratchet('check');
  assert.equal(failing.status, 1);
  assert.match(failing.stderr, /Rule\(s\) r\/c are not enforced in trust-baseline\.json yet/);
  const update = repo.ratchet('update');
  assert.equal(update.status, 0, update.out);
  assert.match(update.stdout, /FROZEN {4}r\/c: 2 violation\(s\) in 1 file\(s\)/);
  const baseline = repo.readJson('trust-baseline.json');
  assert.deepEqual(baseline.violations['src/c.ts'], { 'r/c': 2 });
  assert.ok(baseline.enabledRules.includes('r/c'));
  assert.equal(repo.ratchet('check').status, 0);
});

test('12 a newly enabled rule without violations: check asks for update, pre-push warns', (t) => {
  const repo = gated(t, base());
  repo.setFixture({ enabledRules: [...DEFAULT_ENABLED, 'r/new'] });
  const check = repo.ratchet('check');
  assert.equal(check.status, 1);
  assert.match(check.stderr, /newly enabled rule is not recorded/);
  const push = repo.ratchet('pre-push');
  assert.equal(push.status, 0, push.out);
  assert.match(push.stderr, /WARN 1 newly enabled rule is not recorded/);
});

test('13 a rule the adapter stops reporting fails in check, pre-push and pre-commit', (t) => {
  const repo = gated(t, base());
  repo.setFixture({ enabledRules: DEFAULT_ENABLED.filter((rule) => rule !== 'r/b') });
  for (const mode of ['check', 'pre-push']) {
    const result = repo.ratchet(mode);
    assert.equal(result.status, 1, `${mode}: ${result.out}`);
    assert.match(result.stderr, /no longer reports it: r\/b/);
  }
  repo.write('src/b.ts', 'changed\n');
  repo.stage('src/b.ts');
  assert.equal(repo.ratchet('pre-commit').status, 1);
});

test('14 --freeze-scope freezes only untracked pairs under the scope and records the scope', (t) => {
  const repo = gated(t, { ...base(), config: { roots: ['src', 'test'] }, files: { ...base().files, 'test/t.ts': 'clean\n' } });
  repo.write('test/t.ts', violations('r/a', 2));
  assert.equal(repo.ratchet('update').status, 1, 'enforced rule, untracked pair, no scope: blocked');
  const frozen = repo.ratchet('update', ['--freeze-scope=test/']);
  assert.equal(frozen.status, 0, frozen.out);
  assert.match(frozen.stdout, /LOOSENED {2}--freeze-scope test\/: froze 2 violation\(s\)/);
  const baseline = repo.readJson('trust-baseline.json');
  assert.deepEqual(baseline.violations['test/t.ts'], { 'r/a': 2 });
  assert.deepEqual(baseline.frozenScopes, ['test/']);
  repo.write('src/a.ts', violations('r/a', 9));
  assert.equal(repo.ratchet('update', ['--freeze-scope=src/']).status, 1, 'a tracked pair is never raised, even under a scope');
});

test('15 --freeze-scope rejects catch-alls and is update-only', (t) => {
  const repo = gated(t, base());
  for (const scope of ['**', '.', '*', '**/*', './', '']) {
    const result = repo.ratchet('update', [`--freeze-scope=${scope}`]);
    assert.equal(result.status, 2, `scope ${JSON.stringify(scope)}: ${result.out}`);
  }
  assert.equal(repo.ratchet('check', ['--freeze-scope=test/']).status, 2);
});

test('16 a rename keeps its baseline entries; a delete drops them', (t) => {
  const repo = gated(t, base());
  repo.git('mv', 'src/a.ts', 'src/renamed.ts');
  assert.equal(repo.ratchet('pre-commit').status, 0);
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, { 'src/renamed.ts': { 'r/a': 3 } });
  repo.commit('rename');
  repo.git('rm', '-q', 'src/renamed.ts');
  assert.equal(repo.ratchet('pre-commit').status, 0);
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, {});
});

test('17 a rename to a path the gate does not lint drops the entries', (t) => {
  const repo = gated(t, base());
  repo.git('mv', 'src/a.ts', 'docs-a.ts');
  assert.equal(repo.ratchet('pre-commit').status, 0);
  assert.deepEqual(repo.readJson('trust-baseline.json').violations, {});
});

test('18 setup and tool errors exit 2: fileless diagnostic, crash, garbage, unknown rule', (t) => {
  const repo = gated(t, base());
  const cases = [
    [{ extra: [{ rule: 'r/a', message: 'no file' }] }, /diagnostic without a file/],
    [{ crash: true }, /crashed: fake linter exploded/],
    [{ garbage: true }, /returned no result object/],
    [{ extra: [{ file: 'src/b.ts', rule: 'never/listed', message: 'x' }] }, /not in its "enabledRules"/],
    [{ enabledRules: [] }, /reports no enabled rules/],
  ];
  for (const [patch, pattern] of cases) {
    repo.setFixture({ crash: false, garbage: false, extra: [], enabledRules: DEFAULT_ENABLED, ...patch });
    for (const mode of ['check', 'update']) {
      const result = repo.ratchet(mode);
      assert.equal(result.status, 2, `${mode} ${JSON.stringify(patch)}: ${result.out}`);
      assert.match(result.stderr, pattern);
    }
  }
});

test('19 a missing root exits 2 and names it; roots are normalized', (t) => {
  const repo = gated(t, base());
  repo.setConfig({ roots: ['src', 'missing-dir'] });
  const result = repo.ratchet('check');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /configured root "missing-dir" does not exist/);
  for (const roots of [['./src'], ['src/'], ['.\\src'], ['./src/']]) {
    repo.setConfig({ roots });
    assert.equal(repo.ratchet('check').status, 0, JSON.stringify(roots));
  }
});

test('20 config errors exit 2: unknown key, missing file, invalid JSON, missing baseline, no files', (t) => {
  const repo = gated(t, base());
  repo.setConfig({ extensionz: ['.ts'] });
  const unknown = repo.ratchet('check');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown key\(s\) "extensionz"/);
  repo.setConfig({ extensionz: undefined, _comment: 'ignored' });
  assert.equal(repo.ratchet('check').status, 0, 'keys starting with _ are ignored');
  assert.equal(repo.ratchet('check', ['--config=nope.json']).status, 2);
  repo.write('bad.config.json', '{ not json');
  assert.equal(repo.ratchet('check', ['--config=bad.config.json']).status, 2);
  repo.remove('trust-baseline.json');
  const missing = repo.ratchet('check');
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
  repo.setConfig({ extensions: ['.nothing'] });
  const none = repo.ratchet('update');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /no files to lint/);
});

test('21 roots may be the whole repo (".") or a single file', (t) => {
  const whole = gated(t, { ...base(), config: { roots: ['.'] } });
  assert.equal(whole.ratchet('check').status, 0);
  whole.write('src/b.ts', violations('r/b', 1));
  assert.equal(whole.ratchet('check').status, 1);
  const single = gated(t, { ...base(), config: { roots: ['src/a.ts'] } });
  single.write('src/b.ts', violations('r/b', 1));
  assert.equal(single.ratchet('check').status, 0, 'a file outside the single-file root is not linted');
  single.write('src/a.ts', violations('r/a', 4));
  assert.equal(single.ratchet('check').status, 1);
});

test('22 --json prints one JSON document on stdout and the human text on stderr', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', violations('r/a', 4));
  const result = repo.ratchet('check', ['--json']);
  assert.equal(result.status, 1);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.exitCode, 1);
  assert.deepEqual(parsed.regressions, [{ file: 'src/a.ts', rule: 'r/a', count: 4, limit: 3 }]);
  assert.equal(parsed.debt.delta, 1);
  repo.write('src/a.ts', violations('r/a', 3));
  assert.equal(JSON.parse(repo.ratchet('check', ['--json']).stdout).ok, true);
  repo.setFixture({ crash: true });
  const crash = repo.ratchet('check', ['--json']);
  assert.equal(crash.status, 2);
  assert.equal(JSON.parse(crash.stdout).exitCode, 2);
});

test('23 every run prints the debt line', (t) => {
  const repo = gated(t, base());
  assert.match(repo.ratchet('check').stdout, /^debt: 3 violations across 1 rule \(delta vs baseline: 0\)$/m);
  repo.write('src/a.ts', violations('r/a', 2));
  assert.match(repo.ratchet('pre-push').stdout, /^debt: 3 violations across 1 rule \(delta vs baseline: -1\)$/m);
  assert.match(repo.ratchet('update').stdout, /^debt: 2 violations across 1 rule \(delta vs baseline: -1\)$/m);
});

test('24 an adapter without describeConfig is skipped by the snapshot gate', (t) => {
  const repo = fresh(t, { ...base(), adapter: 'plain' });
  assert.equal(repo.ratchet('update').status, 0);
  assert.ok(!existsSync(path.join(repo.dir, 'config-snapshot.fake-adapter-plain.json')));
  repo.commit('init');
  assert.equal(repo.ratchet('check').status, 0);
});

test('25 loosening the effective config fails check and pre-push, and update prints LOOSENED', (t) => {
  const repo = gated(t, { ...base(), fixture: { describe: { values: { ignore: ['dist'] }, sets: {}, counts: {} } } });
  assert.equal(repo.ratchet('check').status, 0);
  repo.setFixture({ describe: { values: { ignore: ['dist', 'src'] }, sets: {}, counts: {} } });
  for (const mode of ['check', 'pre-push']) {
    const result = repo.ratchet(mode);
    assert.equal(result.status, 1, `${mode}: ${result.out}`);
    assert.match(result.stderr, /looser than the committed snapshot/);
  }
  const update = repo.ratchet('update');
  assert.equal(update.status, 0);
  assert.match(update.stdout, /LOOSENED {2}values: ignore changed/);
});

test('26 narrowing the kit roots is a loosening of the snapshot', (t) => {
  const repo = gated(t, { ...base(), config: { roots: ['src', 'test'] }, files: { ...base().files, 'test/t.ts': 'clean\n' } });
  repo.setConfig({ roots: ['src'] });
  const result = repo.ratchet('check');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /kit\.roots: entry test no longer occurs/);
});

test('27 a named config selects its own baseline and snapshot', (t) => {
  const repo = fresh(t, { ...base(), configName: 'trust-kit.style.config.json', config: { baseline: 'trust-baseline.style.json' } });
  assert.equal(repo.ratchet('update').status, 0);
  assert.ok(existsSync(path.join(repo.dir, 'trust-baseline.style.json')));
  assert.ok(existsSync(path.join(repo.dir, 'config-snapshot.style.json')));
  repo.commit('init');
  assert.equal(repo.ratchet('check').status, 0);
});

test('28 cli: unknown options, a missing mode and --help', (t) => {
  const repo = gated(t, base());
  assert.equal(repo.run('ratchet.mjs', []).status, 2);
  assert.equal(repo.run('ratchet.mjs', ['--mode=nope']).status, 2);
  assert.equal(repo.run('ratchet.mjs', ['--mode=check', '--bogus']).status, 2);
  assert.equal(repo.run('ratchet.mjs', ['--mode=check', 'stray']).status, 2);
  const help = repo.run('ratchet.mjs', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--mode=check\|pre-push\|pre-commit\|update/);
});

test('parseArgs handles =value, spaced value, lists, flags and rejects the rest', () => {
  const spec = { tool: 't', values: ['mode', 'config'], lists: ['scope'], flags: ['json'] };
  const parsed = parseArgs(['--mode', 'check', '--config=x.json', '--scope=a', '--scope', 'b', '--json'], spec);
  assert.deepEqual(parsed.values, { mode: 'check', config: 'x.json' });
  assert.deepEqual(parsed.lists.scope, ['a', 'b']);
  assert.equal(parsed.flags.json, true);
  for (const bad of [['--nope'], ['--mode'], ['--json=1'], ['loose']]) {
    assert.throws(() => parseArgs(bad, spec), KitError, JSON.stringify(bad));
  }
});
