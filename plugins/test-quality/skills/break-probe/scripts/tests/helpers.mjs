import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const testsDir = dirname(fileURLToPath(import.meta.url));
export const scriptsDir = resolve(testsDir, '..');
export const fixturesDir = join(testsDir, 'fixtures');
export const script = join(scriptsDir, 'break-probe.mjs');
export const reporterPath = join(scriptsDir, 'lib', 'node-test-reporter.mjs');

const tsCandidates = [process.env.TS_MODULE, '/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript'].filter(Boolean);
export const tsModule = tsCandidates.find((c) => existsSync(join(c, 'package.json'))) ?? null;
/** Node runs .ts test files natively (type stripping): Node >= 22.18, or 22.6+ with the flag on. */
export const stripTypes = Boolean(process.features?.typescript);
export const hasGit = spawnSync('git', ['--version']).status === 0;
export const posix = process.platform !== 'win32';

export function tmpDir(prefix) {
  return mkdtempSync(join(tmpdir(), `bp-${prefix}-`));
}

/** A throwaway project: the fixture service plus the given fixture folder, flattened into one directory. */
export function project(kind, prefix = kind) {
  const dir = tmpDir(prefix);
  cpSync(join(fixturesDir, 'service'), dir, { recursive: true });
  if (kind) cpSync(join(fixturesDir, kind), dir, { recursive: true });
  return dir;
}

export function stateDir() {
  const dir = tmpDir('state');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/** Runs the probe CLI to completion. */
export function probeCli(args, { state, env = {}, timeout = 300_000 } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    timeout,
    env: cleanEnv({ BREAK_PROBE_STATE_DIR: state ?? stateDir(), ...(tsModule ? { TS_MODULE: tsModule } : {}), ...env }),
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Starts the probe CLI without waiting (for crash and lock tests). */
export function probeSpawn(args, { state, env = {} } = {}) {
  return spawn(process.execPath, [script, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: cleanEnv({ BREAK_PROBE_STATE_DIR: state, ...(tsModule ? { TS_MODULE: tsModule } : {}), ...env }),
  });
}

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
export const write = (file, text) => writeFileSync(file, text);

export async function waitFor(predicate, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'user.email=probe@example.invalid', '-c', 'user.name=probe', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Base for diff and fail-to-pass without a commit: `git add -A` then `git write-tree`. The repo keeps its git
 * folder elsewhere, so `.git` is a file, as in a workspace worktree (the probe refuses a `.git` directory).
 */
export function snapshotTree(dir) {
  if (!existsSync(join(dir, '.git'))) git(dir, 'init', '-q', `--separate-git-dir=${join(tmpDir('gitdir'), 'repo.git')}`);
  git(dir, 'add', '-A');
  return git(dir, 'write-tree');
}
