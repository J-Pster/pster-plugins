import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, CONFIG_REL } from './stop-gate.mjs';

const GATE = join(dirname(fileURLToPath(import.meta.url)), 'stop-gate.mjs');

function repo({ config, dirty = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tp-stop-'));
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  if (config !== undefined) {
    const p = join(dir, ...CONFIG_REL.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, typeof config === 'string' ? config : JSON.stringify(config));
    git('add', '.');
    git('commit', '-q', '-m', 'config');
  }
  if (dirty) writeFileSync(join(dir, 'a.txt'), 'changed\n');
  return dir;
}

const env = (dir) => ({ ...process.env, CLAUDE_PROJECT_DIR: dir });
const cleanup = (d) => {
  try {
    rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
  } catch {
    // a timed-out child can still hold the directory on Windows; the OS temp cleaner removes it later
  }
};

test('inert: no config file exits 0 with no output through the real CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tp-stop-empty-'));
  try {
    const r = spawnSync(process.execPath, [GATE], { input: '{}', cwd: dir, encoding: 'utf8', env: env(dir) });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
  } finally {
    cleanup(dir);
  }
});

test('inert: config without stopGate.command exits 0', () => {
  const dir = repo({ config: { verifyCommand: 'npm test' }, dirty: true });
  try {
    assert.deepEqual(run({ stdin: '{}', env: env(dir) }), { stderr: '', code: 0 });
    const dir2 = repo({ config: { stopGate: { onlyWhenChanged: true } }, dirty: true });
    try {
      assert.deepEqual(run({ stdin: '{}', env: env(dir2) }), { stderr: '', code: 0 });
    } finally {
      cleanup(dir2);
    }
  } finally {
    cleanup(dir);
  }
});

