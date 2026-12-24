// node --test scripts/tests/   (set TS_MODULE to a typescript module directory; without it every test skips)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '..', 'hollow-scan.mjs');
const repo = path.join(here, 'fixtures', 'repo');
const tsModule = process.env.TS_MODULE && fs.existsSync(path.join(process.env.TS_MODULE, 'package.json')) ? process.env.TS_MODULE : null;
const skip = !tsModule && 'TS_MODULE not set';

const run = (args, env = {}) => {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd: repo, env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hollow-scan-'));

let cached = null;
function report() {
  if (cached) return cached;
  const out = path.join(tmp(), 'r.json');
  const res = run(['src', '--repo', '.', '--json', out, '--summary']);
  assert.equal(res.status, 0, res.stderr);
  cached = JSON.parse(fs.readFileSync(out, 'utf8'));
  return cached;
}
const byTitle = (suffix) => {
  const hits = report().tests.filter((t) => t.title.endsWith(suffix));
  assert.equal(hits.length, 1, `expected exactly one test titled ...${suffix}, got ${hits.length}`);
  return hits[0];
};
const expectClass = (title, cls, sub) => {
  const t = byTitle(title);
  assert.equal(t.class, cls, `${title}: class ${t.class}/${t.sub}\n${JSON.stringify(t.assertions, null, 1)}`);
  if (sub !== undefined) assert.equal(t.sub, sub, `${title}: sub ${t.sub}`);
  return t;
};
const flagsAt = (rule) => report().findings.filter((f) => f.rule === rule);

test('--help exits 0 and lists the classes', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /ECHO_ONLY/);
  assert.match(r.stdout, /GUARD_BYPASS/);
});

test('usage error exits 64', () => {
  assert.equal(run(['--nope']).status, 64);
  assert.equal(run([]).status, 64);
});

test('exits 3 when typescript cannot be resolved', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.spec.ts'), "it('x', () => {});\n");
  const r = spawnSync(process.execPath, [script, dir, '--repo', dir, '--ts', path.join(dir, 'missing')], { encoding: 'utf8', cwd: dir, env: { ...process.env, TS_MODULE: '', NODE_PATH: '' } });
  // a global typescript may still resolve from the script's own location; accept 0 then, but never a crash
  assert.ok([0, 3].includes(r.status), r.stderr);
});

test('exits 2 when no spec file is read', { skip }, () => {
  const dir = tmp();
  const r = run([dir, '--repo', dir, '--summary']);
  assert.equal(r.status, 2);
});

test('echo classes', { skip }, () => {
  const pt = expectClass('echo pass-through', 'ECHO_ONLY', 'passthrough');
  assert.ok(pt.flags.includes('PASSTHROUGH_SUT'));
  expectClass('echo with logic in the SUT', 'ECHO_ONLY', 'logic');
  expectClass('echo through a local helper that stubs its argument', 'ECHO_ONLY');
  expectClass('echo through a mock factory in another file', 'ECHO_ONLY');
  expectClass('echo through an imported factory that stubs its argument', 'ECHO_ONLY');
  expectClass('echo of a mocked error message', 'ECHO_ONLY');
  expectClass('vacuous negative on echoed value', 'ECHO_ONLY');
});

test('Vitest and RNTL adaptations', { skip }, () => {
  expectClass('vitest echo', 'ECHO_ONLY', 'passthrough');
  expectClass('vitest weak', 'WEAK_ONLY', 'existence');
  expectClass('decoy: http request is asserted', 'HAS_INDEPENDENT_ORACLE');
  expectClass('rntl render echo', 'ECHO_ONLY');
  expectClass('rntl implicit getBy', 'WEAK_ONLY', 'ui-presence');
  expectClass('rntl presence with toBeTruthy', 'WEAK_ONLY', 'ui-presence');
  expectClass('decoy: shows one state and hides the other', 'HAS_INDEPENDENT_ORACLE');
  expectClass('decoy: exact text content', 'HAS_INDEPENDENT_ORACLE');
});

test('independent oracles and decoys are not flagged as hollow', { skip }, () => {
  for (const t of [
    'independent literal',
    'selection among several mock values',
    'rejection type',
    'decoy: email adapter call is the contract',
    'decoy: input copied into the saved entity',
    'decoy: toBeDefined followed by a strong assertion',
    'decoy: local helper assertion function',
    'decoy: imported helper assertion function',
    'decoy: property test without literals',
    'decoy: exact user-facing message',
    'decoy: catch guarded by expect.assertions',
    'decoy: if and else both assert',
    'decoy: mailer call count is a published effect',
    'decoy: an adapter spec may mock its own SDK',
    'decoy: allow row stubs permission inside the test',
    'decoy: override outside a security spec is not flagged',
    'qty %i costs %i',
  ]) expectClass(t, 'HAS_INDEPENDENT_ORACLE');
});

