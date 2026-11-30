#!/usr/bin/env node
// Local service platform: one CLI to start, stop, restart, check and tail every local dev service
// of this repository, in dependency order, with health checks. Configuration: services.json next
// to this file (+ the gitignored services.local.json). Runtime state: run/ and logs/ (gitignored).
// Node 22+, no dependencies. Run `node svc.mjs help`.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeArgs, checkCompose } from './lib/compose.mjs';
import { ConfigError, expandTokens, loadConfig } from './lib/config.mjs';
import { commandSearchEnv, inheritedEnv } from './lib/config/environment.mjs';
import { parseEnvFile } from './lib/envfile.mjs';
import { dependentsOf, startPlan, stopOrder, topoOrder } from './lib/graph.mjs';
import { checkHttp, checkTcp } from './lib/health.mjs';
import { pickLanIp } from './lib/lanip.mjs';
import { followFile, tailFile } from './lib/logs.mjs';
import {
  findListenerPids,
  isPidAlive,
  killTree,
  resolveWindowsCommand,
  runForeground,
  spawnDetached,
} from './lib/proc.mjs';
import {
  acquireLock,
  bootTimeMs,
  clearPidFile,
  isFromPreviousBoot,
  readPidFile,
  readResult,
  statePaths,
  writePidFile,
  writeResult,
} from './lib/state.mjs';

const PLATFORM_DIR = dirname(fileURLToPath(import.meta.url));
const LOG_TAIL_ON_FAILURE = 40;

const USAGE = `Usage: node svc.mjs <command> [names...] [flags]

Commands:
  status  [names]          state of each service (healthy, unhealthy, stopped, done, failed)
  up      [names|all]      start the named services and everything they depend on, in order;
                           healthy services are skipped. No names means all.
  down    [names|all]      stop the named services (dependents first). No names means all.
  restart [names|all]      down, then up.
  logs    <name> [-f] [--lines N]   last N lines (default 80) of a service log; -f follows it.
  check                    validate services.json and the files it points to; print start order.
  help

Flags:
  --json                   machine-readable output on stdout (progress goes to stderr)`;

class UsageError extends Error {}

class StartFailure extends Error {
  constructor(name, reason) {
    super(`${name}: ${reason}`);
    this.service = name;
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (msg) => process.stderr.write(`[svc] ${msg}\n`);

function parseArgs(argv) {
  const out = { command: argv[0] ?? 'help', names: [], json: false, follow: false, lines: 80 };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '-f' || a === '--follow') out.follow = true;
    else if (a === '--lines') {
      const n = Number(argv[i + 1]);
      if (!Number.isInteger(n) || n <= 0) throw new UsageError('--lines needs a positive integer');
      out.lines = n;
      i += 1;
    } else if (a.startsWith('-')) throw new UsageError(`unknown flag ${a}`);
    else out.names.push(a);
  }
  if (out.names.includes('all')) out.names = [];
  return out;
}

function makeContext(config) {
  let lanIp = null;
  return {
    config,
    paths: statePaths(PLATFORM_DIR),
    byName: new Map(config.services.map((s) => [s.name, s])),
    tokens: {
      PROJECT_ROOT: config.root,
      LAN_IP: () => {
        lanIp ??= config.lanIp ?? pickLanIp(networkInterfaces());
        if (!lanIp) throw new Error('could not detect a LAN IPv4 for ${LAN_IP}; set "lanIp" in services.local.json');
        return lanIp;
      },
    },
  };
}

function requireKnown(ctx, names) {
  const unknown = names.filter((n) => !ctx.byName.has(n));
  if (unknown.length > 0) {
    throw new UsageError(`unknown service(s): ${unknown.join(', ')} (known: ${[...ctx.byName.keys()].join(', ')})`);
  }
}

const serviceDir = (ctx, svc) => resolve(ctx.config.root, svc.cwd);

function requireDir(ctx, svc) {
  const dir = serviceDir(ctx, svc);
  if (!existsSync(dir)) throw new StartFailure(svc.name, `cwd ${dir} does not exist`);
  return dir;
}

