#!/usr/bin/env node
// guard.mjs: the PreToolUse hook entry of the agent guard.
//
// CLI:  node guard.mjs [--rules <project-file>] [--user-rules <file>] [--help]   reads the hook JSON on stdin (3 s timeout)
// API:  runGuard(input, options) and handleHookInput(stdinText, options) for tests and shims.
//
// Contract (DESIGN 3.9): deny = print {"hookSpecificOutput":{...permissionDecision:"deny"...}} and
// exit 0; allow = print nothing, exit 0; JSON is the only stdout. No rules file allows silently.
// A rules file that exists but cannot be used DENIES shell, file and agent tools. Garbage stdin
// allows (nothing to evaluate). An internal error follows failMode (critical rules fail closed).
// Never log secrets: nothing from the command line is written to stderr.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext } from './engine/context.mjs';
import { evaluate } from './engine/evaluate.mjs';
import { toolGroup } from './engine/kinds.mjs';
import { parseRulesText, resolveLayers } from './engine/packs.mjs';

export const RULES_REL = '.trust-pyramid/agent-guard.rules.json';
/** User-level rules file, relative to the home directory; override with TRUST_GUARD_USER_RULES. */
export const USER_RULES_REL = '.claude/trust-pyramid/agent-guard.rules.json';
export const USER_RULES_ENV = 'TRUST_GUARD_USER_RULES';
const STDIN_TIMEOUT_MS = 3000;

const HELP = `guard.mjs: PreToolUse agent guard.
Usage: node guard.mjs [--rules <project-file>] [--user-rules <file>] < hook-input.json
Rules files: the user file ~/${USER_RULES_REL} (override: ${USER_RULES_ENV}) plus ${RULES_REL} in CLAUDE_PROJECT_DIR,
else found by walking up from the hook cwd. The guard is active when either exists.
Allow prints nothing; deny prints the PreToolUse deny JSON. Exit 0 either way.
`;

/** JSON a hook prints to deny a tool call. */
export function denyJson(ruleId, reason) {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `[agent-guard:${ruleId}] ${reason}`,
    },
  });
}

/**
 * Locate the rules file. CLAUDE_PROJECT_DIR wins (it is fixed for the session), so an agent cannot
 * switch rule sets by creating a nested file and changing directory; the walk-up is only the
 * fallback for sessions started without it.
 * @returns {string | null}
 */
export function findRulesFile({ input = {}, env = process.env, cwd = process.cwd(), explicit } = {}) {
  if (explicit) return existsSync(explicit) ? resolve(explicit) : null;
  // The walk from CLAUDE_PROJECT_DIR covers a session opened in a subfolder of the project (a sub-repo of a
  // multi-repo folder) even after the agent `cd`s out of the tree.
  if (env.CLAUDE_PROJECT_DIR) {
    const fromProject = walkUp(resolve(env.CLAUDE_PROJECT_DIR));
    if (fromProject) return fromProject;
  }
  return walkUp(resolve(typeof input.cwd === 'string' && input.cwd ? input.cwd : cwd));
}

