// Process, file and test-run helpers for the eval harness. Zero dependencies.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const evalDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const pluginDir = resolve(evalDir, '..');
export const breakProbe = join(pluginDir, 'skills', 'break-probe', 'scripts', 'break-probe.mjs');
export const nodeReporter = join(pluginDir, 'skills', 'break-probe', 'scripts', 'lib', 'node-test-reporter.mjs');
export const hollowScan = join(pluginDir, 'skills', 'hollow-test-scan', 'scripts', 'hollow-scan.mjs');

const TS_CANDIDATES = [process.env.TS_MODULE, '/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript'];
export const tsModule = TS_CANDIDATES.filter(Boolean).find((c) => existsSync(join(c, 'package.json'))) ?? null;

/** Runs a command; resolves { code, signal, stdout, stderr, ms, timedOut }. Never rejects. */
export function run(cmd, args, { cwd, env = {}, timeoutMs = 60_000 } = {}) {
  const started = Date.now();
  return new Promise((done) => {
    const fullEnv = { ...process.env, ...env };
    delete fullEnv.NODE_TEST_CONTEXT;
    const child = spawn(cmd, args, { cwd, env: fullEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      done({ code, signal, stdout, stderr, ms: Date.now() - started, timedOut });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ code: -1, signal: null, stdout, stderr: String(error), ms: Date.now() - started, timedOut });
    });
  });
}

/** Lists files under dir (relative paths, sorted). */
export function listFiles(dir, base = dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, base));
    else out.push(relative(base, p));
  }
  return out;
}

/** sha256 of every file under dir: { relPath: hash }. */
export function hashTree(dir) {
  const out = {};
  for (const rel of listFiles(dir)) out[rel] = createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex');
  return out;
}

export function diffHashes(before, after) {
  const changed = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[k] !== after[k]) changed.push(k);
  return changed.sort();
}

/** Copies a case into a fresh work dir (oracle and static views included; the tools only see what they are given). */
export function copyCase(caseDir, workDir) {
  rmSync(workDir, { recursive: true, force: true });
  cpSync(caseDir, workDir, { recursive: true });
  return workDir;
}

/** Applies a bug's edits to a work dir. Throws when an edit's `find` does not occur exactly once. Returns a restore fn. */
export function applyBug(workDir, bug) {
  const file = join(workDir, bug.file);
  const original = readFileSync(file, 'utf8');
  let text = original;
  for (const e of bug.edits) {
    const n = text.split(e.find).length - 1;
    if (n !== 1) throw new Error(`bug ${bug.id}: find occurs ${n} times in ${bug.file}`);
    text = text.replace(e.find, () => e.replace);
  }
  writeFileSync(file, text);
  return () => writeFileSync(file, original);
}

/**
 * Runs node:test files in workDir with break-probe's Jest-shaped reporter and classifies the run:
 *   green          exit 0
 *   red-assertion  at least one test failed on an assertion (node:assert / AssertionError)
 *   red-other      failed for another reason: crash, file-level failure (e.g. async activity after the test
 *                  ended), load error, timeout
 */
export async function runNodeTests(workDir, files, { timeoutMs = 60_000, nodeArgs = [] } = {}) {
  const report = join(workDir, `.eval-report-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  const r = await run(process.execPath, [...nodeArgs, '--test', `--test-reporter=${nodeReporter}`, `--test-reporter-destination=${report}`, ...files], { cwd: workDir, env: { CI: '1' }, timeoutMs });
  let json = null;
  try { json = JSON.parse(readFileSync(report, 'utf8')); } catch { /* no report */ }
  rmSync(report, { force: true });
  return { ...classifyRun(r, json), ms: r.ms };
}

export function classifyRun(r, json) {
  if (r.timedOut) return { outcome: 'red-other', reason: 'timeout', failing: [] };
  const results = (json?.testResults ?? []).flatMap((s) => s.assertionResults ?? []);
  const failing = results.filter((a) => a.status === 'failed');
  if (r.code === 0) return { outcome: 'green', reason: 'pass', failing: [] };
  const fileNames = new Set((json?.testResults ?? []).map((s) => s.name));
  const assertionFail = failing.find((a) => !fileNames.has(a.fullName) && !/\.test\.ts$/.test(a.title) && (a.failureDetails ?? []).some((d) => d && d.matcherResult));
  if (assertionFail) return { outcome: 'red-assertion', reason: 'assertion', failing: failing.map((a) => a.fullName) };
  const message = [...failing.flatMap((a) => a.failureMessages ?? []), ...(json?.testResults ?? []).map((s) => s.message ?? ''), r.stderr].join('\n');
  const reason = /asynchronous activity after the test ended/.test(r.stdout + message) ? 'async-after-end' : failing.length ? 'runtime-error' : 'file-failure';
  return { outcome: 'red-other', reason, failing: failing.map((a) => a.fullName) };
}

/** Simple promise pool. */
export async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
