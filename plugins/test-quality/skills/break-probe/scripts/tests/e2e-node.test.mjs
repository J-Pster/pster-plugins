// End to end through the node-test adapter (no jest needed): verdicts, coverage gate, targets, fail-to-pass,
// refactor invariance, crash recovery, lock, process groups and the ng/cmd adapters. Needs typescript and a
// Node that strips types (22.18+); skipped otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MARKER, sha } from '../lib/safety.mjs';
import {
  alive, cleanEnv, fixturesDir, git, hasGit, posix, probeCli, probeSpawn, project, readJson, reporterPath, snapshotTree, stateDir, stripTypes, tmpDir, tsModule, waitFor,
} from './helpers.mjs';

const skip = (!tsModule && 'typescript not available (set TS_MODULE)') || (!stripTypes && 'this Node does not strip TypeScript types');
const original = readFileSync(join(fixturesDir, 'service', 'billing.ts'), 'utf8');

function probe(dir, args, opts) {
  const out = join(dir, '..', `${sha(dir).slice(0, 8)}-${Math.random().toString(36).slice(2)}.json`);
  const r = probeCli(['probe', '--root', dir, '--runner', 'node-test', '--quiet', '--json', out, ...args], opts);
  return { ...r, json: existsSync(out) ? readJson(out) : null };
}
const row = (json, op, line) => json.mutants.find((m) => m.operator === op && m.line === line);
const unchanged = (dir) => assert.equal(readFileSync(join(dir, 'billing.ts'), 'utf8'), original, 'source not restored byte-identically');

test('weak spec: survivors, pseudo-tested functions, KILLED_RUNTIME, NO_COVERAGE; exit 1; JSON rows complete', { skip }, () => {
  const dir = project('node', 'weak');
  const r = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--whole-file', '--max', '40']);
  assert.equal(r.status, 1, r.stderr);
  const j = r.json;
  assert.equal(row(j, 'EMPTY_BODY', 35).verdict, 'SURVIVED');
  assert.ok(j.summary.pseudoTested.includes('billing.ts:lateFee'));
  assert.equal(row(j, 'BOUNDARY', 37).verdict, 'SURVIVED', 'boundary never pinned');
  assert.equal(row(j, 'DROP_PROP', 43).verdict, 'SURVIVED', 'tenant filter unchecked (mock echo)');
  assert.equal(row(j, 'EQUALITY', 47).verdict, 'KILLED_RUNTIME', 'the guard throws; no oracle expected it');
  assert.equal(row(j, 'EMPTY_BODY', 75).verdict, 'NO_COVERAGE', 'countdown is never called');
  assert.equal(row(j, 'EMPTY_BODY', 41).verdict, 'KILLED');
  const killed = row(j, 'EMPTY_BODY', 41);
  for (const key of ['id', 'operator', 'file', 'line', 'original', 'replacement', 'verdict', 'failing', 'killers', 'excerpt']) assert.ok(key in killed, key);
  assert.deepEqual(killed.failing, ['billing weak lists open invoices']);
  assert.match(killed.replacement, /if \(Date\.now\(\) >= 0\) \{ return \[\]; \}/);
  assert.match(killed.excerpt, /AssertionError/);
  assert.ok(j.gate, 'coverage gate on');
  assert.match(r.stdout, /pseudo-tested: billing\.ts:lateFee/);
  unchanged(dir);
});

test('--strict: KILLED_RUNTIME is not credited', { skip }, () => {
  const dir = project('node', 'strict');
  const r = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '47', '--ops', 'EQUALITY', '--strict']);
  assert.equal(r.status, 1);
  assert.equal(r.json.summary.counts.KILLED_RUNTIME, 1);
  assert.equal(r.json.summary.unproven, 1);
  const lenient = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '47', '--ops', 'EQUALITY']);
  assert.equal(lenient.status, 0, 'credited without --strict');
});

