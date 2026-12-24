// commands.mjs: command parsing helpers (verb matching, directories a command touches).
// All matching runs on `code` (heredocs and quoted strings already neutralized, see normalize.mjs).

import { normalizePath } from './normalize.mjs';

/**
 * Regex source for "git" plus EVERY global option (git -p, --no-pager, -c k=v, -C dir,
 * --git-dir=x, --git-dir x, --bare, ...), ending after the whitespace before the subcommand.
 * Options that take a separate value are listed; any other dash word is a flag.
 */
export const GIT_PREFIX = String.raw`\bgit(?:\.exe)?(?:[ \t]+(?:-[cC][ \t]+\S+|--(?:git-dir|work-tree|namespace|super-prefix|config-env|attr-source)[ \t]+\S+|--?[A-Za-z][\w-]*(?:=\S+)?))*[ \t]+`;

/** Replace the {{GIT}} placeholder used in shell-regex patterns. */
export function expandPlaceholders(pattern) {
  return String(pattern).replaceAll('{{GIT}}', GIT_PREFIX);
}

/** Global options that consume the next token, per program (lowercase). */
export const DEFAULT_VALUE_OPTIONS = {
  git: ['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source'],
  npm: ['--prefix', '-C', '--workspace', '-w', '--registry'],
  pnpm: ['-C', '--dir', '--filter', '-F', '--workspace-root'],
  yarn: ['--cwd'],
  bun: ['--cwd'],
  docker: ['-H', '--host', '-c', '--context', '--config'],
  kubectl: ['-n', '--namespace', '--context', '--kubeconfig', '-s'],
  gh: ['-R', '--repo'],
};

const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', 'time', 'coproc', '&', '{', '}']);
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'nice', 'xargs', 'builtin', 'call', 'npx', 'bunx', 'cmd', 'corepack']);

/** Program name: last path segment, lowercase, without .exe/.cmd/.bat/.ps1 and a trailing @version (pnpm@9). */
export function baseName(token) {
  return String(token ?? '')
    .replace(/^.*[\\/]/, '')
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1)$/, '')
    .replace(/(?<=[\w.-])@[\w.^~-]+$/, '');
}

/** Index of the program token: skips keywords (then, do), VAR=x assignments and wrappers (sudo, env, corepack, ...). */
export function programIndex(values,{ cmdIsWrapper = true } = {}) {
  let i = 0;
  for (;;) {
    const t = values[i];
    if (t === undefined) return -1;
    if (KEYWORDS.has(t) || /^[A-Za-z_]\w*=/.test(t)) {
      i += 1;
      continue;
    }
    const name = baseName(t);
    if (WRAPPERS.has(name) && (cmdIsWrapper || name !== 'cmd')) {
      i += 1;
      while (
        values[i] !== undefined &&
        (values[i].startsWith('-') || /^\/[A-Za-z]$/.test(values[i]) || /^[A-Za-z_]\w*=/.test(values[i]))
      )
        i += 1;
      continue;
    }
    return i;
  }
}

/**
 * Split a quote-stripped command into simple commands. Separators: ; & | ( ) { } backtick newline.
 * @param {string} code
 * @returns {string[]}
 */
