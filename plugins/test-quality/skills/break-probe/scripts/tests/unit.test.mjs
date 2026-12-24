// Pure logic, safety and the node:test reporter. Needs neither typescript nor jest: runs in CI on Node 20 and 22.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from '../break-probe.mjs';
import { spawnGroup } from '../lib/process-group.mjs';
import { buildRun, splitCommand } from '../lib/runners.mjs';
import { MARKER, Slot, Stop, acquireLock, assertDbIsolated, assertNotMainCheckout, diffPatch, journalPath, lockPath, recover, sha, surgicalUndo } from '../lib/safety.mjs';
import { ioFlake } from '../lib/runners.mjs';
import { aridFrom, loadRepoConfig } from '../lib/repo-config.mjs';
import { ARID_DEFAULT } from '../lib/mutants.mjs';
import { parseLines, parseUnifiedZero, v8CountAt } from '../lib/targets.mjs';
import { classifyFailure, credited, reportFromStdout, verdictOf } from '../lib/verdicts.mjs';
import { alive, cleanEnv, posix, probeCli, reporterPath, scriptsDir, stateDir, tmpDir, waitFor } from './helpers.mjs';

// ---------------------------------------------------------------- classification

test('classifyFailure: Jest matcherResult, Jest rejects text, Vitest chai, Vitest rejects frame, node:assert', () => {
  assert.equal(classifyFailure({ failureMessages: ['Error: x'], failureDetails: [{ matcherResult: { pass: false } }] }), 'assertion');
  assert.equal(classifyFailure({ failureMessages: ['Error: expect(received).rejects.toThrow()\n\nReceived promise resolved instead of rejected'] }), 'assertion');
  assert.equal(classifyFailure({ failureMessages: ['AssertionError: expected 1 to be 2 // Object.is equality'] }), 'assertion');
  // Vitest 3: a `.rejects` failure reads like a plain Error; only its frames show the assertion library.
  const vitestRejects = 'Error: promise resolved "1" instead of rejecting\n    at _Assertion.__VITEST_REJECTS__ (/x/node_modules/@vitest/expect/dist/index.js:1:1)';
  assert.equal(classifyFailure({ failureMessages: [vitestRejects] }), 'assertion');
  const framesOnly = 'Error: something\n    at Proxy.<anonymous> (/r/node_modules/@vitest/expect/dist/index.js:9:9)';
  assert.equal(classifyFailure({ failureMessages: [framesOnly] }), 'assertion');
  assert.equal(classifyFailure({ failureMessages: ['AssertionError [ERR_ASSERTION]: Expected values to be strictly equal'] }), 'assertion');
});

test('classifyFailure: production throw is runtime; timeouts and compile errors are separate', () => {
  assert.equal(classifyFailure({ failureMessages: ["TypeError: Cannot read properties of undefined (reading 'x')\n    at Svc.run (/repo/src/svc.ts:3:1)"] }), 'runtime');
  assert.equal(classifyFailure({ failureMessages: ['Error: thrown: "Exceeded timeout of 5000 ms for a test.'] }), 'timeout');
  assert.equal(classifyFailure({ failureMessages: ['Error: Test timed out in 5000ms.'] }), 'timeout');
  assert.equal(classifyFailure({ failureMessages: ['Error: test timed out after 50ms'] }), 'timeout');
  assert.equal(classifyFailure({ failureMessages: ["src/a.ts:1:1 - error TS2305: Module has no exported member 'x'"] }), 'compile');
  assert.equal(classifyFailure({ failureMessages: ["SyntaxError: The requested module './a.ts' does not provide an export named 'x'"] }), 'compile');
});

test('classifyFailure: an assertion frame quoted after "Caused by" does not count', () => {
  const message = 'Error: boom\n    at Svc.run (/repo/src/svc.ts:3:1)\n  Caused by: x\n    at node_modules/expect/build/index.js';
  assert.equal(classifyFailure({ failureMessages: [message] }), 'runtime');
});

const report = (suites) => ({ json: { testResults: suites }, timedOut: false, status: 1, stderr: '' });
const passed = (fullName) => ({ fullName, status: 'passed', failureMessages: [] });
const failed = (fullName, msg, details = []) => ({ fullName, status: 'failed', failureMessages: [msg], failureDetails: details });

