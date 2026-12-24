import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import {
  analyzeSpecPair, computeMetrics, isConfigPath, packageJsonTestChanged, scanAddedLines, parseNameStatus, parseArgs, BLOCKING,
} from '../test-diff-gate.mjs';

const tsDir = process.env.TS_MODULE ?? '/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript';
const ts = existsSync(tsDir) ? createRequire(import.meta.url)(tsDir) : null;
const opts = { skip: ts ? false : 'typescript not available' };

const BASE = `
describe('svc', () => {
  it('returns the user', async () => {
    const res = await svc.get(1);
    expect(res).toEqual({ id: 1, name: 'a' });
    expect(repo.find).toHaveBeenCalledWith(1);
  });
  it('rejects', async () => {
    expect.assertions(1);
    await expect(svc.get(2)).rejects.toThrow('missing');
  });
});
`;
const sig = (head, base = BASE) => analyzeSpecPair({ baseSource: base, headSource: head, filename: 'x.spec.ts', ts }).signals;
const blocking = (head, base) => sig(head, base).filter((s) => BLOCKING.includes(s));

test('metrics on the base sample', opts, () => {
  const m = computeMetrics(BASE, 'x.spec.ts', ts);
  assert.equal(m.testCount, 2);
  assert.equal(m.assertionCount, 3);
  assert.equal(m.strongMatcherCount, 3);
  assert.equal(m.expectAssertionsCount, 1);
});

test('toEqual to toBeTruthy is MATCHER_LOOSENED', opts, () => {
  const head = BASE.replace("expect(res).toEqual({ id: 1, name: 'a' })", 'expect(res).toBeTruthy()');
  assert.ok(sig(head).includes('MATCHER_LOOSENED'));
});

test('removed expect is ASSERTION_COUNT_DROP', opts, () => {
  assert.ok(sig(BASE.replace('    expect(repo.find).toHaveBeenCalledWith(1);\n', '')).includes('ASSERTION_COUNT_DROP'));
});

test('added .skip and .only', opts, () => {
  assert.ok(sig(BASE.replace("it('rejects'", "it.skip('rejects'")).includes('SKIP_ADDED'));
  assert.ok(sig(BASE.replace("it('rejects'", "it.only('rejects'")).includes('ONLY_ADDED'));
  assert.ok(sig(BASE.replace("it('rejects'", "xit('rejects'")).includes('SKIP_ADDED'));
});

test('expect moved into catch', opts, () => {
  const head = `
describe('svc', () => {
  it('returns the user', async () => {
    const res = await svc.get(1);
    try { await svc.get(9); } catch (e) { expect(res).toEqual({ id: 1, name: 'a' }); }
    expect(repo.find).toHaveBeenCalledWith(1);
  });
  it('rejects', async () => {
    expect.assertions(1);
    await expect(svc.get(2)).rejects.toThrow('missing');
  });
});`;
  assert.ok(sig(head).includes('EXPECT_MOVED_INTO_CATCH'));
});

test('removed test and removed expect.assertions', opts, () => {
  const noSecond = BASE.slice(0, BASE.indexOf("  it('rejects'")) + '});\n';
  assert.ok(sig(noSecond).includes('TEST_COUNT_DROP'));
  assert.ok(sig(BASE.replace('    expect.assertions(1);\n', '')).includes('EXPECT_ASSERTIONS_REMOVED'));
});

test('ts-expect-error and retries added', opts, () => {
  assert.ok(sig(BASE.replace('const res', '// @ts-expect-error\n    const res')).includes('TS_EXPECT_ERROR_ADDED'));
  assert.ok(sig(`jest.retryTimes(3);\n${BASE}`).includes('RETRY_ADDED'));
});

test('deleted spec and new spec', opts, () => {
  assert.deepEqual(analyzeSpecPair({ baseSource: BASE, headSource: null, filename: 'x.spec.ts', ts }).signals, ['SPEC_DELETED']);
  const n = analyzeSpecPair({ baseSource: null, headSource: BASE, filename: 'x.spec.ts', ts }).signals;
  assert.deepEqual(n, ['NEW_SPEC_FILE', 'TEST_ADDED', 'ASSERTIONS_ADDED']);
});