test('strong spec: no survivors; an infinite loop is TIMEOUT; a narrowing guard is INVALID; exit 0', { skip }, () => {
  const dir = project('node', 'strong');
  const r = probe(dir, ['--test', 'strong.test.ts', '--file', 'billing.ts', '--whole-file', '--max', '60', '--timeout', '5']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const counts = r.json.summary.counts;
  assert.equal(counts.SURVIVED, 0);
  assert.equal(row(r.json, 'REMOVE_ASSIGN', 79).verdict, 'TIMEOUT');
  assert.equal(row(r.json, 'EQUALITY', 67).verdict, 'INVALID');
  assert.match(row(r.json, 'EQUALITY', 67).why, /TS18048/);
  assert.equal(row(r.json, 'CHAIN_DROP', 72).verdict, 'KILLED');
  assert.equal(row(r.json, 'REMOVE_THROW', 48).verdict, 'KILLED');
  assert.equal(r.json.summary.score, 1);
  unchanged(dir);
});

test('--name selects one test: the probe answers about that test only', { skip }, () => {
  const dir = project('node', 'name');
  const r = probe(dir, ['--test', 'strong.test.ts', '--name', 'late fee for 30 days', '--file', 'billing.ts', '--function', 'lateFee', '--ops', 'BOUNDARY']);
  assert.deepEqual(r.json.baseline.tests, ['billing strong late fee for 30 days on 1000 cents is 100']);
  assert.equal(row(r.json, 'BOUNDARY', 37).verdict, 'KILLED');
  assert.equal(row(r.json, 'BOUNDARY', 36).verdict, 'SURVIVED', '0 days is not this test');
  assert.equal(r.status, 1);
});

test('--covered-by targets exactly the lines the test executes', { skip }, () => {
  const dir = project('node', 'covered');
  // `return 0` replaced by 0 is never generated (equivalent); a non-default early return keeps the case.
  writeFileSync(join(dir, 'billing.ts'), original.replace('if (daysLate <= 0) return 0;', 'if (daysLate <= 0) return -1;'));
  const r = probe(dir, ['--covered-by', 'weak.test.ts', '--file', 'billing.ts']);
  const lines = new Set(r.json.files[0].targetLines);
  assert.ok(lines.has(36) && lines.has(43) && !lines.has(79) && !lines.has(38));
  const noCoverage = r.json.mutants.filter((m) => m.verdict === 'NO_COVERAGE');
  assert.ok(noCoverage.every((m) => m.operator !== 'EMPTY_BODY'), 'no uncalled function is targeted');
  // Coverage is per statement offset, finer than lines: line 36 runs, its `return 0` branch does not.
  assert.equal(row(r.json, 'RETURN_DEFAULT', 36).verdict, 'NO_COVERAGE');
  for (const m of r.json.mutants.filter((x) => x.operator !== 'EMPTY_BODY')) assert.ok(lines.has(m.line), `${m.id} at ${m.line}`);
});

test('--diff <tree> targets only changed lines of changed source files (specs excluded)', { skip: skip || (!hasGit && 'git not available') }, () => {
  const dir = project('node', 'diff');
  const base = snapshotTree(dir);
  writeFileSync(join(dir, 'billing.ts'), original.replace('daysLate > 0;', 'daysLate >= 1;').replace('`archived ${invoice.id}`', '`archived: ${invoice.id}`'));
  writeFileSync(join(dir, 'weak.test.ts'), `${readFileSync(join(dir, 'weak.test.ts'), 'utf8')}// touched\n`);
  const r = probe(dir, ['--test', 'weak.test.ts', '--diff', base, '--no-coverage']);
  assert.deepEqual(r.json.files.map((f) => [f.file, f.targetLines]), [['billing.ts', [58, 91]]]);
  const where = r.json.mutants.map((m) => `${m.operator}@${m.line}`).sort();
  // Two mutants on the changed return of isOverdue (one statement, two rounds), one on archive's return.
  assert.deepEqual(where, ['EMPTY_BODY@57', 'EMPTY_BODY@90', 'LOGICAL@58', 'BOUNDARY@58', 'RETURN_DEFAULT@91'].sort());
});

test('fail-to-pass: proven, passes without the change, red for the wrong reason, unprovable by revert', { skip: skip || (!hasGit && 'git not available') }, () => {
  const dir = project('node', 'f2p');
  writeFileSync(join(dir, 'billing.ts'), original.replace('daysLate < 30', 'daysLate <= 30')); // the bug
  const base = snapshotTree(dir);
  writeFileSync(join(dir, 'billing.ts'), original); // the fix
  const f2p = (args) => {
    const out = join(tmpDir('f2pout'), 'r.json');
    const r = probeCli(['fail-to-pass', '--root', dir, '--runner', 'node-test', '--base', base, '--json', out, ...args]);
    return { ...r, json: existsSync(out) ? readJson(out) : null };
  };
  const proven = f2p(['--test', 'strong.test.ts', '--name', 'late fee for 30 days']);
  assert.equal(proven.status, 0, proven.stderr);
  assert.equal(proven.json.verdict, 'FAIL_TO_PASS_PROVEN');
  assert.deepEqual(proven.json.reverted, ['billing.ts']);
  const weak = f2p(['--test', 'weak.test.ts']);
  assert.equal(weak.status, 1);
  assert.equal(weak.json.verdict, 'PASSES_WITHOUT_CHANGE');
  // A test of a new export: on the base code the import itself fails, which proves nothing about behavior.
  writeFileSync(join(dir, 'billing.ts'), `${original}\nexport function rounding(cents: number): number {\n  return Math.round(cents);\n}\n`);
  writeFileSync(join(dir, 'new.test.ts'), "import { it } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { rounding } from './billing.ts';\nit('rounds', () => assert.equal(rounding(1.4), 1));\n");
  const wrong = f2p(['--test', 'new.test.ts']);
  assert.equal(wrong.status, 1);
  assert.equal(wrong.json.verdict, 'RED_FOR_WRONG_REASON:KILLED_WRONG_REASON');
  writeFileSync(join(dir, 'billing.ts'), original);
  writeFileSync(join(dir, 'fresh.ts'), 'export const fresh = (): number => 1;\n');
  writeFileSync(join(dir, 'fresh.test.ts'), "import { it } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { fresh } from './fresh.ts';\nit('fresh', () => assert.equal(fresh(), 1));\n");
  const unprovable = f2p(['--test', 'fresh.test.ts', '--sources', 'fresh.ts']);
  assert.equal(unprovable.json.verdict, 'UNPROVABLE_BY_REVERT');
  assert.equal(readFileSync(join(dir, 'billing.ts'), 'utf8'), original);
});

test('refactor: the strong spec stays green; the change-detector spec is caught (rule A2)', { skip }, () => {
  const dir = project('node', 'refactor');
  const good = probeCli(['refactor', '--root', dir, '--runner', 'node-test', '--test', 'strong.test.ts', '--file', 'billing.ts', '--quiet']);
  assert.equal(good.status, 0, `${good.stdout}\n${good.stderr}`);
  assert.doesNotMatch(good.stdout, /CHANGE_DETECTOR /);
  const out = join(tmpDir('refout'), 'r.json');
  const bad = probeCli(['refactor', '--root', dir, '--runner', 'node-test', '--test', 'detector.test.ts', '--file', 'billing.ts', '--quiet', '--json', out]);
  assert.equal(bad.status, 1);
  const j = readJson(out);
  const detected = j.refactors.filter((x) => x.verdict === 'CHANGE_DETECTOR').map((x) => `${x.transform}@${x.line}`).sort();
  assert.deepEqual(detected, ['LOG_TEXT@53', 'REORDER_KEYS@63', 'RENAME_PRIVATE@94'].sort());
  assert.deepEqual(j.summary.changeDetectorTests.sort(), [
    'billing detector logs the exact text', 'billing detector summary serializes exactly', 'billing detector uses the private cents helper',
  ]);
  assert.equal(j.refactors.find((x) => x.transform === 'RENAME_PRIVATE' && x.line === 94).reason, 'runtime');
  assert.equal(readFileSync(join(dir, 'billing.ts'), 'utf8'), original);
});

test('crash: SIGKILL of the probe mid-mutant; a second probe is refused (4); recover restores and kills the runner group', { skip: skip || (!posix && 'POSIX signals') }, async () => {
  const dir = project('node', 'crash');
  const state = stateDir();
  writeFileSync(join(dir, 'billing.snapshot'), original);
  const pids = join(dir, 'pids.json');
  const cmd = `node "${join(fixturesDir, 'runners', 'fake-runner.mjs')}" {report} billing.ts billing.snapshot pids.json hang`;
  const child = probeSpawn(['probe', '--root', dir, '--runner', 'cmd', '--cmd', cmd, '--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36'], { state });
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += c));
  assert.ok(await waitFor(() => existsSync(pids), 60_000), `runner never hung on a mutant: ${stderr}`);
  const { runner, grandchild } = JSON.parse(readFileSync(pids, 'utf8'));
  const second = probeCli(['probe', '--root', dir, '--runner', 'cmd', '--cmd', cmd, '--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36'], { state });
  assert.equal(second.status, 4, second.stderr);
  assert.match(second.stderr, /holds/);
  child.kill('SIGKILL');
  await new Promise((r) => child.on('exit', r));
  assert.ok(readFileSync(join(dir, 'billing.ts'), 'utf8').includes(MARKER), 'the crash left the mutant in place');
  assert.ok(alive(grandchild), 'the orphaned runner group is still running');
  const rec = probeCli(['recover', '--root', dir], { state });
  assert.equal(rec.status, 0, rec.stderr);
  assert.equal(JSON.parse(rec.stdout).killedRunner, runner);
  assert.equal(sha(readFileSync(join(dir, 'billing.ts'), 'utf8')), sha(original));
  assert.ok(await waitFor(() => !alive(grandchild) && !alive(runner), 5000), 'runner group still alive after recover');
});