test('verdictOf: every verdict class a run can produce', () => {
  assert.equal(verdictOf(report([{ assertionResults: [passed('a'), passed('b')] }])).verdict, 'SURVIVED');
  const killed = verdictOf(report([{ assertionResults: [failed('a', 'TypeError: x'), failed('b', 'AssertionError: expected 1 to be 2')] }]));
  assert.equal(killed.verdict, 'KILLED');
  assert.deepEqual(killed.killers, ['b']);
  assert.deepEqual(killed.failing, ['a', 'b']);
  assert.equal(verdictOf(report([{ assertionResults: [failed('a', 'TypeError: x')] }])).verdict, 'KILLED_RUNTIME');
  assert.equal(verdictOf(report([{ assertionResults: [failed('a', 'Error: Test timed out in 5000ms.')] }])).verdict, 'TIMEOUT');
  assert.equal(verdictOf({ ...report([]), timedOut: true }).verdict, 'TIMEOUT');
  assert.equal(verdictOf(report([{ assertionResults: [failed('a', 'error TS2322: nope')] }])).verdict, 'KILLED_WRONG_REASON');
  assert.equal(verdictOf(report([{ assertionResults: [{ fullName: 'a', status: 'pending' }] }])).verdict, 'KILLED_WRONG_REASON');
  assert.equal(verdictOf({ json: null, timedOut: false, status: 1, stderr: 'Application bundle generation failed' }).verdict, 'KILLED_WRONG_REASON');
});

test('verdictOf: Jest 30 "Test suite failed to run" lives in message, with no testExecError key', () => {
  const jest30 = {
    name: '/r/src/a.spec.ts',
    status: 'failed',
    message: "  ● Test suite failed to run\n\n    src/a.ts:3:7 - error TS6133: 'x' is declared but its value is never read.",
    assertionResults: [],
  };
  const v = verdictOf(report([jest30]));
  assert.equal(v.verdict, 'KILLED_WRONG_REASON');
  assert.match(v.why, /suite failed to run: .*TS6133/);
});

test('verdictOf: the name filter ignores failures of tests that were not asked about', () => {
  const run = report([{ assertionResults: [passed('target test'), failed('other test', 'AssertionError: no')] }]);
  assert.equal(verdictOf(run, /target/).verdict, 'SURVIVED');
  assert.equal(verdictOf(run, /nothing matches/).verdict, 'KILLED_WRONG_REASON');
});

test('credited: KILLED_RUNTIME counts unless --strict; KILLED_SNAPSHOT never counts (rule A10)', () => {
  assert.equal(credited('KILLED', true), true);
  assert.equal(credited('KILLED_RUNTIME', false), true);
  assert.equal(credited('KILLED_RUNTIME', true), false);
  for (const v of ['SURVIVED', 'TIMEOUT', 'KILLED_WRONG_REASON', 'NO_COVERAGE', 'INVALID', 'KILLED_SNAPSHOT']) assert.equal(credited(v, false), false);
  assert.equal(credited('KILLED_SNAPSHOT', true), false);
});

test('classifyFailure: snapshot mismatches (Jest, Jest inline, node:test, Vitest) are "snapshot", not an assertion', () => {
  const jest = 'Error: expect(received).toMatchSnapshot()\n\nSnapshot name: `snap 1`\n\n- Snapshot  - 1\n+ Received  + 1';
  assert.equal(classifyFailure({ failureMessages: [jest], failureDetails: [{ matcherResult: { name: 'toMatchSnapshot', pass: false } }] }), 'snapshot');
  const inline = 'Error: expect(received).toMatchInlineSnapshot(snapshot)\n\nSnapshot name: `inl 1`';
  assert.equal(classifyFailure({ failureMessages: [inline], failureDetails: [{ matcherResult: { name: 'toMatchInlineSnapshot', pass: false } }] }), 'snapshot');
  assert.equal(classifyFailure({ failureMessages: ['Error: expect(received).toThrowErrorMatchingInlineSnapshot(snapshot)'] }), 'snapshot');
  const node = "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n+ actual - expected\n\n    at TestContext.snapshotAssertion (node:internal/test_runner/snapshot:206:9)\n    at assert.<computed> [as snapshot] (node:internal/test_runner/test:320:18)";
  assert.equal(classifyFailure({ failureMessages: [node], failureDetails: [{ matcherResult: { name: 'strictEqual', pass: false } }] }), 'snapshot');
  assert.equal(classifyFailure({ failureMessages: ['Error: Snapshot `x > y 1` mismatched\n    at /r/node_modules/@vitest/snapshot/dist/index.js:1:1'] }), 'snapshot');
  // A project helper with the standard matcher name, built on node:assert (the failing frame names it).
  const diff = Array.from({ length: 12 }, (_, i) => `+   "line${i}": ${i},`).join('\n');
  const helper = `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n+ actual - expected\n\n${diff}\n\n    at toMatchSnapshot (file:///r/tests/_snapshot.ts:16:10)\n    at TestContext.<anonymous> (file:///r/tests/a.test.ts:7:5)`;
  assert.equal(classifyFailure({ failureMessages: [helper], failureDetails: [{ matcherResult: { name: 'strictEqual', pass: false } }] }), 'snapshot');
  // A plain assertion that merely mentions the word is still an assertion.
  assert.equal(classifyFailure({ failureMessages: ['AssertionError: expected "snapshot" to be "x"'] }), 'assertion');
});