/** process.env, then envFile, then the literal "env" values (with placeholders expanded). */
function buildEnv(ctx, svc, dir) {
  const env = inheritedEnv();
  if (svc.envFile) {
    const path = resolve(dir, svc.envFile);
    if (!existsSync(path)) throw new StartFailure(svc.name, `envFile ${path} not found`);
    try {
      Object.assign(env, parseEnvFile(readFileSync(path, 'utf8'), path));
    } catch (err) {
      throw new StartFailure(svc.name, err.message);
    }
  }
  try {
    for (const [k, v] of Object.entries(svc.env)) env[k] = expandTokens(v, ctx.tokens);
  } catch (err) {
    throw new StartFailure(svc.name, `env: ${err.message}`);
  }
  return env;
}

function expandArgs(ctx, svc) {
  try {
    return svc.args.map((a) => expandTokens(a, ctx.tokens));
  } catch (err) {
    throw new StartFailure(svc.name, `args: ${err.message}`);
  }
}

/** Truncates the service log at the start of an attempt, so a failure tail never shows an old run. */
function resetLog(ctx, svc, line) {
  mkdirSync(ctx.paths.logDir, { recursive: true });
  const path = ctx.paths.logFile(svc.name);
  writeFileSync(path, `[svc] ${new Date().toISOString()} ${line}\n`);
  return path;
}

const appendLog = (path, line) => appendFileSync(path, `[svc] ${line}\n`);

// ---------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------

async function runChecks(ctx, svc, pidAlive) {
  const dir = serviceDir(ctx, svc);
  const results = await Promise.all(
    svc.health.map(async (check) => {
      switch (check.type) {
        case 'process':
          return { ok: pidAlive, detail: pidAlive ? 'process alive' : 'process not running' };
        case 'tcp':
          return checkTcp(check.host, check.port);
        case 'http':
          return checkHttp(expandTokens(check.url, ctx.tokens), check.expectStatus);
        case 'docker': {
          let env;
          try {
            env = buildEnv(ctx, svc, dir);
          } catch (err) {
            return { ok: false, running: false, detail: err.message };
          }
          return checkCompose(svc, dir, env);
        }
        default:
          throw new Error(`unhandled health check type ${check.type}`);
      }
    }),
  );
  return {
    ok: results.every((r) => r.ok),
    composeRunning: results.some((r) => r.running),
    detail: results.find((r) => !r.ok)?.detail ?? results.map((r) => r.detail).join('; '),
  };
}

/** Live process state of a "process" service, from its pid file. */
function processState(ctx, svc) {
  const meta = readPidFile(ctx.paths, svc.name);
  if (!meta) return { meta: null, alive: false, stale: false };
  if (isFromPreviousBoot(meta, bootTimeMs())) return { meta, alive: false, stale: true };
  const alive = isPidAlive(meta.pid);
  return { meta, alive, stale: !alive };
}

async function statusOf(ctx, svc) {
  const base = { name: svc.name, kind: svc.kind, port: svc.port ?? null, pid: null };
  if (svc.kind === 'oneshot') {
    const r = readResult(ctx.paths, svc.name);
    if (!r) return { ...base, state: 'never-run', healthy: null, detail: '-' };
    const state = r.code === 0 ? 'done' : 'failed';
    return { ...base, state, healthy: null, detail: `exit ${r.code ?? 'timeout'} at ${r.finishedAt}` };
  }
  if (svc.kind === 'process') {
    const p = processState(ctx, svc);
    const checks = await runChecks(ctx, svc, p.alive);
    const pid = p.alive ? p.meta.pid : null;
    if (checks.ok) {
      const detail = p.alive ? checks.detail : `${checks.detail} (not started by svc)`;
      return { ...base, pid, state: 'healthy', healthy: true, detail };
    }
    const stale = p.stale ? ` (stale pid file: pid ${p.meta.pid} is gone)` : '';
    return { ...base, pid, state: p.alive ? 'unhealthy' : 'stopped', healthy: false, detail: checks.detail + stale };
  }
  const checks = await runChecks(ctx, svc, false);
  const state = checks.ok ? 'healthy' : checks.composeRunning ? 'unhealthy' : 'stopped';
  return { ...base, state, healthy: checks.ok, detail: checks.detail };
}