test('calibration refinements (each fixed a false positive found by hand-checking)', { skip }, () => {
  for (const t of [
    'decoy: a value captured by the double is an observed effect',
    'decoy: state recorded by a hand-written fake',
    'decoy: a new field the SUT computed is not an echo',
    'decoy: compile-time type assertion',
    'decoy: ts-expect-error is the assertion',
    'decoy: throw is the assertion',
    'decoy: one of several mocked candidates is a selection',
    'decoy: text composed from mocked data is a value oracle',
    'decoy: the test drove the literal in, so it is not an echo',
  ]) expectClass(t, 'HAS_INDEPENDENT_ORACLE');
  const again = expectClass('decoy: the same call count asserted again means not called again', 'INTERACTION_ONLY', 'computed');
  assert.ok(!again.flags.includes('CALL_COUNT_NON_CONTRACT'));
  const once = expectClass('decoy: loads the order once (the count is the behavior)', 'INTERACTION_ONLY', 'computed');
  assert.ok(!once.flags.includes('CALL_COUNT_NON_CONTRACT'));
});

test('interaction sub-classes', { skip }, () => {
  expectClass('computed query arguments', 'INTERACTION_ONLY', 'computed');
  expectClass('negative interaction only', 'INTERACTION_ONLY', 'negative');
  const f = expectClass('forwarded interaction on a pass-through method', 'INTERACTION_ONLY', 'forwarded');
  assert.ok(f.flags.includes('PASSTHROUGH_SUT'));
  expectClass('forwarded interaction only', 'INTERACTION_ONLY', 'forwarded');
});

test('weak and inert classes', { skip }, () => {
  expectClass('weak only', 'WEAK_ONLY', 'existence');
  expectClass('bare toThrow', 'WEAK_ONLY');
  expectClass('empty in empty out', 'WEAK_ONLY');
  expectClass('positive toHaveBeenCalled only', 'WEAK_ONLY');
  const snap = expectClass('snapshot only', 'WEAK_ONLY', 'snapshot');
  assert.ok(snap.flags.includes('SNAPSHOT_ONLY'));
  expectClass('no assertion', 'INERT', 'none');
  expectClass('unawaited resolves', 'INERT', 'unawaited');
  expectClass('assertion only inside if', 'INERT', 'conditional');
  expectClass('assertion only in catch without expect.assertions', 'INERT', 'conditional');
});

test('flags fire on their positives', { skip }, () => {
  assert.ok(byTitle('stubs its own method').flags.includes('MOCKS_SUT'));
  assert.ok(flagsAt('MOCKS_SUT').some((f) => f.file.endsWith('pricing.service.spec.ts') && /module of the unit/.test(f.detail)));
  assert.ok(byTitle('expected value computed by production code').flags.includes('PROD_IN_EXPECT'));
  assert.equal(flagsAt('PRIVATE_ACCESS').filter((f) => f.test?.endsWith('reads a private member')).length, 2);
  assert.ok(byTitle('reads decorator metadata').flags.includes('REFLECTION'));
  assert.equal(flagsAt('KEY_ORDER_EQUALITY').filter((f) => !f.file.includes('/serial/')).length, 2);
  assert.ok(byTitle('call count on a query collaborator').flags.includes('CALL_COUNT_NON_CONTRACT'));
  const non = flagsAt('MOCK_NON_OWNED').map((f) => f.detail);
  assert.ok(non.includes('npm package stripe'));
  assert.ok(non.includes('npm package axios'));
  const guard = flagsAt('GUARD_BYPASS');
  assert.ok(guard.some((f) => f.file.endsWith('permissions.controller.spec.ts') && f.subject === true), 'overrideGuard of the subject guard');
  assert.ok(guard.some((f) => f.file.endsWith('permissions.controller.spec.ts') && /every test in scope/.test(f.detail)), 'blanket permission true in beforeEach');
});

