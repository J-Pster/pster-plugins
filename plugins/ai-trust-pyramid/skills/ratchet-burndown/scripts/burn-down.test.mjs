import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assertShellSafe, batches, errorSet, tokenize } from './burn-down.mjs';
import { PLUGIN_KIT_DIR, locateKit } from './lib/burn-report-data.mjs';
import { gatedRepo, lines } from './lib/fixture-repo.mjs';

const status = (repo) => repo.git('status', '--porcelain', '--untracked-files=all');

test('applies the allowlisted fix, shrinks the baseline and prints per-rule before and after', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /r\/safe: 4 -> 0 \(-4\)/);
  assert.doesNotMatch(repo.read('src/a.ts'), /r\/safe/);
  assert.match(repo.read('src/b.ts'), /r\/hand/, 'a rule outside the allowlist is never touched');
  const baseline = repo.readJson('trust-baseline.json');
  assert.equal(baseline.violations['src/a.ts'], undefined);
  assert.deepEqual(baseline.violations['src/b.ts'], { 'r/hand': 1 });
});

test('--dry-run reports the delta and leaves the working tree and baseline byte-identical', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  const before = repo.read('trust-baseline.json');
  const result = repo.script('burn-down.mjs', ['src', '--dry-run']);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /DRY RUN/);
  assert.match(result.out, /r\/safe: 4 -> 0/);
  assert.equal(status(repo), '');
  assert.equal(repo.read('trust-baseline.json'), before);
});

test('refuses to start when the target has uncommitted edits (exit 1)', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.write('src/a.ts', `${repo.read('src/a.ts')}// edit\n`);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1);
  assert.match(result.out, /uncommitted edits/);
});

test('the allowlist cannot be bypassed: --rules outside safeFixRules and unknown flags exit 2', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  const outside = repo.script('burn-down.mjs', ['src', '--rules=r/hand']);
  assert.equal(outside.status, 2);
  assert.match(outside.out, /not in "safeFixRules"/);
  const force = repo.script('burn-down.mjs', ['src', '--force']);
  assert.equal(force.status, 2);
  assert.match(force.out, /no flag that bypasses/);
  assert.equal(status(repo), '');
});

test('a typecheck that gets worse rolls everything back (exit 1)', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.setFixture({ fixMode: 'break' });
  repo.git('commit', '-qam', 'fixture');
  const before = repo.read('trust-baseline.json');
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /typecheck got worse/);
  assert.match(result.out, /rolled back/);
  assert.equal(status(repo), '');
  assert.equal(repo.read('trust-baseline.json'), before);
});

test('pre-existing typecheck errors are tolerated when the post-fix errors are a subset', (t) => {
  const repo = gatedRepo({ files: { 'src/legacy.ts': 'const l = 1; // TYPE_ERROR\n' } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /tolerated/);
});

test('failing related tests roll everything back (exit 1)', (t) => {
  const repo = gatedRepo({ fixture: { fixMode: 'testbreak' } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /related tests failed/);
  assert.equal(status(repo), '');
});

test('a file where ANY rule count rose is restored, the others stay', (t) => {
  const repo = gatedRepo({ fixture: { fixMode: 'raise' } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /src\/raise\.ts: restored, r\/other rose 0 -> 1/);
  assert.match(repo.read('src/raise.ts'), /r\/safe/, 'the raised file is back to its original text');
  assert.doesNotMatch(repo.read('src/a.ts'), /r\/safe/);
  assert.match(result.out, /r\/safe: 4 -> 1 \(-3\)/);
});

test('an unexpected fixer crash rolls back and exits 2', (t) => {
  const repo = gatedRepo({ fixture: { fixMode: 'throw' } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 2, result.out);
  assert.match(result.out, /fixer exploded/);
  assert.equal(status(repo), '');
});

test('created files are deleted and non-linted files the fixer rewrote are restored', (t) => {
  const repo = gatedRepo({ fixture: { fixMode: 'sideeffects' } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 0, result.out);
  assert.equal(existsSync(path.join(repo.dir, 'src/new-file.ts')), false);
  assert.equal(repo.read('src/notes.txt'), 'original notes\n');
  assert.match(result.out, /created by the fixer, deleted/);
  assert.match(result.out, /src\/notes\.txt: not a linted file, restored/);
});

test('a ratchet update that refuses (regression elsewhere) restores the files and the baseline', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.write('lib/other.ts', lines('r/hand'));
  repo.write('trust-kit.config.json', `${JSON.stringify({ ...repo.readJson('trust-kit.config.json'), roots: ['src', 'lib'] }, null, 2)}\n`);
  repo.commit('widen roots without updating the baseline');
  const before = repo.read('trust-baseline.json');
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /ratchet update refused/);
  assert.equal(status(repo), '');
  assert.equal(repo.read('trust-baseline.json'), before);
});

test('a failure after the ratchet update wrote the baseline restores the baseline byte for byte', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.write('src/c.ts', lines('r/new', 6));
  repo.setFixture({ enabledRules: [...repo.readJson('violations.json').enabledRules, 'r/new'] });
  repo.commit('enable a new rule whose frozen violations would grow the baseline total');
  const before = repo.read('trust-baseline.json');
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /baseline total would grow/);
  assert.equal(repo.read('trust-baseline.json'), before);
  assert.equal(status(repo), '');
});

test('a file created by a late step is deleted when that step fails (exit 1)', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.write('rt.mjs', ["import fs from 'node:fs';", "fs.writeFileSync('src/late-file.ts', 'export const late = 1;');", 'process.exit(1);', ''].join('\n'));
  repo.commit('related tests that leave a new file behind and fail');
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /related tests failed/);
  assert.equal(existsSync(path.join(repo.dir, 'src/late-file.ts')), false);
  assert.equal(status(repo), '');
});

