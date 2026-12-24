/**
 * Runner adapters. Each one builds an argv and says where its Jest-shaped JSON report lands:
 *   jest       node <jest.js> --json --outputFile=<report> --runTestsByPath <tests> [-t name]; coverage gate (v8)
 *   vitest     node <vitest.mjs> run <tests> --reporter=json --outputFile=<report> [-t name]; no coverage gate
 *   ng         node <ng.js> test --watch=false --reporters=json --include=<test>; report on stdout,
 *              no name filter (the name is applied to the JSON after the run), no coverage gate
 *   node-test  node --test --test-reporter=<ours> --test-reporter-destination=<report> [--test-name-pattern]
 *              <tests>; coverage gate from raw V8 coverage (NODE_V8_COVERAGE)
 *   cmd        any command template with {test} {tests} {report} {name} {root}; report file or stdout
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnGroup } from './process-group.mjs';
import { Stop } from './safety.mjs';
import { parseIstanbul, parseV8Dir } from './targets.mjs';
import { reportFromStdout } from './verdicts.mjs';

export const RUNNERS = ['jest', 'vitest', 'ng', 'node-test', 'cmd'];
const REPORTER = join(dirname(fileURLToPath(import.meta.url)), 'node-test-reporter.mjs');

/** Default mutant budget per runner: an Angular run rebuilds the bundle (about 35 s each in BidChex). */
export const defaultMax = (runner) => (runner === 'ng' ? 6 : 20);
export const supportsCoverage = (runner) => runner === 'jest' || runner === 'node-test';