/** The nearest RULES_REL at or above dir, or null. */
function walkUp(start) {
  let dir = start;
  for (let i = 0; i < 40; i += 1) {
    const candidate = join(dir, ...RULES_REL.split('/'));
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * The user-level rules file: an explicit path, else TRUST_GUARD_USER_RULES, else ~/${USER_RULES_REL}.
 * The default location is under the home directory named by env USERPROFILE or HOME (else the OS home).
 * Returns null when the file does not exist; a TRUST_GUARD_USER_RULES override that points at a
 * missing file is a config error, see missingUserRulesOverride.
 * @returns {string | null}
 */
export function findUserRulesFile({ env = process.env, explicitUser } = {}) {
  const home = env.USERPROFILE || env.HOME || homedir();
  const path = explicitUser ?? (env[USER_RULES_ENV] ? env[USER_RULES_ENV] : join(home, ...USER_RULES_REL.split('/')));
  return existsSync(path) ? resolve(path) : null;
}

/**
 * The TRUST_GUARD_USER_RULES path when it is set but the file is missing (a typo or a deleted file
 * must not silently switch the user layer off), else null. An explicit path passed by the caller wins over the env.
 * @returns {string | null}
 */
export function missingUserRulesOverride({ env = process.env, explicitUser } = {}) {
  if (explicitUser !== undefined || !env[USER_RULES_ENV]) return null;
  return existsSync(env[USER_RULES_ENV]) ? null : resolve(env[USER_RULES_ENV]);
}

const slash = (p) => p.replaceAll(String.fromCharCode(92), '/');

function readLayer(path, root, kind) {
  let raw;
  try {
    raw = parseRulesText(readFileSync(path, 'utf8'));
  } catch (err) {
    return { error: `${kind} rules (${path}): ${err.message}` };
  }
  return { layer: { raw, root, path } };
}

/**
 * Load the user layer and the project layer and merge them (see references/rule-schema.md, "Layers").
 * @returns {{status: 'none'} | {status: 'ok', path: string, paths: string[], config: object} | {status: 'invalid', path: string, paths: string[], errors: string[]}}
 */
export function loadRules(opts = {}) {
  const projectPath = findRulesFile(opts);
  const userPath = findUserRulesFile(opts);
  const missing = missingUserRulesOverride(opts);
  if (missing) {
    const paths = [projectPath].filter(Boolean);
    return { status: 'invalid', path: projectPath ?? missing, paths: [missing, ...paths], errors: [`${USER_RULES_ENV} points at ${missing}, which does not exist; fix or unset the variable (the user rules layer is not skipped silently)`] };
  }
  if (!projectPath && !userPath) return { status: 'none' };
  const paths = [userPath, projectPath].filter(Boolean);
  const path = projectPath ?? userPath;
  const errors = [];
  const user = userPath ? readLayer(userPath, dirname(userPath), 'user') : null;
  const project = projectPath ? readLayer(projectPath, dirname(dirname(projectPath)), 'project') : null;
  for (const l of [user, project]) if (l?.error) errors.push(l.error);
  if (errors.length > 0) return { status: 'invalid', path, paths, errors };
  if (user) user.layer.protect = [slash(userPath), `${slash(dirname(userPath))}/**`];
  const res = resolveLayers({ user: user?.layer ?? null, project: project?.layer ?? null });
  return res.ok ? { status: 'ok', path, paths, config: res.config } : { status: 'invalid', path, paths, errors: res.errors };
}

/** One line per rule, for install-guard --check and diagnostics. */
export function summarizeRules(config) {
  return config.rules.map((r) => ({
    id: r.id,
    critical: r.critical === true,
    kind: r.match.kind,
    grant: r.grant ? (Array.isArray(r.grant) ? r.grant : [r.grant]).map((g) => `${g.source ?? 'typed'}/${g.window ?? 'last-message'}`).join(', ') : 'none',
    bypass: r.bypass ?? null,
  }));
}

const allow = (extra = {}) => ({ decision: 'allow', rule: null, reason: null, stdout: '', ...extra });
const deny = (rule, reason, extra = {}) => ({ decision: 'deny', rule, reason, stdout: `${denyJson(rule, reason)}\n`, ...extra });

/**
 * Decide one tool call.
 * @param {object} input PreToolUse hook input
 * @param {{env?: object, cwd?: string, rulesPath?: string, now?: () => number, overrides?: object, warn?: (m: string) => void}} [options]
 * @returns {Promise<{decision: 'allow'|'deny', rule: string|null, reason: string|null, stdout: string}>}
 */
export async function runGuard(input, options = {}) {
  const { env = process.env, cwd = process.cwd(), rulesPath, userRulesPath, now = Date.now, overrides = {}, warn = () => {} } = options;
  const loaded = loadRules({ input, env, cwd, explicit: rulesPath, explicitUser: userRulesPath });
  if (loaded.status === 'none') return allow();
  const group = toolGroup(input?.tool_name ?? '');
  if (loaded.status === 'invalid') {
    if (group === 'other') return allow();
    return deny(
      'rules-file-invalid',
      `The guard rules (${loaded.paths.join(', ')}) exist but cannot be used (${loaded.errors.slice(0, 3).join('; ')}). Nothing is allowed until it is fixed: ask the owner, or run "node skills/agent-guard/scripts/install-guard.mjs --repo . --check" to see every error.`,
    );
  }
  const { config } = loaded;
  try {
    const ctx = createContext({ input, env, config, now, overrides });
    const verdict = await evaluate(input, ctx, config, { warn });
    return verdict ? deny(verdict.rule, verdict.reason) : allow();
  } catch (err) {
    const closed = config.failMode === 'closed' || (config.failMode === undefined && config.rules.some((r) => r.critical));
    if (closed) {
      return deny('guard-internal-error', `The guard failed internally (${err instanceof Error ? err.message : String(err)}) and fails closed. Retry; if it persists, ask the owner.`);
    }
    warn(`agent-guard: internal error (${err instanceof Error ? err.message : String(err)}), allowing (failMode open)`);
    return allow();
  }
}

/**
 * Raw stdin text in, hook output out. Garbage stdin allows.
 * @returns {Promise<{stdout: string, stderr: string, exitCode: number}>}
 */
export async function handleHookInput(stdinText, options = {}) {
  let input;
  try {
    input = JSON.parse(stdinText);
  } catch {
    return { stdout: '', stderr: 'agent-guard: stdin is not JSON, allowing\n', exitCode: 0 };
  }
  if (!input || typeof input !== 'object') return { stdout: '', stderr: 'agent-guard: stdin is not an object, allowing\n', exitCode: 0 };
  let stderr = '';
  const res = await runGuard(input, { ...options, warn: (m) => { stderr += `${m}\n`; } });
  return { stdout: res.stdout, stderr, exitCode: 0 };
}

function readStdin(timeoutMs) {
  return new Promise((resolveText) => {
    const chunks = [];
    let done = false;
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.destroy();
      resolveText({ text: Buffer.concat(chunks).toString('utf8'), timedOut });
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => finish(false));
    process.stdin.on('error', () => finish(false));
  });
}

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(HELP);
    return;
  }
  const i = argv.indexOf('--rules');
  const rulesPath = i >= 0 ? argv[i + 1] : undefined;
  const u = argv.indexOf('--user-rules');
  const userRulesPath = u >= 0 ? argv[u + 1] : undefined;
  const { text, timedOut } = await readStdin(STDIN_TIMEOUT_MS);
  if (timedOut) {
    process.stderr.write('agent-guard: stdin timed out, allowing\n');
    return;
  }
  const res = await handleHookInput(text, { rulesPath, userRulesPath });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exitCode = res.exitCode;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) await main(process.argv.slice(2));
