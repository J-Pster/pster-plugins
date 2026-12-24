#!/usr/bin/env node
// agent-guard-entry: PreToolUse shim registered by hooks/hooks.json.
//
// Contract (DESIGN 4.1, D4, D10):
// - The guard is active when EITHER rules file exists: the user file (~/.claude/trust-pyramid/agent-guard.rules.json,
//   override TRUST_GUARD_USER_RULES) or the project file .trust-pyramid/agent-guard.rules.json, found with the same discovery
//   as the engine (findRulesFile from guard.mjs): CLAUDE_PROJECT_DIR, else a walk up from the `cwd`
//   of the hook input (else process.cwd()), so a subdirectory cwd cannot make the shim inert.
// - Neither file: print nothing, exit 0 (inert). Garbage stdin is also silent in that case.
//   Exception: the file is tracked at git HEAD but missing in the work tree (deleted to switch the
//   guard off). That denies everything until the file is restored.
// - Rules file present: run skills/agent-guard/scripts/guard.mjs as a child process with the
//   same stdin and relay its stdout and exit code.
// - The guard missing, crashing, exiting with a code other than 0 or 2, or printing something
//   that is not a JSON object: deny with a message, unless the rules file says failMode "open".
// - An unparsable rules file denies (rules exist but cannot be read: no evidence of safety).
// Exit codes: 0 allow or deny-through-JSON, 2 is relayed from the guard unchanged.
// Never writes state under the plugin root.

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findRulesFile, findUserRulesFile, missingUserRulesOverride } from '../skills/agent-guard/scripts/guard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_GUARD = resolve(HERE, '..', 'skills', 'agent-guard', 'scripts', 'guard.mjs');
export const RULES_REL = '.trust-pyramid/agent-guard.rules.json';
const GUARD_TIMEOUT_MS = 12000;

const HELP = `agent-guard-entry.mjs: PreToolUse hook shim.
Reads the hook JSON on stdin. Inert unless a rules file exists: the user file (~/.claude/trust-pyramid/agent-guard.rules.json,
env TRUST_GUARD_USER_RULES) or ${RULES_REL} in the project.
Delegates to skills/agent-guard/scripts/guard.mjs; denies on a broken guard unless failMode is "open".
`;

function deny(message) {
  const out = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `[agent-guard:entry] ${message}`,
    },
  };
  return { stdout: JSON.stringify(out) + '\n', stderr: '', code: 0 };
}

function silent() {
  return { stdout: '', stderr: '', code: 0 };
}

function parseInput(stdin) {
  try {
    const v = JSON.parse(stdin);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function isJsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  } catch {
    return false;
  }
}

/** True when the rules file is committed at HEAD of the repo containing dir. A git failure means false. */
function rulesTrackedAtHead(dir) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' });
  if (top.error || top.status !== 0) return false;
  const r = spawnSync('git', ['cat-file', '-e', `HEAD:${RULES_REL}`], { cwd: top.stdout.trim(), encoding: 'utf8' });
  return !r.error && r.status === 0;
}

/**
 * Pure-ish entry point used by the CLI and by tests.
 * @param {{stdin: string, env?: object, guardPath?: string, cwd?: string}} opts
 * @returns {{stdout: string, stderr: string, code: number}}
 */
export function run({ stdin, env = process.env, guardPath = DEFAULT_GUARD, cwd = process.cwd() }) {
  const input = parseInput(stdin);
  const rulesPath = findRulesFile({ input, env, cwd });
  const userPath = findUserRulesFile({ env });
  const missingUser = missingUserRulesOverride({ env });
  if (missingUser) {
    return deny(`TRUST_GUARD_USER_RULES points at ${missingUser}, which does not exist, so the user rules layer cannot load. Fix or unset the variable; nothing is allowed until then.`);
  }
  if (!rulesPath) {
    const hint = env.CLAUDE_PROJECT_DIR || (typeof input.cwd === 'string' && input.cwd) || cwd;
    if (existsSync(hint) && rulesTrackedAtHead(hint)) {
      return deny(`${RULES_REL} is tracked in git but missing from the work tree, so the guard cannot run. Restore it (git restore ${RULES_REL}); nothing is allowed until then.`);
    }
    if (!userPath) return silent();
  }

  // failMode: when a user rules file exists only its value counts (default closed): a project file
  // must not weaken it when the engine itself cannot run. Without a user file the project's value counts.
  let failMode = 'closed';
  const modes = [];
  for (const [path, label] of [[userPath, 'user rules'], [rulesPath, RULES_REL]]) {
    if (!path) continue;
    try {
      const rules = JSON.parse(readFileSync(path, 'utf8'));
      if (path === userPath || !userPath) modes.push(rules?.failMode);
    } catch (err) {
      return deny(`${label} (${path}) exists but cannot be parsed (${err.message}). Fix the JSON or delete the file to turn that layer off; nothing is allowed until then.`);
    }
  }
  if ((modes.find((m) => m !== undefined) ?? 'closed') === 'open') failMode = 'open';

  const broken = (why) =>
    failMode === 'open'
      ? silent()
      : deny(`${why} Restore skills/agent-guard in the plugin or set "failMode": "open" in the rules file.`);

  if (!existsSync(guardPath)) return broken('The agent-guard engine script is missing.');

  const child = spawnSync(process.execPath, [guardPath], {
    input: stdin,
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
    env: rulesPath ? { ...env, CLAUDE_PROJECT_DIR: dirname(dirname(rulesPath)) } : env,
  });
  if (child.error) return broken(`The agent-guard engine could not run (${child.error.message}).`);
  if (child.status === 2) return { stdout: child.stdout || '', stderr: child.stderr || '', code: 2 };
  if (child.status !== 0) return broken(`The agent-guard engine crashed (exit ${child.status}).`);
  const out = child.stdout || '';
  if (out.trim() === '') return silent();
  if (!isJsonObject(out.trim())) return broken('The agent-guard engine printed output that is not a JSON object.');
  return { stdout: out, stderr: '', code: 0 };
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
  const stdin = await readStdin();
  const res = run({ stdin });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.code);
}