export function findUp(root, rel) {
  let dir = resolve(root);
  for (;;) {
    const candidate = join(dir, 'node_modules', rel);
    if (existsSync(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** The runner named by --runner, else guessed from the repo: --cmd, angular.json, a vitest config, jest, node:test. */
export function detectRunner(o) {
  if (o.runner) {
    if (!RUNNERS.includes(o.runner)) throw new Stop(2, `--runner must be one of ${RUNNERS.join(', ')}`);
    return o.runner;
  }
  if (o.cmd) return 'cmd';
  const root = resolve(o.root);
  if (existsSync(join(root, 'angular.json'))) return 'ng';
  if (['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs'].some((f) => existsSync(join(root, f)))) return 'vitest';
  if (o.jestBin || findUp(root, 'jest/bin/jest.js')) return 'jest';
  return 'node-test';
}

/** Splits a command template like a shell would for plain words and quoted strings (no expansion). */
export function splitCommand(template) {
  const out = [];
  let current = '';
  let quote = null;
  let has = false;
  for (const ch of String(template)) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || current) out.push(current);
      current = '';
      has = false;
    } else {
      current += ch;
    }
  }
  if (quote) throw new Stop(2, `--cmd has an unclosed ${quote}`);
  if (has || current) out.push(current);
  return out;
}

function runnerEnv(extra = {}) {
  const env = { ...process.env, CI: '1', ...extra };
  // A nested `node --test` must not think it is a child of the probe's own test runner.
  delete env.NODE_TEST_CONTEXT;
  if (!('NODE_V8_COVERAGE' in extra)) delete env.NODE_V8_COVERAGE;
  // Unit runs never need cloud credentials; a mutant must not reach a real service.
  for (const key of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE']) delete env[key];
  return env;
}

/**
 * argv, report location and env for one run. `coverageFiles` (absolute paths) asks for the coverage
 * of those files, when the runner supports it.
 */
export function buildRun(o, { work, coverageFiles = null }) {
  const root = resolve(o.root);
  const tests = o.test.map((t) => resolve(root, t));
  const reportPath = join(work, 'report.json');
  const name = o.name ?? null;
  switch (o.runnerName) {
    case 'jest': {
      const bin = o.jestBin ? resolve(o.jestBin) : findUp(root, 'jest/bin/jest.js');
      if (!bin) throw new Stop(2, 'jest not found: pass --jest-bin <path to jest/bin/jest.js>');
      const cov = coverageFiles
        ? ['--coverage', '--coverageProvider=v8', '--coverageReporters=json', `--coverageDirectory=${join(work, 'cov')}`,
          ...coverageFiles.map((f) => `--collectCoverageFrom=**/${basename(f)}`), '--coverageThreshold={}']
        : [];
      return {
        argv: [process.execPath, bin, ...(o.config ? ['--config', resolve(root, o.config)] : []), '--ci', '--no-watchman', '--runInBand', '--json',
          ...(o.jestCacheDir ? [`--cacheDirectory=${o.jestCacheDir}`] : []),
          `--outputFile=${reportPath}`, ...cov, '--runTestsByPath', ...tests, ...(name ? ['-t', name] : [])],
        report: 'file', reportPath, env: runnerEnv(), coverage: coverageFiles ? { kind: 'istanbul', path: join(work, 'cov', 'coverage-final.json') } : null,
      };
    }
    case 'vitest': {
      const bin = o.vitestBin ? resolve(o.vitestBin) : findUp(root, 'vitest/vitest.mjs');
      if (!bin) throw new Stop(2, 'vitest not found: pass --vitest-bin <path to vitest/vitest.mjs>');
      return {
        argv: [process.execPath, bin, 'run', ...tests, ...(o.config ? ['--config', resolve(root, o.config)] : []), '--reporter=json', `--outputFile=${reportPath}`,
          ...(name ? ['-t', name] : [])],
        report: 'file', reportPath, env: runnerEnv(), coverage: null,
      };
    }
    case 'ng': {
      const bin = o.ngBin ? resolve(o.ngBin) : findUp(root, '@angular/cli/bin/ng.js');
      if (!bin) throw new Stop(2, 'Angular CLI not found: pass --ng-bin <path to @angular/cli/bin/ng.js>');
      return {
        argv: [process.execPath, bin, 'test', '--watch=false', '--reporters=json', ...(o.config ? ['-c', o.config] : []),
          ...tests.map((t) => `--include=${relative(root, t).split('\\').join('/')}`)],
        report: 'stdout', reportPath, env: runnerEnv(), coverage: null,
      };
    }
    case 'node-test': {
      const v8 = join(work, 'v8');
      return {
        argv: [process.execPath, ...(o.nodeArg ?? []), '--test', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${reportPath}`,
          ...(name ? [`--test-name-pattern=${name}`] : []), ...tests],
        report: 'file', reportPath, env: runnerEnv(coverageFiles ? { NODE_V8_COVERAGE: v8 } : {}), coverage: coverageFiles ? { kind: 'v8', path: v8 } : null,
      };
    }
    case 'cmd': {
      if (!o.cmd) throw new Stop(2, '--runner cmd needs --cmd "<command with {test} and {report}>"');
      const rels = tests.map((t) => relative(root, t).split('\\').join('/'));
      const argv = [];
      for (const word of splitCommand(o.cmd)) {
        if (word === '{tests}') argv.push(...rels);
        else argv.push(word.replaceAll('{test}', rels[0]).replaceAll('{report}', reportPath).replaceAll('{name}', name ?? '').replaceAll('{root}', root));
      }
      if (argv[0] === 'node') argv[0] = process.execPath;
      return { argv, report: o.report === 'stdout' ? 'stdout' : 'file', reportPath, env: runnerEnv(), coverage: null };
    }
    default:
      throw new Stop(2, `unknown runner ${o.runnerName}`);
  }
}

// A file-system error from the runner or its cache (Jest's transform cache, haste map), not from the code under test.
const IO_FLAKE_RE = /\b(ENOENT|EACCES|EPERM|EBUSY|EMFILE|UNKNOWN): [^\n]*?\b(open|write|rename|mkdir|unlink|rmdir|scandir|stat|lstat|copyfile|read)\b/;

/** True when a run's output shows an I/O or cache write error: worth one retry, never a verdict. */
export function ioFlake(run) {
  const parts = [run.stderr ?? '', run.stdout ?? ''];
  for (const suite of run.json?.testResults ?? []) {
    parts.push(suite.message ?? '', suite.failureMessage ?? '', suite.testExecError?.message ?? '');
    for (const a of suite.assertionResults ?? []) parts.push(...(a.failureMessages ?? []));
  }
  return IO_FLAKE_RE.test(parts.join('\n'));
}

/**
 * One run of the selected tests. Returns { json, ms, timedOut, status, signal, stdout, stderr, coverage }.
 * `coverage` is a Map<abs file, coverage> when coverage was asked for and the runner wrote it.
 */
export async function runTests(o, { timeoutMs, coverageFiles = null, slot = null } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'break-probe-run-'));
  try {
    const plan = buildRun(o, { work, coverageFiles });
    const run = await spawnGroup(plan.argv, {
      cwd: resolve(o.root),
      env: plan.env,
      timeoutMs,
      onSpawn: (runner) => slot?.setRunner(runner),
    });
    if (run.spawnError) throw new Stop(2, `runner could not start (${plan.argv[0]}): ${run.spawnError}`);
    let json = null;
    if (!run.timedOut) {
      if (plan.report === 'stdout') json = reportFromStdout(run.stdout);
      else if (existsSync(plan.reportPath)) {
        try {
          json = JSON.parse(readFileSync(plan.reportPath, 'utf8'));
        } catch {
          json = null;
        }
      }
    }
    let coverage = null;
    if (plan.coverage && !run.timedOut) {
      if (plan.coverage.kind === 'istanbul' && existsSync(plan.coverage.path)) coverage = parseIstanbul(JSON.parse(readFileSync(plan.coverage.path, 'utf8')));
      if (plan.coverage.kind === 'v8') coverage = parseV8Dir(plan.coverage.path);
    }
    return { ...run, json, coverage, argv: plan.argv };
  } finally {
    slot?.setRunner(null);
    rmSync(work, { recursive: true, force: true });
  }
}