test('verdictOf: a kill whose only failing assertions are snapshot mismatches is KILLED_SNAPSHOT', () => {
  const snap = (name) => failed(name, 'Error: expect(received).toMatchSnapshot()', [{ matcherResult: { name: 'toMatchSnapshot', pass: false } }]);
  const only = verdictOf(report([{ assertionResults: [snap('a'), passed('b')] }]));
  assert.equal(only.verdict, 'KILLED_SNAPSHOT');
  assert.deepEqual(only.killers, ['a']);
  const mixed = verdictOf(report([{ assertionResults: [snap('a'), failed('b', 'AssertionError: expected 1 to be 2')] }]));
  assert.equal(mixed.verdict, 'KILLED', 'a real assertion elsewhere wins');
  assert.deepEqual(mixed.killers, ['b']);
});

test('reportFromStdout: the last JSON report after Angular build noise', () => {
  const stdout = ['Initial chunk files', '{ not json }', 'Application bundle generation complete.', '{"testResults":[{"name":"spec-a.js","assertionResults":[]}]}', ''].join('\n');
  assert.equal(reportFromStdout(stdout).testResults[0].name, 'spec-a.js');
  assert.equal(reportFromStdout('no report here\n{ broken'), null);
});

// ---------------------------------------------------------------- targets and arguments

test('parseLines and parseUnifiedZero', () => {
  assert.deepEqual([...parseLines('3-5,9')], [3, 4, 5, 9]);
  assert.throws(() => parseLines('9-3'), Stop);
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts',
    '@@ -10,0 +11,2 @@', '+x', '+y', '@@ -20 +22 @@', '-a', '+b', '@@ -30,3 +33,0 @@', '-gone',
    'diff --git a/src/gone.ts b/src/gone.ts', '--- a/src/gone.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@',
  ].join('\n');
  const hunks = parseUnifiedZero(diff);
  assert.deepEqual([...hunks.keys()], ['src/a.ts']);
  assert.deepEqual([...hunks.get('src/a.ts')], [11, 12, 22]);
});

test('v8CountAt: the innermost range decides (an unexecuted function inside an executed module)', () => {
  const ranges = [{ start: 0, end: 300, count: 1 }, { start: 100, end: 140, count: 0 }, { start: 7, end: 93, count: 2 }, { start: 75, end: 92, count: 0 }];
  assert.equal(v8CountAt(ranges, 10), 2);
  assert.equal(v8CountAt(ranges, 80), 0);
  assert.equal(v8CountAt(ranges, 120), 0);
  assert.equal(v8CountAt(ranges, 200), 1);
  assert.equal(v8CountAt(ranges, 999), 0);
});

test('parseArgs: lists, aliases, kebab operator names and errors', () => {
  const o = parseArgs(['probe', '--root', '/r', '--test', 'a.spec.ts', 'b.spec.ts', '--operators=empty-body', '--ops', 'BOUNDARY,remove_throw', '--strict']);
  assert.deepEqual(o.test, ['a.spec.ts', 'b.spec.ts']);
  assert.deepEqual([...o.ops].sort(), ['BOUNDARY', 'EMPTY_BODY', 'REMOVE_THROW']);
  assert.equal(o.strict, true);
  assert.throws(() => parseArgs(['probe', '--nope']), (e) => e instanceof Stop && e.code === 2);
  assert.throws(() => parseArgs(['probe', '--ops', 'FLIP']), (e) => e instanceof Stop && e.code === 2);
  assert.deepEqual(parseArgs(['refactor', '--transforms', 'rename-local']).transforms, ['RENAME_LOCAL']);
});

