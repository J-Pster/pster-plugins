#!/usr/bin/env node
// stop-gate: Stop hook registered by hooks/hooks.json.
//
// Contract (DESIGN 4.1, D4, D10):
// - Reads .trust-pyramid/config.json found like the guard finds its rules file: CLAUDE_PROJECT_DIR,
//   else a walk up from the hook input `cwd` (else process.cwd()). No file or no stopGate.command:
//   print nothing, exit 0 (inert).
// - stopGate: { command: string, onlyWhenChanged?: boolean (default true), timeoutSeconds?: number (default 300, at most 590) }.
// - stop_hook_active true in the input: exit 0 (never loop on our own continuation).
// - onlyWhenChanged: "changed" means a non-empty `git status --porcelain` OR a HEAD that differs from
//   the HEAD recorded the last time the gate passed (file <git-dir>/trust-pyramid-stop-gate-head),
//   so an agent that commits before stopping is still gated. No record or a git failure counts as
//   changed. The gate is a one-shot nudge (stop_hook_active yields); CI is the real gate.
// - SECURITY: stopGate.command runs through a shell from the repo's own config. Enable the plugin
//   only for repositories you trust.
// - Command fails or times out: write the last 60 lines of its output plus the rerun command to
//   stderr and exit 2, which sends the agent back to work (the harness caps consecutive blocks).
// - A config file that exists but is unparsable or malformed exits 2 with a message (fail loud).
// Exit codes: 0 pass or inert, 2 block.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONFIG_REL = '.trust-pyramid/config.json';
const HEAD_FILE = 'trust-pyramid-stop-gate-head';
const TAIL_LINES = 60;
const DEFAULT_TIMEOUT_S = 300;
// hooks.json gives the Stop hook 600 s; stay below it so the gate can print its output tail.
const MAX_TIMEOUT_S = 590;

const HELP = `stop-gate.mjs: Stop hook.
Reads ${CONFIG_REL}; runs stopGate.command when the tree changed; exit 2 sends the agent back to work.
Inert without stopGate.command.
`;

function parseInput(stdin) {
  try {
    const v = JSON.parse(stdin);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function tail(text, n) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).join('\n');
}

const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

function headState(projectDir) {
  const head = git(projectDir, ['rev-parse', 'HEAD']);
  const dir = git(projectDir, ['rev-parse', '--absolute-git-dir']);
  if (head.error || head.status !== 0 || dir.error || dir.status !== 0) return null;
  return { head: head.stdout.trim(), file: join(dir.stdout.trim(), HEAD_FILE) };
}

function treeChanged(projectDir) {
  const r = git(projectDir, ['status', '--porcelain']);
  if (r.error || r.status !== 0) return true;
  if (r.stdout.trim() !== '') return true;
  const state = headState(projectDir);
  if (!state) return true;
  try {
    return readFileSync(state.file, 'utf8').trim() !== state.head;
  } catch {
    return true;
  }
}

/** Record HEAD after a passing run so an unchanged clean tree is skipped next time. Best effort. */
function recordPass(projectDir) {
  const state = headState(projectDir);
  if (!state) return;
  try {
    writeFileSync(state.file, `${state.head}\n`);
  } catch {
    // not recorded: the next stop simply runs the gate again
  }
}

/** Same discovery as the guard's findRulesFile: walk up from CLAUDE_PROJECT_DIR first, then from cwd. */
function findConfigFile(env, startDir) {
  if (env.CLAUDE_PROJECT_DIR) {
    const fromProject = walkUp(CONFIG_REL.split('/'), env.CLAUDE_PROJECT_DIR);
    if (fromProject) return fromProject;
  }
  return walkUp(CONFIG_REL.split('/'), startDir);
}

function walkUp(rel, start) {
  let dir = resolve(start);
  for (let i = 0; i < 40; i += 1) {
    const candidate = join(dir, ...rel);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * @param {{stdin: string, env?: object, cwd?: string}} opts
 * @returns {{stderr: string, code: number}}
 */
export function run({ stdin, env = process.env, cwd = process.cwd() }) {
  const input = parseInput(stdin);
  if (input.stop_hook_active === true) return { stderr: '', code: 0 };
  const configPath = findConfigFile(env, (typeof input.cwd === 'string' && input.cwd) || cwd);
  if (!configPath) return { stderr: '', code: 0 };
  const projectDir = dirname(dirname(configPath));

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err) {
    return { stderr: `[stop-gate] ${CONFIG_REL} is not valid JSON (${err.message}). Fix the file; the stop gate cannot run.\n`, code: 2 };
  }
  const gate = config && typeof config === 'object' ? config.stopGate : undefined;
  if (gate === undefined || gate === null) return { stderr: '', code: 0 };
  if (typeof gate !== 'object' || Array.isArray(gate)) {
    return { stderr: `[stop-gate] "stopGate" in ${CONFIG_REL} must be an object like {"command": "npm test"}.\n`, code: 2 };
  }
  if (gate.command === undefined) return { stderr: '', code: 0 };
  if (typeof gate.command !== 'string' || gate.command.trim() === '') {
    return { stderr: `[stop-gate] "stopGate.command" in ${CONFIG_REL} must be a non-empty string.\n`, code: 2 };
  }
  if (gate.timeoutSeconds !== undefined && !(Number.isFinite(gate.timeoutSeconds) && gate.timeoutSeconds > 0)) {
    return { stderr: `[stop-gate] "stopGate.timeoutSeconds" in ${CONFIG_REL} must be a positive number.\n`, code: 2 };
  }
  if (gate.timeoutSeconds !== undefined && gate.timeoutSeconds > MAX_TIMEOUT_S) {
    return { stderr: `[stop-gate] "stopGate.timeoutSeconds" in ${CONFIG_REL} must be at most ${MAX_TIMEOUT_S}: hooks.json caps the Stop hook at 600 seconds, and the harness would kill the gate before it could print the output tail.\n`, code: 2 };
  }
  if (gate.onlyWhenChanged !== undefined && typeof gate.onlyWhenChanged !== 'boolean') {
    return { stderr: `[stop-gate] "stopGate.onlyWhenChanged" in ${CONFIG_REL} must be true or false.\n`, code: 2 };
  }
  const timeoutS = gate.timeoutSeconds ?? DEFAULT_TIMEOUT_S;
  const onlyWhenChanged = gate.onlyWhenChanged !== false;
  if (onlyWhenChanged && !treeChanged(projectDir)) return { stderr: '', code: 0 };

  const child = spawnSync(gate.command, {
    cwd: projectDir,
    shell: true,
    encoding: 'utf8',
    timeout: timeoutS * 1000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = child.error && child.error.code === 'ETIMEDOUT';
  if (!child.error && child.status === 0) {
    recordPass(projectDir);
    return { stderr: '', code: 0 };
  }

  const output = `${child.stdout || ''}${child.stderr || ''}`;
  const reason = timedOut
    ? `timed out after ${timeoutS}s`
    : child.error
      ? `could not start (${child.error.message})`
      : `exited with ${child.status}`;
  const msg =
    `[stop-gate] The stop gate command failed (${reason}): ${gate.command}\n` +
    `Last ${TAIL_LINES} lines of output:\n${tail(output, TAIL_LINES)}\n` +
    `Fix the root cause, then rerun: ${gate.command}\n`;
  return { stderr: msg, code: 2 };
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  if (process.argv.includes('--help')) {
    process.stdout.write(HELP);
    process.exit(0);
  }
  const res = run({ stdin: await readStdin() });
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.code);
}
