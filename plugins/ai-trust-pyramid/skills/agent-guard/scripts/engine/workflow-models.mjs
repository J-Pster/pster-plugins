// workflow-models.mjs: the subagent-model rule for Workflow scripts. Fails closed.
//
// A script is source text, so the check is deliberately strict instead of clever:
//  - a script given by path (scriptPath, script_path, ...) is read from disk; unreadable means deny;
//  - every `model: "<literal>"` must name an allowed model and no forbidden one;
//  - `agent` used as a value (alias, argument, agent.call, destructuring) means deny: the model could
//    not be tied to a call;
//  - more agent( calls than allowed model literals means some call has no (or a computed) model;
//  - eval, Function, dynamic import/require and relative imports hide code from this check, so deny.

import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const SCRIPT_PATH_KEY = /^(?:script_?path|script_?file|workflow_?path|workflow_?file|path|file_?path|file)$/i;
const SCRIPT_FILE = /\.(?:[cm]?[jt]s|tsx?|jsx)$/i;

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Block and line comments removed (a `//` right after `:` is a URL, not a comment). */
function stripJsComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Same text with the CONTENT of string and template literals blanked, so words inside prompts are not code. */
function blankStrings(text) {
  return text.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, (m) => `${m[0]}${m[0]}`);
}

function nestedStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) nestedStrings(v, out);
  return out;
}

function scriptSources(ti, cwd) {
  const parts = [];
  const unreadable = [];
  for (const [key, value] of Object.entries(ti ?? {})) {
    if (typeof value !== 'string') {
      if (value && typeof value === 'object') parts.push(...nestedStrings(value));
      continue;
    }
    if (SCRIPT_PATH_KEY.test(key) && (SCRIPT_FILE.test(value) || /^script/i.test(key))) {
      const abs = isAbsolute(value) ? value : resolve(cwd || '.', value);
      try {
        parts.push(readFileSync(abs, 'utf8'));
      } catch {
        unreadable.push(value);
      }
    } else {
      parts.push(value);
    }
  }
  return { text: parts.join('\n'), unreadable };
}

/**
 * @param {object} toolInput Workflow tool input
 * @param {{allowed: string[], forbidden: string[], cwd?: string}} policy lowercase model words
 * @returns {string | null} deny detail, or null when the script is acceptable
 */
export function checkWorkflowModels(toolInput, { allowed, forbidden, cwd }) {
  const { text: raw, unreadable } = scriptSources(toolInput, cwd);
  if (unreadable.length > 0) return 'workflow script file could not be read, so its models cannot be checked';
  if (!/agent/i.test(raw)) return null;

  const code = stripJsComments(raw);
  const skeleton = blankStrings(code);

  const hidesCode =
    /(?<![\w$.])(?:eval|Function)\s*\(|\bnew\s+Function\b|(?:globalThis|window|self|global)\s*\[|\b(?:import|require)\s*\(/.test(skeleton) ||
    /\bfrom\s*['"]\.{1,2}\//.test(code);
  if (hidesCode)
    return 'workflow script uses eval, dynamic import or a relative module, which hides agent() calls from the model check';

  const calls = (skeleton.match(/(?<![\w$])agent\s*\(/g) ?? []).length;
  const valueRefs = (skeleton.match(/(?<![\w$])agent(?![\w$])(?!\s*\()/g) ?? []).length;
  if (valueRefs > 0) return 'workflow script uses agent as a value (alias, argument or property), so its model cannot be checked';
  if (calls === 0) return null;

  // Forbidden words are looked for in the raw text too (a comment naming one is denied: fail closed).
  const literal = (word) => new RegExp(`model\\s*:\\s*['"\`][^'"\`]*${esc(word)}`, 'i');
  if (forbidden.some((f) => literal(f).test(raw))) return 'workflow names a forbidden model';

  const literals = [...code.matchAll(/model\s*:\s*(['"`])([^'"`]*)\1/gi)].map((m) => m[2].toLowerCase());
  if (literals.some((l) => !allowed.some((a) => l.includes(a)))) return 'workflow names a model that is not allowed';
  if (calls > literals.length) return 'workflow agent() without an allowed model literal';
  return null;
}