test('splitCommand and the cmd adapter placeholders', () => {
  assert.deepEqual(splitCommand(`node "a b.mjs" --x='1 2' {test}`), ['node', 'a b.mjs', '--x=1 2', '{test}']);
  const o = { root: '/r', test: ['src/a.spec.ts'], name: 'late fee', runnerName: 'cmd', cmd: 'node run.mjs --include={test} --out={report} -t {name}', report: 'file' };
  const plan = buildRun(o, { work: '/w' });
  assert.equal(plan.argv[0], process.execPath);
  assert.deepEqual(plan.argv.slice(1), ['run.mjs', '--include=src/a.spec.ts', `--out=${join('/w', 'report.json')}`, '-t', 'late fee']);
  assert.equal(plan.env.NODE_TEST_CONTEXT, undefined);
});

test('jest adapter: a per-probe cache directory when the probe gives one', () => {
  const base = { root: '/r', test: ['src/a.spec.ts'], runnerName: 'jest', jestBin: '/j/jest.js' };
  assert.ok(buildRun({ ...base, jestCacheDir: '/c/jest' }, { work: '/w' }).argv.includes('--cacheDirectory=/c/jest'));
  assert.ok(!buildRun(base, { work: '/w' }).argv.some((a) => a.startsWith('--cacheDirectory')));
});

test('ioFlake: an I/O or cache write error in the runner output, and nothing else', () => {
  assert.ok(ioFlake({ stderr: "ENOENT: no such file or directory, open '/tmp/jest_rs/haste-map-x'" }));
  assert.ok(ioFlake({ stderr: '', json: { testResults: [{ message: 'UNKNOWN: unknown error, write', assertionResults: [] }] } }));
  assert.ok(ioFlake({ stderr: '', json: { testResults: [{ assertionResults: [{ failureMessages: ["EACCES: permission denied, mkdir '/c/jest/x'"] }] }] } }));
  assert.ok(!ioFlake({ stderr: 'AssertionError: expected 1 to be 2' }));
  assert.ok(!ioFlake({ stderr: 'TypeError: Cannot read properties of undefined (reading ENOENT)' }));
});

test('cmd adapter: the documented voice-live form runs through sh -c with the placeholders filled', () => {
  const o = { root: '/r', test: ['dist/a.spec.js'], runnerName: 'cmd', cmd: "sh -c 'npm run build && node --test --test-reporter=/p/rep.mjs --test-reporter-destination={report} {test}'" };
  const plan = buildRun(o, { work: '/w' });
  assert.deepEqual(plan.argv, ['sh', '-c', `npm run build && node --test --test-reporter=/p/rep.mjs --test-reporter-destination=${join('/w', 'report.json')} dist/a.spec.js`]);
});

test('runner adapters: jest, vitest, ng and node-test argv', () => {
  const base = { root: '/r', test: ['src/a.spec.ts'], name: 'x' };
  const jest = buildRun({ ...base, runnerName: 'jest', jestBin: '/j/jest.js', config: 'jest.unit.config.cjs' }, { work: '/w', coverageFiles: ['/r/src/a.ts'] });
  assert.ok(jest.argv.includes('--runTestsByPath') && jest.argv.includes('--coverageThreshold={}') && jest.argv.includes('--collectCoverageFrom=**/a.ts'));
  assert.deepEqual(jest.argv.slice(-2), ['-t', 'x']);
  const vitest = buildRun({ ...base, runnerName: 'vitest', vitestBin: '/v/vitest.mjs' }, { work: '/w' });
  assert.ok(vitest.argv.includes('run') && vitest.argv.includes('--reporter=json'));
  const ng = buildRun({ ...base, runnerName: 'ng', ngBin: '/n/ng.js' }, { work: '/w' });
  assert.equal(ng.report, 'stdout');
  assert.ok(ng.argv.includes('--include=src/a.spec.ts') && !ng.argv.includes('-t'), 'ng has no name filter');
  const node = buildRun({ ...base, runnerName: 'node-test' }, { work: '/w', coverageFiles: ['/r/src/a.ts'] });
  assert.ok(node.argv.includes('--test') && node.argv.includes('--test-name-pattern=x'));
  assert.equal(node.env.NODE_V8_COVERAGE, join('/w', 'v8'));
});