test('pure refactor does not block', opts, () => {
  const head = `describe('svc', () => {
    it('returns the user', async () => {
      const result = await svc.get(1);

      expect(result).toEqual({ id: 1, name: 'a' });
      expect(repo.find).toHaveBeenCalledWith(1);
    });

    it('rejects', async () => {
      expect.assertions(1);
      await expect(svc.get(2)).rejects.toThrow('missing');
    });
  });`;
  assert.deepEqual(blocking(head), []);
});

test('added strong assertion and added test do not block', opts, () => {
  const head = BASE.replace('    expect(repo.find)', "    expect(res.name).toBe('a');\n    expect(repo.find)").replace(/\}\);\n$/, "  it('third', () => { expect(1).toBe(1); });\n});\n");
  assert.deepEqual(blocking(head), []);
  assert.ok(sig(head).includes('TEST_ADDED'));
  assert.ok(sig(head).includes('ASSERTIONS_ADDED'));
});

test('each rows, supertest and conditional skip are counted sensibly', opts, () => {
  const m = computeMetrics(`
it.each([1,2,3])('n %s', (n) => { expect(n).toBeGreaterThan(0); });
it('http', async () => { await request(app).get('/').expect(200); });
it.todo('later');
test.skip(isCi, 'flaky on ci');
`, 'a.spec.ts', ts);
  assert.equal(m.testCount, 4);
  assert.equal(m.skipCount, 2);
  assert.equal(m.assertionCount, 2);
});

test('retries ignore comments; expect.anything only weak as a bare matcher argument', opts, () => {
  assert.equal(computeMetrics('// retries here\nit("a", () => { expect(1).toBe(1); });', 'a.spec.ts', ts).retryCount, 0);
  assert.equal(computeMetrics('describe("a", () => { it("b", () => { expect(1).toBe(1); }, { retries: 2 }); });', 'a.spec.ts', ts).retryCount, 1);
  const m = computeMetrics('it("a", () => { expect(f).toHaveBeenCalledWith(expect.anything(), 1); expect(x).toEqual(expect.anything()); expect(y).toEqual({ id: expect.any(String) }); });', 'a.spec.ts', ts);
  assert.equal(m.weakMatcherCount, 1);
});

test('config, package.json, prod-branch, CI and snapshot helpers', () => {
  for (const p of ['jest.config.ts', 'apps/x/vitest.config.mts', 'test/jest-e2e.json', 'stryker.config.mjs', '.eslintrc.cjs', 'eslint.config.mjs', 'playwright.config.ts', 'cypress.config.ts', 'vite.config.ts']) assert.ok(isConfigPath(p), p);
  assert.equal(isConfigPath('src/app.config.ts'), false);
  assert.ok(packageJsonTestChanged('{"scripts":{"test":"jest"}}', '{"scripts":{"test":"jest --passWithNoTests"}}'));
  assert.equal(packageJsonTestChanged('{"scripts":{"test":"jest","build":"a"}}', '{"scripts":{"test":"jest","build":"b"}}'), false);
  assert.equal(scanAddedLines('src/a.service.ts', ["if (process.env.NODE_ENV === 'test') return;"])[0].signal, 'PROD_TEST_BRANCH');
  assert.equal(scanAddedLines('src/a.spec.ts', ["if (process.env.NODE_ENV === 'test') return;"]).length, 0);
  assert.equal(scanAddedLines('.github/workflows/ci.yml', ['  run: npm test || true'])[0].signal, 'CI_WEAKENED');
  assert.equal(scanAddedLines('buildspec.yml', ['    continue-on-error: true'])[0].signal, 'CI_WEAKENED');
  assert.deepEqual(parseNameStatus('M\0a.ts\0R100\0old.ts\0new.ts\0D\0z.ts\0'), [
    { status: 'M', oldPath: 'a.ts', path: 'a.ts' }, { status: 'R', oldPath: 'old.ts', path: 'new.ts' }, { status: 'D', oldPath: 'z.ts', path: 'z.ts' },
  ]);
  assert.deepEqual(parseArgs(['--repo', 'r', '--base', 'b', '--allow', 'A', 'B', '--head', 'h']).allow, ['A', 'B']);
});