test('an adapter without fix() is a setup error (exit 2)', (t) => {
  const repo = gatedRepo({ adapter: 'nofix' });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 2);
  assert.match(result.out, /has no fix\(\)/);
});

test('an empty safeFixRules list is a setup error that says how to vet a rule', (t) => {
  const repo = gatedRepo({ config: { safeFixRules: [] } });
  t.after(repo.cleanup);
  const result = repo.script('burn-down.mjs', ['src']);
  assert.equal(result.status, 2);
  assert.match(result.out, /safeFixRules/);
  assert.match(result.out, /safe-fix-allowlist/);
});

test('a target that lints nothing and a missing kit both fail loud (exit 2)', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.write('empty/readme.md', 'x\n');
  repo.commit('empty folder');
  const empty = repo.script('burn-down.mjs', ['empty']);
  assert.equal(empty.status, 2);
  assert.match(empty.out, /no linted files/);
  const noKit = repo.script('burn-down.mjs', ['src', '--kit-dir=does-not-exist']);
  assert.equal(noKit.status, 2);
  assert.match(noKit.out, /cannot find the ratchet kit/);
});

test('nothing to fix exits 0 without touching anything', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  assert.equal(repo.script('burn-down.mjs', ['src']).status, 0);
  repo.commit('burn slice');
  const again = repo.script('burn-down.mjs', ['src']);
  assert.equal(again.status, 0, again.out);
  assert.match(again.out, /nothing to fix/);
});

test('--help prints usage and exits 0; a missing path exits 2', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  assert.match(repo.script('burn-down.mjs', ['--help']).stdout, /Usage:/);
  const none = repo.script('burn-down.mjs', []);
  assert.equal(none.status, 2);
});

test('tokenize honors quotes and keeps backslashes; batches stay under the length limit; errorSet drops line and column', () => {
  assert.deepEqual(tokenize('node "a b.mjs" C:\\x\\y z'), ['node', 'a b.mjs', 'C:\\x\\y', 'z']);
  assert.throws(() => tokenize('node "unbalanced'), /unbalanced quote/);
  const many = Array.from({ length: 800 }, (_, index) => `src/some/long/folder/name/file-${index}.ts`);
  const groups = batches(many);
  assert.ok(groups.length > 1);
  assert.equal(groups.flat().length, 800);
  assert.ok(groups.every((group) => group.join(' ').length <= 6000));
  assert.deepEqual([...errorSet('src/a.ts(3,5): error TS1: bad\nok line\nsrc/b.ts:9:2 - error TS2: worse')], ['src/a.ts: error TS1: bad', 'src/b.ts - error TS2: worse']);
  assert.equal(errorSet('src/a.ts(3,5): error TS1: bad').has('src/a.ts: error TS1: bad'), errorSet('src/a.ts(40,9): error TS1: bad').has('src/a.ts: error TS1: bad'));
});

test('file names with shell-special characters are refused before reaching a command', () => {
  assert.doesNotThrow(() => assertShellSafe(['src/a-b_c.service.ts', 'src/@scope/x+y.ts']));
  for (const name of ['src/a;echo x;.ts', 'src/$(cmd).ts', 'src/`id`.ts', 'src/a b.ts', "src/it's.ts", 'src/a&b.ts']) {
    assert.throws(() => assertShellSafe(['src/ok.ts', name]), /shell-special characters/, name);
  }
});

test('locateKit prefers an explicit dir, then the project config, then tools/trust-kit, then the plugin copy', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'burn-kit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fakeKit = (relative) => {
    for (const marker of ['ratchet.mjs', 'lib/config.mjs', 'lib/adapter.mjs']) {
      mkdirSync(path.dirname(path.join(dir, relative, marker)), { recursive: true });
      writeFileSync(path.join(dir, relative, marker), '// fake\n');
    }
  };
  assert.equal(locateKit({ cwd: dir }), PLUGIN_KIT_DIR);
  fakeKit('tools/trust-kit');
  assert.equal(locateKit({ cwd: dir }), path.join(dir, 'tools', 'trust-kit'));
  fakeKit('vendor/kit');
  mkdirSync(path.join(dir, '.trust-pyramid'), { recursive: true });
  writeFileSync(path.join(dir, '.trust-pyramid', 'config.json'), JSON.stringify({ kitDir: 'vendor/kit' }));
  assert.equal(locateKit({ cwd: dir }), path.join(dir, 'vendor', 'kit'));
  assert.equal(locateKit({ cwd: dir, kitDir: 'tools/trust-kit' }), path.join(dir, 'tools', 'trust-kit'));
  assert.throws(() => locateKit({ cwd: dir, kitDir: 'nowhere' }), /cannot find the ratchet kit/);
});