// ---------------------------------------------------------------- safety

test('diffPatch + surgicalUndo: undo our snippet, keep a concurrent edit elsewhere', () => {
  const original = 'a\nif (x < 1) y();\nb\n';
  const mutant = 'a\nif (x <= 1) y();\nb\n';
  const patch = diffPatch(original, mutant);
  assert.deepEqual(patch, { original: 'if (x < 1) y();', mutant: 'if (x <= 1) y();' });
  assert.equal(surgicalUndo(`${mutant}c // someone else\n`, [patch]), `${original}c // someone else\n`);
  assert.equal(surgicalUndo('nothing here', [patch]), null);
  assert.equal(surgicalUndo('if (x <= 1) y();\nif (x <= 1) y();', [patch]), null);
});

test('lock: a second holder is refused with exit code 4, a stale lock is taken over', () => {
  process.env.BREAK_PROBE_STATE_DIR = stateDir();
  const root = tmpDir('lock');
  const release = acquireLock(root);
  assert.equal(readFileSync(lockPath(root), 'utf8'), String(process.pid));
  release();
  assert.ok(!existsSync(lockPath(root)), 'released');
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    writeFileSync(lockPath(root), String(holder.pid));
    assert.throws(() => acquireLock(root), (e) => e instanceof Stop && e.code === 4);
  } finally {
    holder.kill('SIGKILL');
  }
  writeFileSync(lockPath(root), '999999999');
  const again = acquireLock(root);
  assert.equal(readFileSync(lockPath(root), 'utf8'), String(process.pid));
  again();
});

test('Slot: journal before write, byte-identical restore, marker refusal, concurrent edit stops with code 4', () => {
  process.env.BREAK_PROBE_STATE_DIR = stateDir();
  const root = tmpDir('slot');
  const file = join(root, 'a.ts');
  const original = 'export const a = 1;\r\n// crlf and unicode: é\r\n';
  writeFileSync(file, original);
  const slot = new Slot(root);
  const mutant = `${original.replace('1', '2')}\n${MARKER}\n`;
  slot.apply([{ file, text: mutant, patches: [diffPatch(original, mutant)] }]);
  assert.ok(existsSync(journalPath(root)), 'journal written');
  assert.equal(JSON.parse(readFileSync(journalPath(root), 'utf8')).files[0].originalSha, sha(original));
  slot.restore();
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.ok(!existsSync(journalPath(root)), 'journal removed');
  writeFileSync(file, `${original}${MARKER}\n`);
  assert.throws(() => slot.apply([{ file, text: 'x' }]), (e) => e instanceof Stop && e.code === 4);
  writeFileSync(file, original);
  slot.apply([{ file, text: mutant, patches: [diffPatch(original, mutant)] }]);
  writeFileSync(file, `${readFileSync(file, 'utf8')}// someone else\n`);
  assert.throws(() => slot.restore(), (e) => e instanceof Stop && e.code === 4);
  assert.ok(!readFileSync(file, 'utf8').includes('= 2'), 'our mutant was undone');
  assert.ok(readFileSync(file, 'utf8').includes('// someone else'), 'the other edit was kept');
});