export function splitSimpleCommands(code) {
  return String(code ?? '')
    .split(/[;&|(){}`\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Find the program of one simple command, skipping keywords (then, do), VAR=x assignments and
 * wrappers (sudo, env, xargs, ...).
 * @param {string} simple
 * @returns {{program: string, args: string[], tokens: string[]} | null}
 */
export function parseSimple(simple) {
  const tokens = String(simple).trim().split(/\s+/).filter(Boolean);
  const i = programIndex(tokens);
  if (i < 0) return null;
  return { program: baseName(tokens[i]), args: tokens.slice(i + 1), tokens: tokens.slice(i) };
}

/** Skip option tokens at the head of args; returns the index of the first non-option token. */
export function skipOptions(args, valueOptions) {
  const vopts = new Set(valueOptions.map((o) => o.toLowerCase()));
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    const opt = args[i].toLowerCase();
    i += !opt.includes('=') && vopts.has(opt) ? 2 : 1;
  }
  return i;
}

/**
 * Does this simple command run `verbSpec`? verbSpec is words separated by spaces; each word may
 * list alternatives with `|` ("git push", "tofu|terraform state rm|mv"). Global options between
 * the program and the subcommand are skipped (git -C x -c k=v --no-pager push).
 * @param {string} simple
 * @param {string} verbSpec
 * @param {{valueOptions?: string[]}} [opts]
 * @returns {{rest: string} | null}
 */
export function matchVerb(simple, verbSpec, { valueOptions = [] } = {}) {
  const p = parseSimple(simple);
  if (!p) return null;
  const words = String(verbSpec)
    .trim()
    .split(/\s+/)
    .map((w) => w.toLowerCase().split('|'));
  if (!words[0].includes(p.program)) return null;
  let i = skipOptions(p.args, [...(DEFAULT_VALUE_OPTIONS[p.program] ?? []), ...valueOptions]);
  for (let w = 1; w < words.length; w += 1, i += 1) {
    const tok = p.args[i];
    if (tok === undefined || !words[w].includes(tok.toLowerCase())) return null;
  }
  return { rest: p.args.slice(i).join(' ') };
}

/**
 * A shell command that writes a file. Used by path-write on shell tools together with a
 * protected-path mention. `>` counts only as a redirect (not 2>&1, =>, ->).
 */
export const WRITE_VERB = new RegExp(
  [
    String.raw`(?<![0-9&=>-])>>?(?![&>])`,
    String.raw`\btee\b`,
    String.raw`\bsed\s+(?:-[a-z]*i|--in-place)`,
    String.raw`\bperl\s+-[a-z]*i`,
    String.raw`\bset-content\b`,
    String.raw`\badd-content\b`,
    String.raw`\bout-file\b`,
    String.raw`\bnew-item\b`,
    String.raw`\bremove-item\b`,
    String.raw`\bcopy-item\b`,
    String.raw`\bmove-item\b`,
    String.raw`\b(?:cp|mv|rm|copy|move|del|erase|rd|rmdir|ren|rename|truncate|sponge|ln|dd)\b`,
    // PowerShell default aliases and cmdlets for write, remove, move, copy, rename.
    String.raw`(?<![\w.-])(?:ri|sc|ac|ni|mi|cpi|rni|si|clc)(?![\w.-])`,
    String.raw`\b(?:set-itemproperty|clear-content|rename-item|clear-item|new-itemproperty)\b`,
    String.raw`\[(?:system\.)?io\.file\]::(?:write|append|delete|copy|move|replace|create|open)`,
    String.raw`\bwritefile(?:sync)?\b`,
    String.raw`\.write\(`,
    String.raw`\bopen\([^)]*['"][wa]`,
  ].join('|'),
  'i',
);

const CD_COMMANDS = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl']);

function unquote(token) {
  const m = token.match(/^(["'])(.*)\1$/s);
  return m ? m[2] : token;
}

function expandHome(d, env) {
  const home = env.HOME || env.USERPROFILE || '';
  return d
    .replace(/^~(?=$|[\\/])/, home)
    .replace(/^\$\{?HOME\}?/, home)
    .replace(/^\$env:USERPROFILE/i, home)
    .replace(/^%USERPROFILE%/i, home);
}

function collapse(p) {
  const m = p.match(/^([A-Za-z]:)?(\/?)(.*)$/s);
  const [, drive = '', root, rest] = m;
  const out = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (!root && !drive) out.push('..');
      continue;
    }
    out.push(seg);
  }
  return `${drive}${root}${out.join('/')}` || (root ? '/' : '.');
}

/**
 * Directories a command runs in or targets: the session cwd plus the targets of cd, pushd,
 * Set-Location and `git -C X`. Scope rules (main checkout, workspace) evaluate over all of them,
 * so `cd main && git restore .` is caught even when the session cwd is a workspace.
 * Relative targets resolve against the previously tracked directory.
 * @param {string} text heredoc-stripped command, quotes kept
 * @param {string} cwd
 * @param {{env?: object, windows?: boolean}} [opts]
 * @returns {string[]}
 */
export function commandDirs(text, cwd, { env = process.env, windows = process.platform === 'win32' } = {}) {
  const dirs = [];
  const seen = new Set();
  const norm = (d) => normalizePath(d, { windows });
  const add = (d) => {
    const key = d.toLowerCase();
    if (d && !seen.has(key)) {
      seen.add(key);
      dirs.push(d);
    }
  };
  const resolveDir = (d, cur) => {
    const n = norm(expandHome(d, env));
    if (n.startsWith('/') || /^[A-Za-z]:\//.test(n)) return collapse(n);
    return collapse(cur ? `${cur}/${n}` : n);
  };
  let cur = norm(cwd || '');
  add(cur);
  for (const simple of String(text ?? '').split(/[;&|\n]+/)) {
    // A subshell or group `(cd ws; npm i)` / `{ cd ws; ...}` still changes directory: drop the opener and closer.
    const tokens = (simple.replace(/^[\s({]+/, '').match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => unquote(t).replace(/[)}]+$/, ''));
    for (let k = 0; k < tokens.length; k += 1) {
      const name = baseName(tokens[k]);
      if (CD_COMMANDS.has(name)) {
        let t = k + 1;
        while (tokens[t] !== undefined && /^(?:-(?:path|literalpath)|\/d|-[LP])$/i.test(tokens[t])) t += 1;
        if (tokens[t] !== undefined && tokens[t] !== '-') {
          cur = resolveDir(tokens[t], cur);
          add(cur);
        }
        break;
      }
      if (name === 'git') {
        let t = k + 1;
        const vopts = new Set(DEFAULT_VALUE_OPTIONS.git.map((o) => o.toLowerCase()));
        while (tokens[t] !== undefined && tokens[t].startsWith('-')) {
          if (tokens[t] === '-C' && tokens[t + 1] !== undefined) {
            add(resolveDir(tokens[t + 1], cur));
            t += 2;
          } else if (!tokens[t].includes('=') && vopts.has(tokens[t].toLowerCase())) {
            t += 2;
          } else {
            t += 1;
          }
        }
        break;
      }
    }
  }
  return dirs;
}