// ---------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------

/**
 * Polls the health checks until they pass. A "process"-only check proves nothing at the instant of
 * spawn (a service that crashes 100 ms in is still alive then), so it must hold on 3 consecutive
 * polls, about 2 s; an http/tcp/docker check passing once is real evidence.
 */
async function waitHealthy(ctx, svc, pid) {
  const deadline = Date.now() + svc.timeoutSec * 1000;
  const required = svc.health.every((c) => c.type === 'process') ? 3 : 1;
  let passes = 0;
  for (;;) {
    if (pid !== null && !isPidAlive(pid)) throw new StartFailure(svc.name, 'process exited during startup');
    const checks = await runChecks(ctx, svc, pid !== null);
    passes = checks.ok ? passes + 1 : 0;
    if (passes >= required) return checks;
    if (Date.now() > deadline) {
      throw new StartFailure(svc.name, `not healthy after ${svc.timeoutSec}s: ${checks.detail}`);
    }
    await sleep(1000);
  }
}

async function startProcess(ctx, svc, status) {
  if (status.state === 'healthy') return { action: 'skipped', detail: 'already healthy' };
  const p = processState(ctx, svc);
  if (p.alive) {
    say(`${svc.name}: running as pid ${p.meta.pid} but not healthy yet; waiting`);
    await waitHealthy(ctx, svc, p.meta.pid);
    return { action: 'waited', pid: p.meta.pid };
  }
  if (p.meta) clearPidFile(ctx.paths, svc.name);
  const logPath = resetLog(ctx, svc, `starting ${svc.name}`);
  if (svc.port) {
    const holders = findListenerPids(svc.port);
    if (holders.length > 0) {
      throw new StartFailure(
        svc.name,
        `port ${svc.port} is already in use by pid ${holders.join(', ')}, which svc did not start. ` +
          `Stop that process, or run "node svc.mjs down ${svc.name}" to free the port.`,
      );
    }
  }
  const dir = requireDir(ctx, svc);
  const env = buildEnv(ctx, svc, dir);
  const args = expandArgs(ctx, svc);
  const commandLine = [svc.command, ...args].join(' ');
  appendLog(logPath, `command: ${commandLine} (cwd ${dir})`);
  const pid = await spawnDetached({ command: svc.command, args, cwd: dir, env, logPath });
  writePidFile(ctx.paths, svc.name, { pid, startedAt: Date.now(), command: commandLine });
  try {
    await waitHealthy(ctx, svc, pid);
  } catch (err) {
    // A process that died is no longer ours to track; one still alive (slow or stuck) keeps its
    // pid file so `down` can kill it.
    if (!isPidAlive(pid)) clearPidFile(ctx.paths, svc.name);
    throw err;
  }
  return { action: 'started', pid };
}

async function runCompose(ctx, svc, verb, extraArgs) {
  const args = [...composeArgs(svc), verb, ...extraArgs, ...svc.composeServices];
  const logPath = resetLog(ctx, svc, `docker ${args.join(' ')}`);
  const dir = requireDir(ctx, svc);
  const file = resolve(dir, svc.composeFile);
  if (!existsSync(file)) throw new StartFailure(svc.name, `composeFile ${file} not found`);
  const env = buildEnv(ctx, svc, dir);
  const r = await runForeground({ command: 'docker', args, cwd: dir, env, logPath, timeoutMs: svc.timeoutSec * 1000 });
  if (r.timedOut) throw new StartFailure(svc.name, `docker compose ${verb} did not finish within ${svc.timeoutSec}s`);
  if (r.code !== 0) throw new StartFailure(svc.name, `docker compose ${verb} exited with code ${r.code}`);
}