test('recover: a process killed with SIGKILL mid-mutant leaves a journal; recover restores byte-identically', { skip: !posix && 'POSIX signals' }, async () => {
  const state = stateDir();
  const root = tmpDir('crash');
  const file = join(root, 'svc.ts');
  const original = 'export function f(): number {\n  return 1;\n}\n';
  writeFileSync(file, original);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { Slot } from ${JSON.stringify(join(scriptsDir, 'lib', 'safety.mjs'))};
    const slot = new Slot(${JSON.stringify(root)});
    slot.apply([{ file: ${JSON.stringify(file)}, text: 'mutated\\n/* break-probe-mutant */\\n' }]);
    console.log('applied');
    setInterval(() => {}, 1000);
  `], { env: cleanEnv({ BREAK_PROBE_STATE_DIR: state }), stdio: ['ignore', 'pipe', 'inherit'] });
  await waitFor(() => readFileSync(file, 'utf8').startsWith('mutated'));
  child.kill('SIGKILL');
  await new Promise((r) => child.on('exit', r));
  assert.ok(readFileSync(file, 'utf8').includes(MARKER), 'file left mutated by the crash');
  const r = probeCli(['recover', '--root', root], { state });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).restored, [file]);
  assert.equal(sha(readFileSync(file, 'utf8')), sha(original));
  process.env.BREAK_PROBE_STATE_DIR = state;
  assert.deepEqual(recover(root).restored, [], 'nothing left to recover');
});

test('assertNotMainCheckout: any .git directory is refused, with no override; a worktree (.git file) is allowed', () => {
  const saved = process.env.BREAK_PROBE_DENY_SEGMENTS;
  try {
    const parent = join(tmpDir('main'), 'bidchex-repos');
    const main = join(parent, 'bidchex-backend');
    mkdirSync(join(main, '.git'), { recursive: true });
    mkdirSync(join(main, 'src'), { recursive: true });
    assert.throws(() => assertNotMainCheckout(join(main, 'src')), (e) => e instanceof Stop && e.code === 2 && /main checkout/.test(e.message));
    const worktree = join(parent, 'ws-task');
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(worktree, '.git'), 'gitdir: /somewhere/.git/worktrees/ws-task\n');
    assert.doesNotThrow(() => assertNotMainCheckout(worktree));
    // Any checkout with a .git directory, wherever it lives, and the env var cannot switch that off.
    const other = tmpDir('other');
    mkdirSync(join(other, '.git'));
    assert.throws(() => assertNotMainCheckout(other), (e) => e instanceof Stop && e.code === 2);
    process.env.BREAK_PROBE_DENY_SEGMENTS = '';
    assert.throws(() => assertNotMainCheckout(other), (e) => e instanceof Stop && e.code === 2, 'no override');
    // A root that is no repo at all, but a mutated file inside a main checkout below it.
    const outer = tmpDir('outer');
    mkdirSync(join(outer, 'repo', '.git'), { recursive: true });
    assert.doesNotThrow(() => assertNotMainCheckout(outer));
    assert.throws(() => assertNotMainCheckout(outer, [join(outer, 'repo', 'a.ts')]), (e) => e instanceof Stop && e.code === 2);
    // The test hook only adds refusals.
    const plain = join(tmpDir('seg'), 'denied-here', 'x');
    mkdirSync(plain, { recursive: true });
    delete process.env.BREAK_PROBE_DENY_SEGMENTS;
    assert.doesNotThrow(() => assertNotMainCheckout(plain));
    process.env.BREAK_PROBE_DENY_SEGMENTS = 'denied-here';
    assert.throws(() => assertNotMainCheckout(plain), (e) => e instanceof Stop && e.code === 2);
  } finally {
    if (saved === undefined) delete process.env.BREAK_PROBE_DENY_SEGMENTS;
    else process.env.BREAK_PROBE_DENY_SEGMENTS = saved;
  }
});

test('assertDbIsolated: an integration or e2e config needs BREAK_PROBE_DB_OK=1 and a DB_NAME that is not the main bidchex', () => {
  const root = tmpDir('db');
  const refused = (o, env) => assert.throws(() => assertDbIsolated({ root, ...o }, env), (e) => e instanceof Stop && e.code === 4 && /integration or e2e/.test(e.message));
  assert.doesNotThrow(() => assertDbIsolated({ root, config: 'jest.unit.config.cjs' }, {}));
  assert.doesNotThrow(() => assertDbIsolated({ root }, {}));
  refused({ config: 'jest.integration.config.cjs' }, {});
  refused({ config: 'test/jest-e2e.json' }, { DB_NAME: 'bidchex_ws_task' });
  refused({ config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1' });
  refused({ config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1', DB_NAME: 'bidchex' });
  refused({ cmd: 'npm run test:integration -- {test}' }, {});
  assert.doesNotThrow(() => assertDbIsolated({ root, config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1', DB_NAME: 'bidchex_ws_task' }));
  // DB_NAME from the root's .env when the process has none; the process env wins.
  writeFileSync(join(root, '.env'), '# local\nDB_HOST=localhost\nDB_NAME="bidchex_ws_other"\n');
  assert.doesNotThrow(() => assertDbIsolated({ root, config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1' }));
  refused({ config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1', DB_NAME: 'bidchex' });
  writeFileSync(join(root, '.env'), 'DB_NAME=bidchex\n');
  refused({ config: 'jest.integration.config.cjs' }, { BREAK_PROBE_DB_OK: '1' });
});

test('repo config: .test-quality/break-probe.json arid patterns are merged with the defaults; a bad file is a setup error', () => {
  const root = tmpDir('cfg');
  assert.deepEqual(loadRepoConfig(root), { path: null, arid: [] });
  mkdirSync(join(root, '.test-quality'));
  writeFileSync(join(root, '.test-quality', 'break-probe.json'), JSON.stringify({ arid: ['\\bstatsd\\.', 'pino'] }));
  const cfg = loadRepoConfig(root);
  assert.equal(cfg.arid.length, 2);
  const re = aridFrom(ARID_DEFAULT, cfg.arid);
  assert.ok(re.test('this.statsd.increment(1)') && re.test('pino.info(x)') && re.test('console.log(1)'), 'defaults kept, repo patterns added');
  assert.ok(!re.test('this.repo.save(x)'));
  assert.equal(aridFrom(ARID_DEFAULT, []), ARID_DEFAULT);
  writeFileSync(join(root, '.test-quality', 'break-probe.json'), '{ "arid": ["(unclosed"] }');
  assert.throws(() => loadRepoConfig(root), (e) => e instanceof Stop && e.code === 2);
  writeFileSync(join(root, '.test-quality', 'break-probe.json'), '{ "arid": "not a list" }');
  assert.throws(() => loadRepoConfig(root), (e) => e instanceof Stop && e.code === 2);
  writeFileSync(join(root, '.test-quality', 'break-probe.json'), '{ nope');
  assert.throws(() => loadRepoConfig(root), (e) => e instanceof Stop && e.code === 2);
});

test('Slot: a failed journal write is retried once; a second failure stops before any file is written', () => {
  process.env.BREAK_PROBE_STATE_DIR = stateDir();
  const root = tmpDir('jr');
  const file = join(root, 'a.ts');
  writeFileSync(file, 'export const a = 1;\n');
  const slot = new Slot(root);
  let calls = 0;
  const real = slot.writeFile;
  slot.writeFile = (path, body) => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
    real(path, body);
  };
  slot.apply([{ file, text: 'export const a = 2;\n' }]);
  assert.equal(calls, 2);
  assert.ok(existsSync(journalPath(root)));
  slot.restore();
  slot.writeFile = () => {
    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  };
  assert.throws(() => slot.apply([{ file, text: 'export const a = 3;\n' }]), (e) => e instanceof Stop && e.code === 4);
  assert.equal(readFileSync(file, 'utf8'), 'export const a = 1;\n', 'no write without a journal');
});

// ---------------------------------------------------------------- process group

test('spawnGroup: a timeout kills the whole process group, grandchildren included', { skip: !posix && 'process groups are POSIX' }, async () => {
  const dir = tmpDir('pg');
  const pidFile = join(dir, 'pids.json');
  const program = `
    const { spawn } = require('node:child_process');
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ g: g.pid }));
    setInterval(() => {}, 1000);`;
  const run = await spawnGroup([process.execPath, '-e', program], { cwd: dir, env: cleanEnv(), timeoutMs: 1500 });
  assert.equal(run.timedOut, true);
  const { g } = JSON.parse(readFileSync(pidFile, 'utf8'));
  assert.ok(await waitFor(() => !alive(g), 5000), `grandchild ${g} still alive`);
});

test('spawnGroup: stragglers are killed after the leader exits; the env carries a run marker', { skip: !posix && 'process groups are POSIX' }, async () => {
  const dir = tmpDir('pg2');
  const pidFile = join(dir, 'pids.json');
  const program = `
    const { spawn } = require('node:child_process');
    const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify({ g: g.pid, marker: process.env.BREAK_PROBE_RUN }));
    process.exit(0);`;
  let seen = null;
  const run = await spawnGroup([process.execPath, '-e', program], { cwd: dir, env: cleanEnv(), timeoutMs: 20_000, onSpawn: (r) => (seen = r) });
  assert.equal(run.status, 0);
  const { g, marker } = JSON.parse(readFileSync(pidFile, 'utf8'));
  assert.equal(`BREAK_PROBE_RUN=${marker}`, seen.marker);
  assert.ok(await waitFor(() => !alive(g), 5000), `grandchild ${g} still alive`);
});

// ---------------------------------------------------------------- node:test reporter

test('node-test reporter: Jest-shaped results, full names, assertion vs runtime vs timeout, skipped as pending', () => {
  const dir = tmpDir('rep');
  writeFileSync(join(dir, 'lib.mjs'), 'export const double = (x) => x * 2;\n');
  writeFileSync(join(dir, 'a.test.mjs'), `
    import { describe, it } from 'node:test';
    import assert from 'node:assert/strict';
    import { double } from './lib.mjs';
    describe('math', () => {
      it('doubles', () => assert.equal(double(2), 4));
      it('is wrong', () => assert.equal(double(2), 5));
      it('crashes', () => { null.x; });
      it('hangs', { timeout: 50 }, () => new Promise((r) => setTimeout(r, 2000)));
      it.skip('skipped', () => {});
    });
  `);
  writeFileSync(join(dir, 'broken.test.mjs'), "import { nope } from './lib.mjs';\nnope();\n");
  const out = join(dir, 'report.json');
  spawnSync(process.execPath, ['--test', `--test-reporter=${reporterPath}`, `--test-reporter-destination=${out}`, 'a.test.mjs', 'broken.test.mjs'], { cwd: dir, env: cleanEnv() });
  const json = JSON.parse(readFileSync(out, 'utf8'));
  const a = json.testResults.find((s) => s.name.endsWith('a.test.mjs'));
  const byName = Object.fromEntries(a.assertionResults.map((r) => [r.fullName, r]));
  assert.equal(byName['math doubles'].status, 'passed');
  assert.equal(classifyFailure(byName['math is wrong']), 'assertion');
  assert.equal(classifyFailure(byName['math crashes']), 'runtime');
  assert.equal(classifyFailure(byName['math hangs']), 'timeout');
  assert.equal(byName['math skipped'].status, 'pending');
  const broken = json.testResults.find((s) => s.name.endsWith('broken.test.mjs'));
  assert.equal(broken.status, 'failed');
  assert.deepEqual(broken.assertionResults, []);
  assert.match(broken.message, /Test suite failed to run[\s\S]*does not provide an export named 'nope'/);
  assert.equal(verdictOf({ json: { testResults: [broken] }, timedOut: false }).verdict, 'KILLED_WRONG_REASON');
});

test('CLI: --help exits 0; a missing target is a setup error (2)', () => {
  const help = probeCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /fail-to-pass/);
  const root = tmpDir('cli');
  writeFileSync(join(root, 'a.test.mjs'), '');
  const r = probeCli(['probe', '--root', root, '--test', 'a.test.mjs', '--runner', 'node-test']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--file|typescript/);
});

test('CLI: the --json file is written on a setup error too, with the exit code and the error', () => {
  const root = tmpDir('cli-json');
  writeFileSync(join(root, 'a.test.mjs'), '');
  const out = join(tmpDir('cli-json-out'), 'r.json');
  const r = probeCli(['probe', '--root', root, '--test', 'a.test.mjs', '--runner', 'node-test', '--json', out]);
  assert.equal(r.status, 2);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.exitCode, 2);
  assert.equal(j.command, 'probe');
  assert.match(j.error, /--file|typescript/);
  const bad = join(tmpDir('cli-json-out'), 'bad.json');
  assert.equal(probeCli(['probe', '--nope', '--json', bad]).status, 2);
  assert.equal(JSON.parse(readFileSync(bad, 'utf8')).exitCode, 2, 'even when the arguments do not parse');
});

test('CLI: an integration config is refused with exit 4 before anything runs', () => {
  const root = tmpDir('cli-int');
  writeFileSync(join(root, 'a.spec.ts'), '');
  const r = probeCli(['probe', '--root', root, '--test', 'a.spec.ts', '--runner', 'jest', '--config', 'jest.integration.config.cjs', '--file', 'a.ts', '--lines', '1'], { env: { BREAK_PROBE_DB_OK: '', DB_NAME: '' } });
  assert.equal(r.status, 4, r.stderr);
  assert.match(r.stderr, /integration or e2e config/);
  assert.match(r.stderr, /BREAK_PROBE_DB_OK=1/);
});
