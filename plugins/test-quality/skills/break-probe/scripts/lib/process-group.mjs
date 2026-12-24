/**
 * Runs a test runner in its own process group and kills the whole group (runner, workers, browsers)
 * on timeout, on a probe signal, and after the runner exits (stragglers). A crashed probe leaves the
 * group's id and a marker in its journal; `recover` kills that group only when a member still carries
 * the marker in its environment (Linux), so a reused pid is never killed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const active = new Set();

/** Process groups started by this process and not yet reaped. */
export const activeGroups = () => [...active];

function groupMembers(pgid) {
  if (!existsSync('/proc')) return null;
  const members = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) === pgid) members.push(Number(name));
    } catch {
      // exited meanwhile
    }
  }
  return members;
}

function carriesMarker(pid, marker) {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(marker);
  } catch {
    return false;
  }
}

/** True when a process of group `pgid` is still alive (Linux: by scanning /proc). */
export function groupAlive(pgid) {
  const members = groupMembers(pgid);
  if (members !== null) return members.length > 0;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends SIGKILL to every process of group `pgid`. With a marker (`NAME=value`), on Linux, only when a
 * live member carries it. Returns true when a signal was sent.
 */
export function killGroup(pgid, marker = null) {
  if (!Number.isInteger(pgid) || pgid <= 0) return false;
  if (process.platform === 'win32') {
    const r = spawnSync('taskkill', ['/pid', String(pgid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return r.status === 0;
  }
  if (marker) {
    const members = groupMembers(pgid);
    if (members !== null && !members.some((pid) => carriesMarker(pid, marker))) return false;
  }
  try {
    process.kill(-pgid, 'SIGKILL');
    return true;
  } catch {
    return false;
  }
}

/** Kills every group this process started (signal handlers call it before restoring files). */
export function killActiveGroups() {
  for (const pgid of active) killGroup(pgid);
  active.clear();
}

/**
 * Spawns `argv` detached (new process group), captures stdout and the tail of stderr, kills the group
 * at `timeoutMs`, and always kills leftover group members after the leader exits.
 * `onSpawn({ pgid, marker })` runs right after the spawn (the caller journals it).
 */
export function spawnGroup(argv, { cwd, env, timeoutMs, onSpawn } = {}) {
  const marker = `BREAK_PROBE_RUN=${randomUUID()}`;
  const [key, value] = marker.split('=');
  return new Promise((resolvePromise) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd,
        env: { ...env, [key]: value },
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      resolvePromise({ status: null, signal: null, stdout: '', stderr: String(error.message), timedOut: false, ms: 0, spawnError: error.message });
      return;
    }
    const out = [];
    let err = '';
    let timedOut = false;
    let settled = false;
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => {
      err = (err + chunk.toString('utf8')).slice(-20000);
    });
    const pgid = child.pid;
    if (pgid !== undefined) {
      active.add(pgid);
      onSpawn?.({ pgid, marker });
    }
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killGroup(pgid);
        }, timeoutMs)
      : null;
    const finish = (status, signal, spawnError) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      killGroup(pgid); // stragglers: workers or grandchildren that outlived the leader
      active.delete(pgid);
      resolvePromise({
        status,
        signal,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: err,
        timedOut,
        ms: Date.now() - started,
        spawnError,
      });
    };
    child.on('error', (error) => finish(null, null, error.message));
    // 'exit' then kill the group: 'close' alone would wait for grandchildren that hold the pipes open.
    child.on('exit', (status, signal) => {
      killGroup(pgid);
      // Give the pipes a moment to drain, then settle even if a pipe never closes.
      const drain = setTimeout(() => finish(status, signal), 2000);
      child.on('close', () => {
        clearTimeout(drain);
        finish(status, signal);
      });
    });
  });
}