async function startCompose(ctx, svc, status) {
  if (status.state === 'healthy') return { action: 'skipped', detail: 'already healthy' };
  await runCompose(ctx, svc, 'up', ['-d']);
  await waitHealthy(ctx, svc, null);
  return { action: 'started' };
}

async function runOneshot(ctx, svc) {
  const logPath = resetLog(ctx, svc, `running ${svc.name}`);
  const dir = requireDir(ctx, svc);
  const env = buildEnv(ctx, svc, dir);
  const args = expandArgs(ctx, svc);
  appendLog(logPath, `command: ${[svc.command, ...args].join(' ')} (cwd ${dir})`);
  const started = Date.now();
  const r = await runForeground({
    command: svc.command,
    args,
    cwd: dir,
    env,
    logPath,
    timeoutMs: svc.timeoutSec * 1000,
  });
  writeResult(ctx.paths, svc.name, {
    code: r.timedOut ? null : r.code,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  });
  if (r.timedOut) throw new StartFailure(svc.name, `did not finish within ${svc.timeoutSec}s and was killed`);
  if (r.code !== 0) throw new StartFailure(svc.name, `exited with code ${r.code}`);
  return { action: 'ran', detail: `exit 0 in ${Math.round((Date.now() - started) / 1000)}s` };
}

/**
 * Which oneshots of the plan run, so `up` stays idempotent. A oneshot runs when it was named on
 * the command line, when a DIRECT dependent in the plan is not healthy (or is a oneshot that
 * runs), or, when nothing depends on it, when its last run did not succeed. Walks the plan
 * backwards so a dependent's decision is known first.
 */
function oneshotsToRun(ctx, named, plan, statuses) {
  const run = new Set();
  for (const name of [...plan].reverse()) {
    if (ctx.byName.get(name).kind !== 'oneshot') continue;
    const direct = plan.filter((d) => ctx.byName.get(d).dependsOn.includes(name));
    const last = readResult(ctx.paths, name);
    const needed =
      named.includes(name) ||
      direct.some((d) => run.has(d) || (statuses.has(d) && statuses.get(d).state !== 'healthy')) ||
      (direct.length === 0 && last?.code !== 0);
    if (needed) run.add(name);
  }
  return run;
}

async function cmdUp(ctx, names) {
  const requested = names.length > 0 ? names : ctx.config.services.map((s) => s.name);
  const plan = startPlan(ctx.config.services, requested);
  say(`start order: ${plan.join(' -> ')}`);
  const long = plan.map((n) => ctx.byName.get(n)).filter((s) => s.kind !== 'oneshot');
  const statuses = new Map((await Promise.all(long.map((s) => statusOf(ctx, s)))).map((s) => [s.name, s]));
  const oneshots = oneshotsToRun(ctx, names, plan, statuses);
  const results = [];
  for (const name of plan) {
    const svc = ctx.byName.get(name);
    try {
      let result;
      if (svc.kind === 'oneshot') {
        if (oneshots.has(name)) {
          say(`${name}: running`);
          result = await runOneshot(ctx, svc);
        } else {
          result = { action: 'skipped', detail: 'not needed: its dependents are healthy or it already succeeded' };
        }
      } else {
        if (statuses.get(name).state !== 'healthy') say(`${name}: starting`);
        result =
          svc.kind === 'process'
            ? await startProcess(ctx, svc, statuses.get(name))
            : await startCompose(ctx, svc, statuses.get(name));
      }
      say(`${name}: ${result.action}${result.detail ? ` (${result.detail})` : ''}`);
      results.push({ name, ok: true, ...result });
    } catch (err) {
      if (!(err instanceof StartFailure)) throw err;
      const logPath = ctx.paths.logFile(name);
      const notStarted = plan.slice(plan.indexOf(name) + 1);
      return { ok: false, results, failed: { name, reason: err.reason, logPath, logTail: failureTail(ctx, svc) }, notStarted };
    }
  }
  return { ok: true, results, failed: null, notStarted: [] };
}

function failureTail(ctx, svc) {
  return tailFile(ctx.paths.logFile(svc.name), LOG_TAIL_ON_FAILURE);
}