test('a concurrent edit during a mutant run: the mutant is undone, the edit kept, exit 4', { skip }, () => {
  const dir = project('node', 'edit');
  writeFileSync(join(dir, 'billing.snapshot'), original);
  const cmd = `node "${join(fixturesDir, 'runners', 'fake-runner.mjs')}" {report} billing.ts billing.snapshot pids.json edit`;
  const r = probeCli(['probe', '--root', dir, '--runner', 'cmd', '--cmd', cmd, '--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36']);
  assert.equal(r.status, 4, r.stderr);
  assert.match(r.stderr, /edited during the probe/);
  assert.equal(readFileSync(join(dir, 'billing.ts'), 'utf8'), `${original}// edited by someone else\n`);
});

test('a leftover marker without a journal stops the probe (4)', { skip }, () => {
  const dir = project('node', 'marker');
  writeFileSync(join(dir, 'billing.ts'), `${original}\n${MARKER}\n`);
  const r = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36']);
  assert.equal(r.status, 4);
  assert.match(r.stderr, /marker/);
});

test('baseline red: exit 3, nothing is mutated, and the --json file holds the error and the baseline', { skip }, () => {
  const dir = project('node', 'red');
  writeFileSync(join(dir, 'red.test.ts'), "import { it } from 'node:test';\nimport assert from 'node:assert/strict';\nit('red', () => assert.equal(1, 2));\n");
  const r = probe(dir, ['--test', 'red.test.ts', '--file', 'billing.ts', '--lines', '36']);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /baseline is not green/);
  assert.equal(r.json.exitCode, 3);
  assert.match(r.json.error, /baseline is not green/);
  assert.equal(r.json.baseline.verdict, 'KILLED');
  unchanged(dir);
});

