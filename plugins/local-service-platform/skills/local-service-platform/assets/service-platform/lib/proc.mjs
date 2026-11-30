// Process control: detached spawn through runner.mjs, pid liveness, process-tree kill and port
// owner lookup, with the Windows behavior handled explicitly (see references/gotchas.md in the
// plugin for why each piece exists).

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), 'runner.mjs');
const IS_WIN = process.platform === 'win32';

/**
 * Resolves a bare command on Windows the way cmd.exe would (PATH x PATHEXT). `viaCmd` is true for
 * .cmd/.bat shims (npm, npx, pnpm, yarn, expo), which Node can only start with shell: true.
 * Returns null when nothing matches. `exists` is injected so this stays testable.
 */
export function resolveWindowsCommand(command, { pathEnv, pathExt, exists }) {
  const exts = (pathExt || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase());
  const asResult = (file) => ({ file, viaCmd: ['.cmd', '.bat'].includes(win32.extname(file).toLowerCase()) });
  const hasDir = /[\\/]/.test(command);
  const dirs = hasDir ? [''] : (pathEnv || '').split(';').filter(Boolean);
  for (const dir of dirs) {
    const base = dir ? win32.join(dir, command) : command;
    if (win32.extname(command) !== '' && exists(base)) return asResult(base);
    for (const ext of exts) {
      if (exists(base + ext)) return asResult(base + ext);
    }
  }
  return null;
}

/** Quotes one argument for a cmd.exe command line (used only for .cmd/.bat targets). */
export function quoteForCmd(arg) {
  if (arg !== '' && !/[\s"&|<>^()%!,;=]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

/** True when a process with this pid exists (EPERM means it exists but belongs to someone else). */
export function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    if (err.code === 'EPERM') return true;
    throw err;
  }
}

/**
 * Starts `node runner.mjs <logPath> <command> ...args` detached and hidden. The runner (a real
 * node.exe) is the pid we track; it spawns the actual command as its child and writes its exit
 * code into the log. Resolves with the runner pid once the OS has started it.
 */
export function spawnDetached({ command, args, cwd, env, logPath }) {
  return new Promise((resolvePid, reject) => {
    const child = spawn(process.execPath, [RUNNER, logPath, command, ...args], {
      cwd,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('error', (err) => reject(new Error(`could not start runner for "${command}": ${err.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolvePid(child.pid);
    });
  });
}

/** Runs a command through the runner in the foreground; resolves { code, pid } or { timedOut }. */
export function runForeground({ command, args, cwd, env, logPath, timeoutMs }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [RUNNER, logPath, command, ...args], {
      cwd,
      env,
      stdio: 'ignore',
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      killTree(child.pid);
      resolveRun({ timedOut: true, pid: child.pid });
    }, timeoutMs);
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`could not start runner for "${command}": ${err.message}`));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolveRun({ timedOut: false, code, pid: child.pid });
    });
  });
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Kills a process and all its descendants. Windows: taskkill /T /F (a plain kill leaves dev
 * servers alive as orphans that keep the port). POSIX: SIGTERM to the process group, then SIGKILL
 * after 5 s. Returns false when the process was already gone; throws on any other failure.
 */
export function killTree(pid) {
  if (IS_WIN) {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
    if (r.error) throw new Error(`taskkill failed to run: ${r.error.message}`);
    if (r.status === 0) return true;
    if (r.status === 128 || !isPidAlive(pid)) return false;
    throw new Error(`taskkill /PID ${pid} /T /F exited ${r.status}: ${(r.stderr || r.stdout).trim()}`);
  }
  const signalGroup = (signal) => {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
    try {
      process.kill(pid, signal);
      return true;
    } catch (err) {
      if (err.code === 'ESRCH') return false;
      throw err;
    }
  };
  if (!signalGroup('SIGTERM')) return false;
  for (let i = 0; i < 50 && isPidAlive(pid); i += 1) sleepSync(100);
  signalGroup('SIGKILL');
  return true;
}

/** Parses `netstat -ano` output into the pids LISTENING on `port` (IPv4 and IPv6). */
export function parseNetstatListeners(output, port) {
  const pids = new Set();
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line);
    if (m && Number(m[2]) === port && m[3] !== '0') pids.add(Number(m[3]));
  }
  return [...pids];
}

/** Pids listening on a TCP port. Throws when the OS tool is missing. */
export function findListenerPids(port) {
  if (IS_WIN) {
    const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    const out6 = execFileSync('netstat', ['-ano', '-p', 'TCPv6'], { encoding: 'utf8', windowsHide: true });
    return [...new Set([...parseNetstatListeners(out, port), ...parseNetstatListeners(out6, port)])];
  }
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  if (r.error?.code === 'ENOENT') throw new Error(`lsof is required to find who holds port ${port}; install it`);
  if (r.error) throw r.error;
  if (r.status !== 0 && r.stdout.trim() === '') return [];
  return r.stdout.split(/\s+/).filter(Boolean).map(Number);
}