// ---------------------------------------------------------------------------------------------
// Stop
// ---------------------------------------------------------------------------------------------

async function waitPortFree(port, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const holders = findListenerPids(port);
    if (holders.length === 0) return;
    if (Date.now() > deadline) throw new Error(`port ${port} is still held by pid ${holders.join(', ')} after kill`);
    await sleep(250);
  }
}

async function stopProcess(ctx, svc) {
  const p = processState(ctx, svc);
  let killed = false;
  if (p.alive) killed = killTree(p.meta.pid);
  if (p.meta) clearPidFile(ctx.paths, svc.name);
  if (svc.port) {
    // Orphans (a dev server whose runner died) and processes started outside svc keep the port.
    for (const pid of findListenerPids(svc.port)) killed = killTree(pid) || killed;
    await waitPortFree(svc.port);
  }
  return { action: killed ? 'stopped' : 'not running', detail: p.stale ? 'removed stale pid file' : undefined };
}

async function stopService(ctx, svc) {
  if (svc.kind === 'oneshot') return { action: 'skipped', detail: 'oneshot, nothing to stop' };
  if (svc.kind === 'process') return stopProcess(ctx, svc);
  await runCompose(ctx, svc, 'stop', []);
  return { action: 'stopped' };
}

async function cmdDown(ctx, names) {
  const requested = names.length > 0 ? names : ctx.config.services.map((s) => s.name);
  const order = stopOrder(ctx.config.services, requested);
  for (const name of requested) {
    const left = dependentsOf(ctx.config.services, name).filter((d) => !requested.includes(d));
    if (left.length > 0) say(`warning: ${left.join(', ')} depend(s) on ${name} and will keep running`);
  }
  const results = [];
  let ok = true;
  for (const name of order) {
    const svc = ctx.byName.get(name);
    try {
      const result = await stopService(ctx, svc);
      say(`${name}: ${result.action}${result.detail ? ` (${result.detail})` : ''}`);
      results.push({ name, ok: true, ...result });
    } catch (err) {
      ok = false;
      const reason = err instanceof StartFailure ? err.reason : err.message;
      say(`${name}: FAILED to stop: ${reason}`);
      results.push({ name, ok: false, action: 'failed', detail: reason });
    }
  }
  return { ok, results };
}

// ---------------------------------------------------------------------------------------------
// Logs, check, output
// ---------------------------------------------------------------------------------------------

async function cmdLogs(ctx, name, { lines, follow }) {
  const svc = ctx.byName.get(name);
  if (svc.kind === 'docker-compose') {
    const args = [...composeArgs(svc), 'logs', '--tail', String(lines), ...(follow ? ['-f'] : []), ...svc.composeServices];
    const dir = requireDir(ctx, svc);
    const child = spawn('docker', args, { cwd: dir, env: buildEnv(ctx, svc, dir), stdio: 'inherit' });
    const code = await new Promise((r, reject) => {
      child.once('error', reject);
      child.once('exit', r);
    });
    if (code !== 0) throw new Error(`docker ${args.join(' ')} exited with code ${code}`);
    return;
  }
  const path = ctx.paths.logFile(name);
  if (!existsSync(path)) say(`${name}: no log yet at ${path}`);
  for (const line of tailFile(path, lines)) process.stdout.write(`${line}\n`);
  if (!follow) return;
  const stop = followFile(path, (line) => process.stdout.write(`${line}\n`));
  await new Promise((r) => process.once('SIGINT', r));
  stop();
}

function commandOnPath(command) {
  if (process.platform === 'win32') {
    return resolveWindowsCommand(command, { ...commandSearchEnv(), exists: existsSync }) !== null;
  }
  if (command.includes('/')) return existsSync(command);
  return (commandSearchEnv().pathEnv ?? '').split(delimiter).some((d) => d && existsSync(join(d, command)));
}