test('baseline: one retry when the red run shows an I/O or cache write error; a plain red is not retried', { skip }, () => {
  const runner = join(fixturesDir, 'runners', 'flaky-runner.mjs');
  const dir = project('node', 'flaky');
  const io = probe(dir, ['--runner', 'cmd', '--cmd', `node "${runner}" {report} "${join(dir, 'io.flag')}" io`, '--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36', '--ops', 'BOUNDARY']);
  assert.equal(io.status, 1, io.stderr);
  assert.match(io.stderr, /retrying the baseline once/);
  assert.equal(io.json.summary.counts.SURVIVED, 1);
  const red = probe(dir, ['--runner', 'cmd', '--cmd', `node "${runner}" {report} "${join(dir, 'red.flag')}" red`, '--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36', '--ops', 'BOUNDARY']);
  assert.equal(red.status, 3);
  assert.doesNotMatch(red.stderr, /retrying/);
  unchanged(dir);
});

test('an explicit target no selected test executes: exit 1, targetNotCovered, even with zero survivors', { skip }, () => {
  const dir = project('node', 'notcov');
  const r = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--function', 'countdown']);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.json.mutants.length > 0 && r.json.mutants.every((m) => m.verdict === 'NO_COVERAGE'));
  assert.equal(r.json.summary.unproven, 0);
  assert.equal(r.json.summary.targetNotCovered, true);
  assert.match(r.json.summary.why, /no selected test executes the target/);
  assert.match(r.stdout, /no selected test executes the target/);
  const lines = probe(dir, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '76-82']);
  assert.equal(lines.status, 1);
  assert.equal(lines.json.summary.targetNotCovered, true);
  const covered = probe(dir, ['--test', 'strong.test.ts', '--file', 'billing.ts', '--function', 'isOverdue']);
  assert.equal(covered.json.summary.targetNotCovered, false);
  assert.equal(covered.status, 0);
});

