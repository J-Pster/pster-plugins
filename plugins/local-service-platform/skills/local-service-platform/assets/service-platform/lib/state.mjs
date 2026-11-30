// Runtime state under the platform folder: run/<name>.pid.json (pid files), run/<name>.result.json
// (last oneshot result), run/svc.lock (one mutating command at a time) and logs/<name>.log.
// run/ and logs/ are gitignored.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { isPidAlive } from './proc.mjs';

export function statePaths(platformDir) {
  const runDir = join(platformDir, 'run');
  const logDir = join(platformDir, 'logs');
  return {
    runDir,
    logDir,
    pidFile: (name) => join(runDir, `${name}.pid.json`),
    resultFile: (name) => join(runDir, `${name}.result.json`),
    logFile: (name) => join(logDir, `${name}.log`),
    lockFile: join(runDir, 'svc.lock'),
  };
}

function readJsonFile(path, what) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`${what} ${path} is corrupt (${err.message}); delete it and retry`);
  }
}

export function writePidFile(paths, name, meta) {
  mkdirSync(paths.runDir, { recursive: true });
  writeFileSync(paths.pidFile(name), JSON.stringify(meta, null, 2));
}

/** { pid, startedAt, command } or null. */
export function readPidFile(paths, name) {
  const meta = readJsonFile(paths.pidFile(name), 'pid file');
  if (meta === null) return null;
  if (!Number.isInteger(meta.pid) || !Number.isFinite(meta.startedAt)) {
    throw new Error(`pid file ${paths.pidFile(name)} has no valid pid/startedAt; delete it and retry`);
  }
  return meta;
}

export function clearPidFile(paths, name) {
  rmSync(paths.pidFile(name), { force: true });
}

/**
 * A pid file written before the last boot points at a pid the OS may have reused for an unrelated
 * process; it must be discarded, never killed.
 */
export function isFromPreviousBoot(meta, bootTimeMs) {
  return meta.startedAt < bootTimeMs;
}

export function bootTimeMs() {
  return Date.now() - uptime() * 1000;
}

export function writeResult(paths, name, result) {
  mkdirSync(paths.runDir, { recursive: true });
  writeFileSync(paths.resultFile(name), JSON.stringify(result, null, 2));
}

export function readResult(paths, name) {
  return readJsonFile(paths.resultFile(name), 'result file');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Exclusive lock for up/down/restart. Created with the 'wx' flag (atomic create-if-absent); a lock
 * whose holder pid is dead is reclaimed. Waits for a live holder up to `timeoutMs`.
 */
export async function acquireLock(paths, { timeoutMs = 15 * 60_000, onWait = () => {} } = {}) {
  mkdirSync(paths.runDir, { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let announced = false;
  for (;;) {
    try {
      writeFileSync(paths.lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      return () => rmSync(paths.lockFile, { force: true });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    let holder = null;
    try {
      holder = JSON.parse(readFileSync(paths.lockFile, 'utf8'));
    } catch (err) {
      // ENOENT: released between our create attempt and this read; SyntaxError: the holder is
      // mid-write. Both resolve on the next iteration.
      if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    }
    if (holder && Number.isInteger(holder.pid) && !isPidAlive(holder.pid)) {
      rmSync(paths.lockFile, { force: true });
      continue;
    }
    if (Date.now() > deadline) {
      throw new Error(`another svc command (pid ${holder?.pid ?? '?'}) still holds ${paths.lockFile}`);
    }
    if (!announced && holder) {
      onWait(holder.pid);
      announced = true;
    }
    await sleep(500);
  }
}