function cmdCheck(ctx) {
  const problems = [];
  for (const svc of ctx.config.services) {
    const dir = serviceDir(ctx, svc);
    if (!existsSync(dir)) {
      problems.push(`${svc.name}: cwd ${dir} does not exist`);
      continue;
    }
    if (svc.envFile && !existsSync(resolve(dir, svc.envFile))) {
      problems.push(`${svc.name}: envFile ${resolve(dir, svc.envFile)} not found`);
    }
    if (svc.kind === 'docker-compose') {
      if (!existsSync(resolve(dir, svc.composeFile))) problems.push(`${svc.name}: composeFile ${resolve(dir, svc.composeFile)} not found`);
      if (!commandOnPath('docker')) problems.push(`${svc.name}: docker is not on PATH`);
    } else if (!commandOnPath(svc.command)) {
      problems.push(`${svc.name}: command "${svc.command}" is not on PATH`);
    }
  }
  return { ok: problems.length === 0, order: topoOrder(ctx.config.services), problems };
}

function printTable(rows) {
  const cols = ['name', 'kind', 'state', 'port', 'pid', 'detail'];
  const cells = rows.map((r) => cols.map((c) => String(r[c] ?? '-')));
  const widths = cols.map((c, i) => Math.max(c.length, ...cells.map((row) => (i === cols.length - 1 ? 0 : row[i].length))));
  const fmt = (row) => row.map((v, i) => (i === cols.length - 1 ? v : v.padEnd(widths[i]))).join('  ');
  console.log(fmt(cols.map((c) => c.toUpperCase())));
  for (const row of cells) console.log(fmt(row));
}

function printUpFailure(report) {
  const f = report.failed;
  console.error(`\n[svc] FAILED: ${f.name}: ${f.reason}`);
  if (report.notStarted.length > 0) console.error(`[svc] not started because of it: ${report.notStarted.join(', ')}`);
  if (f.logTail.length === 0) return;
  console.error(`[svc] last ${f.logTail.length} lines of ${f.logPath}:`);
  for (const line of f.logTail) console.error(`  | ${line}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === 'help' || args.command === '--help') {
    console.log(USAGE);
    return 0;
  }
  const ctx = makeContext(loadConfig(PLATFORM_DIR));
  requireKnown(ctx, args.names);
  const out = (value) => console.log(JSON.stringify(value, null, 2));

  switch (args.command) {
    case 'status': {
      const list = args.names.length > 0 ? args.names.map((n) => ctx.byName.get(n)) : ctx.config.services;
      const rows = await Promise.all(list.map((s) => statusOf(ctx, s)));
      if (args.json) out(rows);
      else printTable(rows);
      return 0;
    }
    case 'up':
    case 'down':
    case 'restart': {
      const release = await acquireLock(ctx.paths, {
        onWait: (pid) => say(`waiting for another svc command (pid ${pid}) to finish`),
      });
      try {
        let report;
        if (args.command === 'down') report = await cmdDown(ctx, args.names);
        else {
          const down = args.command === 'restart' ? await cmdDown(ctx, args.names) : null;
          report = down && !down.ok ? { ...down, failed: null, notStarted: [] } : await cmdUp(ctx, args.names);
        }
        if (args.json) out(report);
        else if (report.failed) printUpFailure(report);
        return report.ok ? 0 : 1;
      } finally {
        release();
      }
    }
    case 'logs': {
      if (args.names.length !== 1) throw new UsageError('logs needs exactly one service name');
      await cmdLogs(ctx, args.names[0], args);
      return 0;
    }
    case 'check': {
      const report = cmdCheck(ctx);
      if (args.json) out(report);
      else {
        console.log(`start order: ${report.order.join(' -> ')}`);
        for (const p of report.problems) console.log(`problem: ${p}`);
        console.log(report.ok ? 'check: OK' : `check: ${report.problems.length} problem(s)`);
      }
      return report.ok ? 0 : 1;
    }
    default:
      throw new UsageError(`unknown command "${args.command}"`);
  }
}

try {
  process.exitCode = await main();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exitCode = 2;
  } else if (err instanceof UsageError) {
    console.error(`svc: ${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
  } else {
    console.error(`svc: ${err.stack ?? err.message}`);
    process.exitCode = 1;
  }
}