test('a snapshot-only kill is KILLED_SNAPSHOT: not credited, exit 1 (rule A10)', { skip }, () => {
  const dir = project('node', 'snap');
  writeFileSync(join(dir, 'snap.test.ts'), [
    "import { it } from 'node:test';",
    "import { BillingService } from './billing.ts';",
    'const service = new BillingService({ find: async () => [], save: async (i) => i }, { log: () => {} });',
    "it('late fee snapshot', (t) => { t.assert.snapshot(service.lateFee(1000, 10)); });",
    '',
  ].join('\n'));
  const seed = spawnSync(process.execPath, ['--test', '--test-update-snapshots', 'snap.test.ts'], { cwd: dir, encoding: 'utf8', env: cleanEnv() });
  assert.equal(seed.status, 0, seed.stdout + seed.stderr);
  const r = probe(dir, ['--test', 'snap.test.ts', '--file', 'billing.ts', '--function', 'lateFee', '--ops', 'EMPTY_BODY']);
  assert.equal(row(r.json, 'EMPTY_BODY', 35).verdict, 'KILLED_SNAPSHOT', JSON.stringify(row(r.json, 'EMPTY_BODY', 35)));
  assert.equal(r.json.summary.counts.KILLED_SNAPSHOT, 1);
  assert.equal(r.json.summary.unproven, 1);
  assert.equal(r.status, 1);
  unchanged(dir);
});

test('repo arid file: .test-quality/break-probe.json patterns are never mutated; audit still is', { skip }, () => {
  const dir = project('node', 'aridcfg');
  const before = probe(dir, ['--test', 'strong.test.ts', '--file', 'billing.ts', '--function', 'close', '--ops', 'REMOVE_CALL']);
  assert.ok(row(before.json, 'REMOVE_CALL', 87), 'repo.save is mutated without the file');
  mkdirSync(join(dir, '.test-quality'));
  writeFileSync(join(dir, '.test-quality', 'break-probe.json'), JSON.stringify({ arid: ['\\.repo\\.save\\('] }));
  const after = probe(dir, ['--test', 'strong.test.ts', '--file', 'billing.ts', '--function', 'close', '--ops', 'REMOVE_CALL']);
  assert.equal(row(after.json, 'REMOVE_CALL', 87), undefined);
  assert.ok(row(after.json, 'REMOVE_CALL', 86), 'audit.log is not arid');
  assert.match(after.json.aridConfig, /break-probe\.json$/);
});

test('refuses a main checkout (exit 2) before touching anything', { skip }, () => {
  const parent = join(tmpDir('mainco'), 'bidchex-repos');
  mkdirSync(parent, { recursive: true });
  const dir = project('node', 'mainco-src');
  const main = join(parent, 'bidchex-backend');
  git(parent, 'init', '-q', main);
  for (const f of ['billing.ts', 'weak.test.ts', 'tsconfig.json']) writeFileSync(join(main, f), readFileSync(join(dir, f)));
  const r = probe(main, ['--test', 'weak.test.ts', '--file', 'billing.ts', '--lines', '36']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /main checkout/);
});

test('ng adapter: report parsed from stdout after build noise; no name filter, the name is applied to the JSON', { skip }, () => {
  const dir = project('node', 'ng');
  const out = join(tmpDir('ngout'), 'r.json');
  const r = probeCli(['probe', '--root', dir, '--runner', 'ng', '--ng-bin', join(fixturesDir, 'runners', 'fake-ng.mjs'), '--test', 'strong.test.ts',
    '--name', 'late fee for 30 days', '--file', 'billing.ts', '--lines', '36-37', '--ops', 'BOUNDARY', '--quiet', '--json', out], { env: { BP_NODE_TEST_REPORTER: reporterPath } });
  const j = readJson(out);
  assert.deepEqual(j.baseline.tests, ['billing strong late fee for 30 days on 1000 cents is 100']);
  assert.equal(j.gate, false);
  assert.equal(row(j, 'BOUNDARY', 37).verdict, 'KILLED');
  assert.equal(row(j, 'BOUNDARY', 36).verdict, 'SURVIVED');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no coverage gate/);
});

test('cmd adapter: {test} and {report} placeholders with a report file', { skip }, () => {
  const dir = project('node', 'cmd');
  const cmd = `node --test --test-reporter="${reporterPath}" --test-reporter-destination={report} {test}`;
  const r = probe(dir, ['--runner', 'cmd', '--cmd', cmd, '--test', 'strong.test.ts', '--file', 'billing.ts', '--function', 'isOverdue']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.json.mutants.length >= 2);
  assert.ok(r.json.mutants.every((m) => m.verdict === 'KILLED'));
});