const headFile = (dir) => join(dir, '.git', 'trust-pyramid-stop-gate-head');
const gitIn = (dir, ...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
const headOf = (dir) => gitIn(dir, 'rev-parse', 'HEAD').stdout.trim();
const FAIL = 'node -e "process.exit(1)"';

test('clean tree whose HEAD equals the last passing HEAD skips the command', () => {
  const dir = repo({ config: { stopGate: { command: FAIL } } });
  try {
    writeFileSync(headFile(dir), `${headOf(dir)}\n`);
    assert.equal(run({ stdin: '{}', env: env(dir) }).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('clean tree with no recorded pass runs the command (failure path)', () => {
  const dir = repo({ config: { stopGate: { command: FAIL } } });
  try {
    assert.equal(run({ stdin: '{}', env: env(dir) }).code, 2);
  } finally {
    cleanup(dir);
  }
});

test('an agent that commits before stopping is still gated: clean tree but HEAD moved', () => {
  const dir = repo({ config: { stopGate: { command: FAIL } } });
  try {
    writeFileSync(headFile(dir), `${headOf(dir)}\n`);
    writeFileSync(join(dir, 'a.txt'), 'edited and committed\n');
    gitIn(dir, 'commit', '-q', '-am', 'agent commit');
    assert.equal(gitIn(dir, 'status', '--porcelain').stdout.trim(), '');
    const res = run({ stdin: '{}', env: env(dir) });
    assert.equal(res.code, 2);
    assert.match(res.stderr, /exited with 1/);
  } finally {
    cleanup(dir);
  }
});

test('a passing run records HEAD so the next unchanged stop is skipped', () => {
  const dir = repo({ config: { stopGate: { command: 'node -e "process.exit(0)"' } } });
  try {
    assert.equal(run({ stdin: '{}', env: env(dir) }).code, 0);
    assert.equal(readFileSync(headFile(dir), 'utf8').trim(), headOf(dir));
  } finally {
    cleanup(dir);
  }
});

test('config is found by walking up from a subdirectory cwd when CLAUDE_PROJECT_DIR is unset', () => {
  const dir = repo({ config: { stopGate: { command: FAIL, onlyWhenChanged: false } } });
  try {
    const sub = join(dir, 'sub', 'deeper');
    mkdirSync(sub, { recursive: true });
    const e = { ...process.env };
    delete e.CLAUDE_PROJECT_DIR;
    const res = run({ stdin: JSON.stringify({ cwd: sub }), env: e });
    assert.equal(res.code, 2);
    assert.match(res.stderr, /exited with 1/);
  } finally {
    cleanup(dir);
  }
});

test('onlyWhenChanged false runs the command on a clean tree', () => {
  const dir = repo({ config: { stopGate: { command: 'node -e "process.exit(1)"', onlyWhenChanged: false } } });
  try {
    assert.equal(run({ stdin: '{}', env: env(dir) }).code, 2);
  } finally {
    cleanup(dir);
  }
});

test('failing command exits 2, names the command and keeps only the last 60 lines', () => {
  const cmd = 'node -e "for(let i=1;i<=100;i++)console.log(\'line\'+i);process.exit(3)"';
  const dir = repo({ config: { stopGate: { command: cmd } }, dirty: true });
  try {
    const res = run({ stdin: '{}', env: env(dir) });
    assert.equal(res.code, 2);
    assert.match(res.stderr, /exited with 3/);
    assert.ok(res.stderr.includes('line100'));
    assert.ok(res.stderr.includes('line41'));
    assert.ok(!res.stderr.includes('line40\n'));
    assert.ok(res.stderr.includes('rerun'));
  } finally {
    cleanup(dir);
  }
});

test('passing command exits 0', () => {
  const dir = repo({ config: { stopGate: { command: 'node -e "process.exit(0)"' } }, dirty: true });
  try {
    assert.deepEqual(run({ stdin: '{}', env: env(dir) }), { stderr: '', code: 0 });
  } finally {
    cleanup(dir);
  }
});

test('stop_hook_active true never runs the command', () => {
  const dir = repo({ config: { stopGate: { command: 'node -e "process.exit(1)"' } }, dirty: true });
  try {
    assert.equal(run({ stdin: JSON.stringify({ stop_hook_active: true }), env: env(dir) }).code, 0);
  } finally {
    cleanup(dir);
  }
});

test('timeout is a failure, not a pass', () => {
  const dir = repo({ config: { stopGate: { command: 'node -e "setTimeout(()=>{},4000)"', timeoutSeconds: 1 } }, dirty: true });
  try {
    const res = run({ stdin: '{}', env: env(dir) });
    assert.equal(res.code, 2);
    assert.match(res.stderr, /timed out/);
  } finally {
    cleanup(dir);
  }
});

test('failure path: malformed config exits 2 instead of silently passing', () => {
  const bad = repo({ config: '{ nope', dirty: true });
  const badType = repo({ config: { stopGate: { command: 42 } }, dirty: true });
  try {
    assert.equal(run({ stdin: '{}', env: env(bad) }).code, 2);
    assert.equal(run({ stdin: '{}', env: env(badType) }).code, 2);
  } finally {
    cleanup(bad);
    cleanup(badType);
  }
});

test('malformed timeoutSeconds or onlyWhenChanged exits 2 with a message', () => {
  const bad = [
    { timeoutSeconds: 'x' },
    { timeoutSeconds: 0 },
    { timeoutSeconds: -5 },
    { timeoutSeconds: 591 },
    { timeoutSeconds: 3600 },
    { onlyWhenChanged: 'no' },
  ];
  for (const extra of bad) {
    const dir = repo({ config: { stopGate: { command: 'node -e "process.exit(0)"', ...extra } }, dirty: true });
    try {
      const r = run({ stdin: '{}', env: env(dir) });
      assert.equal(r.code, 2, JSON.stringify(extra));
      assert.match(r.stderr, /stopGate\.(timeoutSeconds|onlyWhenChanged)/);
    } finally {
      cleanup(dir);
    }
  }
});
