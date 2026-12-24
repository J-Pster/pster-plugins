// Integration with real Jest 30 + ts-jest and Vitest 3. Runs only when JEST_BIN (path to jest/bin/jest.js) or
// VITEST_BIN (path to vitest/vitest.mjs) is set, plus typescript; ts-jest is taken from TS_JEST or next to jest.
// Every file is written to a temporary copy of the fixtures; the runner packages are only read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fixturesDir, probeCli, project, readJson, tmpDir, tsModule } from './helpers.mjs';

const JEST_BIN = process.env.JEST_BIN;
const VITEST_BIN = process.env.VITEST_BIN;
const jestModules = JEST_BIN ? resolve(dirname(JEST_BIN), '..', '..') : null;
const TS_JEST = process.env.TS_JEST ?? (jestModules ? join(jestModules, 'ts-jest') : null);
const skipJest = (!tsModule && 'typescript not available') || (!JEST_BIN && 'JEST_BIN not set') || (!existsSync(TS_JEST ?? '') && 'ts-jest not found (set TS_JEST)');
const skipVitest = (!tsModule && 'typescript not available') || (!VITEST_BIN && 'VITEST_BIN not set');
const original = readFileSync(join(fixturesDir, 'service', 'billing.ts'), 'utf8');

function run(dir, args, env = {}) {
  const out = join(tmpDir('jv-out'), 'r.json');
  const r = probeCli(['probe', '--root', dir, '--quiet', '--json', out, ...args], { env });
  return { ...r, json: existsSync(out) ? readJson(out) : null };
}
const row = (json, op, line) => json.mutants.find((m) => m.operator === op && m.line === line);
const jestArgs = ['--runner', 'jest', '--jest-bin', JEST_BIN, '--config', 'jest.config.cjs'];

test('jest (ts-jest, transpile-only like the backend): weak spec survivors, coverage gate, INVALID pre-check', { skip: skipJest }, () => {
  const dir = project('jest', 'jest-weak');
  const r = run(dir, [...jestArgs, '--test', 'weak.spec.ts', '--file', 'billing.ts', '--whole-file', '--max', '30'], { BP_TS_JEST: TS_JEST });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(row(r.json, 'EMPTY_BODY', 35).verdict, 'SURVIVED');
  assert.equal(row(r.json, 'DROP_PROP', 43).verdict, 'SURVIVED');
  assert.equal(row(r.json, 'EMPTY_BODY', 41).verdict, 'KILLED');
  assert.match(row(r.json, 'EMPTY_BODY', 41).why, /expect\(received\)\.resolves\.toBe/);
  assert.equal(row(r.json, 'EMPTY_BODY', 75).verdict, 'NO_COVERAGE');
  assert.equal(row(r.json, 'EQUALITY', 67).verdict, 'INVALID');
  assert.equal(r.json.gate, true);
  assert.equal(readFileSync(join(dir, 'billing.ts'), 'utf8'), original);
});

test('jest: strong spec kills every executed mutant (Jest rejects.toBeInstanceOf, it.each titles)', { skip: skipJest }, () => {
  const dir = project('jest', 'jest-strong');
  const r = run(dir, [...jestArgs, '--test', 'strong.spec.ts', '--file', 'billing.ts', '--whole-file', '--max', '40'], { BP_TS_JEST: TS_JEST });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.json.summary.counts.SURVIVED, 0);
  assert.equal(row(r.json, 'REMOVE_THROW', 48).verdict, 'KILLED');
  assert.equal(row(r.json, 'BOUNDARY', 37).verdict, 'KILLED');
  assert.ok(r.json.baseline.tests.includes('billing strong late fee for 30 days late on 1000 cents is 100'));
});

test('jest with type-checking ts-jest and --no-typecheck: an ill-typed mutant is KILLED_WRONG_REASON (Jest 30 suite failure)', { skip: skipJest }, () => {
  const dir = project('jest', 'jest-typed');
  writeFileSync(join(dir, 'tsconfig.typed.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'commonjs', strict: true, esModuleInterop: true, skipLibCheck: true,
      typeRoots: [join(jestModules, '@types')], types: ['jest', 'node'],
    },
  }));
  const r = run(dir, [...jestArgs, '--test', 'strong.spec.ts', '--name', 'labels', '--file', 'billing.ts', '--lines', '67', '--ops', 'EQUALITY', '--no-typecheck', '--no-coverage'], {
    BP_TS_JEST: TS_JEST, BP_TS_JEST_TYPED: '1',
  });
  const m = row(r.json, 'EQUALITY', 67);
  assert.equal(m.verdict, 'KILLED_WRONG_REASON', JSON.stringify(m));
  assert.match(m.why, /suite failed to run: .*TS18048/);
});

test('jest: refactor transforms keep the strong spec green', { skip: skipJest }, () => {
  const dir = project('jest', 'jest-refactor');
  const r = probeCli(['refactor', '--root', dir, ...jestArgs, '--test', 'strong.spec.ts', '--file', 'billing.ts', '--function', 'listOpen', '--quiet'], { env: { BP_TS_JEST: TS_JEST } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /REORDER_KEYS\s+billing\.ts:43\s+STAYED_GREEN/);
});

const vitestArgs = ['--runner', 'vitest', '--vitest-bin', VITEST_BIN, '--config', 'vitest.config.mjs'];

test('vitest: a rejects failure is an assertion kill (stack rule); survivors without a coverage gate', { skip: skipVitest }, () => {
  const dir = project('vitest', 'vitest-weak');
  const r = run(dir, [...vitestArgs, '--test', 'weak.test.ts', '--file', 'billing.ts', '--function', 'markPaid']);
  assert.equal(r.status, 1, r.stderr);
  const removeThrow = row(r.json, 'REMOVE_THROW', 48);
  assert.equal(removeThrow.verdict, 'KILLED');
  assert.match(removeThrow.why, /promise resolved .* instead of rejecting/);
  assert.equal(row(r.json, 'REMOVE_ASSIGN', 51).verdict, 'SURVIVED');
  assert.equal(r.json.gate, false);
  assert.match(r.stdout, /no coverage gate/);
});

test('vitest: strong spec kills every lateFee mutant', { skip: skipVitest }, () => {
  const dir = project('vitest', 'vitest-strong');
  const r = run(dir, [...vitestArgs, '--test', 'strong.test.ts', '--file', 'billing.ts', '--function', 'lateFee']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(r.json.mutants.length >= 4);
  assert.ok(r.json.mutants.every((m) => m.verdict === 'KILLED'));
});