test('flags stay quiet on their decoys', { skip }, () => {
  assert.ok(!byTitle('decoy: mailer call count is a published effect').flags.includes('CALL_COUNT_NON_CONTRACT'));
  assert.ok(!flagsAt('MOCK_NON_OWNED').some((f) => f.file.endsWith('stripe.adapter.spec.ts')), 'adapter spec may mock its SDK');
  assert.ok(!flagsAt('MOCK_NON_OWNED').some((f) => /vector-icons|money/.test(f.detail)), 'native-only modules and local modules are not non-owned');
  assert.ok(!flagsAt('GUARD_BYPASS').some((f) => f.file.endsWith('reports.controller.spec.ts')), 'not a security spec');
  assert.equal(flagsAt('GUARD_BYPASS').filter((f) => f.test?.endsWith('allow row stubs permission inside the test')).length, 0);
  assert.ok(!byTitle('decoy: property test without literals').flags.includes('PROD_IN_EXPECT'));
  assert.ok(!byTitle('echo pass-through').flags.includes('MOCKS_SUT'));
});

test('--only filters the listing, --fail-on sets the exit code', { skip }, () => {
  const only = run(['src', '--repo', '.', '--only', 'INERT']);
  assert.equal(only.status, 0);
  assert.match(only.stdout, /== INERT \(5\)/); // 5th: refund-notes 'a SUT method named assert*'
  assert.doesNotMatch(only.stdout, /== ECHO_ONLY/);
  assert.equal(run(['src/reports', '--repo', '.', '--summary', '--fail-on', 'ECHO_ONLY']).status, 0);
  assert.equal(run(['src', '--repo', '.', '--summary', '--fail-on', 'ECHO_ONLY']).status, 1);
  assert.equal(run(['src', '--repo', '.', '--summary', '--fail-on', 'ECHO_ONLY/passthrough']).status, 1);
  assert.equal(run(['src', '--repo', '.', '--summary', '--fail-on', 'GUARD_BYPASS']).status, 1);
});

test('report shape: every test has file, line, title, class and assertion kinds', { skip }, () => {
  const r = report();
  assert.equal(r.tool, 'hollow-scan');
  assert.equal(r.testsExamined, r.tests.length);
  for (const t of r.tests) {
    assert.ok(t.file && t.line > 0 && t.title && t.class);
    for (const a of t.assertions) assert.ok(a.kind && a.line > 0 && typeof a.text === 'string' && a.text.length <= 160);
  }
  const total = Object.values(r.summary).reduce((a, b) => a + b, 0);
  assert.equal(total, r.tests.length);
});

// ---------------------------------------------------------------- round-5 fixes (calibration eval findings)

const inFile = (frag) => report().tests.filter((t) => t.file.includes(frag));
const findingsIn = (rule, frag) => flagsAt(rule).filter((f) => f.file.includes(frag));

test('fix 1: tests declared inside for / for-of / forEach loops are counted and marked parametrized', { skip }, () => {
  const t = byTitle("a > 't' + x");
  assert.equal(t.parametrized, true);
  for (const title of ['for-of doubles ${input}', 'classic for ${i}', 'forEach doubles ${n}', 'each doubles %i']) {
    const hit = byTitle(title);
    assert.equal(hit.parametrized, true, title);
    assert.equal(hit.class, 'HAS_INDEPENDENT_ORACLE', `${title}: ${hit.class}`);
  }
  assert.equal(byTitle('plain test is not parametrized').parametrized, false);
  assert.equal(inFile('loops/doubler.spec.ts').length, 6);
});

test('fix 2: KEY_ORDER_EQUALITY catches a number-only JSON literal, not a JSON array', { skip }, () => {
  assert.ok(byTitle('number-only JSON literal depends on key order').flags.includes('KEY_ORDER_EQUALITY'));
  assert.ok(!byTitle('decoy: a JSON array literal has no key order').flags.includes('KEY_ORDER_EQUALITY'));
});

test('fix 3: PROD_IN_EXPECT fires when the expected value comes from the SUT module itself', { skip }, () => {
  assert.ok(byTitle('sut helper computes the expected value').flags.includes('PROD_IN_EXPECT'));
  assert.ok(byTitle('sut helper through an expected alias').flags.includes('PROD_IN_EXPECT'));
  assert.ok(!byTitle('decoy: metamorphic relation on the same function').flags.includes('PROD_IN_EXPECT'));
  assert.ok(!byTitle('decoy: literal expected value').flags.includes('PROD_IN_EXPECT'));
});

test('fix 4: SUT resolved from the imports when the spec is not named after its source', { skip }, () => {
  const priv = findingsIn('PRIVATE_ACCESS', 'specs/ledger-behaviour').filter((f) => f.test?.endsWith('reads the ledger private balance'));
  assert.equal(priv.length, 2);
  assert.ok(byTitle('stubs the ledger own method').flags.includes('MOCKS_SUT'));
  assert.ok(findingsIn('MOCKS_SUT', 'specs/ledger-mocked').some((f) => /module of the unit/.test(f.detail)));
  assert.equal(findingsIn('MOCKS_SUT', 'specs/ledger-collaborator').length, 0, 'a mocked collaborator is not the SUT');
  assert.deepEqual(byTitle('decoy: a collaborator helper used for the input').sut.sort(), ['post', 'total']);
});

test('fix 5: RETRY_MASK on jest.retryTimes and retry options', { skip }, () => {
  assert.ok(byTitle('retried by jest.retryTimes').flags.includes('RETRY_MASK'));
  assert.ok(byTitle('retried through the describe option').flags.includes('RETRY_MASK'));
  assert.ok(byTitle('retried through the it option').flags.includes('RETRY_MASK'));
  assert.ok(!byTitle('decoy: no retry option').flags.includes('RETRY_MASK'));
});

test('fix 5: STATUS_ONLY on success-status-only HTTP tests', { skip }, () => {
  assert.ok(byTitle('supertest status only').flags.includes('STATUS_ONLY'));
  assert.ok(byTitle('expect on res.status only').flags.includes('STATUS_ONLY'));
  for (const t of ['decoy: status and body', 'decoy: supertest status with a body', 'decoy: error status is the contract']) assert.ok(!byTitle(t).flags.includes('STATUS_ONLY'), t);
});

test('fix 5: ALLOW_ALL_DOUBLE on permission doubles that never deny', { skip }, () => {
  assert.ok(byTitle('allow-all can double').flags.includes('ALLOW_ALL_DOUBLE'));
  assert.ok(byTitle('allow-all through mockReturnValue').flags.includes('ALLOW_ALL_DOUBLE'));
  assert.ok(!byTitle('decoy: allow row').flags.includes('ALLOW_ALL_DOUBLE'), 'the file also has a deny row');
  assert.ok(!byTitle('decoy: deny row').flags.includes('ALLOW_ALL_DOUBLE'));
  assert.ok(!byTitle('decoy: a boolean field in data is not a permission double').flags.includes('ALLOW_ALL_DOUBLE'));
  assert.ok(byTitle('lists the roles').flags.includes('ALLOW_ALL_DOUBLE'), 'blanket allow in beforeEach reaches the tests in scope');
  assert.ok(!flagsAt('ALLOW_ALL_DOUBLE').some((f) => /canActivate/.test(f.snippet)), 'guard overrides stay GUARD_BYPASS');
});

test('fix 5: TYPEOF_ONLY counts as WEAK_ONLY', { skip }, () => {
  const a = expectClass('typeof only', 'WEAK_ONLY');
  assert.ok(a.flags.includes('TYPEOF_ONLY'));
  const b = expectClass('expect.any object only', 'WEAK_ONLY');
  assert.ok(b.flags.includes('TYPEOF_ONLY'));
  const c = expectClass('decoy: typeof and a value', 'HAS_INDEPENDENT_ORACLE');
  assert.ok(!c.flags.includes('TYPEOF_ONLY'));
});

test('fix 6: small literal inline snapshots are literal oracles, large or generated ones stay snapshot-only', { skip }, () => {
  for (const t of ['decoy: small literal inline snapshot of an error payload', 'decoy: one-line inline error snapshot']) {
    const r = expectClass(t, 'HAS_INDEPENDENT_ORACLE');
    assert.ok(!r.flags.includes('SNAPSHOT_ONLY'), t);
  }
  for (const t of ['large inline snapshot stays snapshot-only', 'inline snapshot with generated values stays snapshot-only']) {
    const r = expectClass(t, 'WEAK_ONLY', 'snapshot');
    assert.ok(r.flags.includes('SNAPSHOT_ONLY'), t);
  }
});

test('spot-check refinements of the new flags (each fixed a false positive in the backend sample)', { skip }, () => {
  assert.ok(!byTitle('decoy: a collateral permissive double in a notes test').flags.includes('ALLOW_ALL_DOUBLE'));
  const err = expectClass('decoy: the error class is the contract', 'HAS_INDEPENDENT_ORACLE');
  assert.ok(!err.flags.includes('TYPEOF_ONLY'));
  const golden = expectClass('decoy: a golden helper on a fixture object checks the body', 'HAS_INDEPENDENT_ORACLE');
  assert.ok(!golden.flags.includes('STATUS_ONLY'));
  assert.ok(!byTitle('decoy: the allow row of an authorization matrix').flags.includes('STATUS_ONLY'));
  assert.ok(byTitle('mints a link (status and a weak body check, even in an authorization matrix)').flags.includes('STATUS_ONLY'));
  expectClass('a SUT method named assert* is not an assertion', 'INERT', 'conditional');
});
