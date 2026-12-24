// normalize.mjs: shell command normalization shared by EVERY shell rule.
//
// Pipeline (see references/normalization-pipeline.md):
//   raw command --stripHeredocBodies--> text --stripQuoted--> code
// `text` keeps quotes (use it when the evidence lives inside quotes: secret ids, paths).
// `code` has quoted strings emptied, so `grep "git push" notes.md` is not a push.
// Heredoc bodies, PowerShell here-strings and quoted strings are DATA, not commands.

import { existsSync, realpathSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';

const HEREDOC_RE = /(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1/g;

/**
 * Drop heredoc bodies and PowerShell here-string bodies. A real command after the
 * terminator line is kept (and therefore still checked).
 * @param {string} command
 * @returns {string}
 */
export function stripHeredocBodies(command) {
  const lines = String(command ?? '').split(/\r?\n/);
  const out = [];
  const pending = [];
  let psCloser = null;
  for (const line of lines) {
    if (psCloser) {
      if (line.startsWith(psCloser)) {
        // PowerShell allows code after the terminator (`'@ | Out-Null; git push`): keep and check it.
        const rest = line.slice(psCloser.length);
        psCloser = null;
        if (rest.trim() !== '') out.push(rest);
      }
      continue;
    }
    if (pending.length > 0) {
      if (line.trim() === pending[0]) pending.shift();
      continue;
    }
    const ps = line.match(/@(['"])[ \t]*$/);
    // The opener becomes an empty here-string (@'') so no dangling quote swallows code after the closer.
    out.push(ps ? line.replace(/@(['"])[ \t]*$/, '@$1$1') : line);
    for (const m of line.matchAll(HEREDOC_RE)) pending.push(m[2]);
    if (ps) psCloser = `${ps[1]}@`;
  }
  return out.join('\n');
}

function readDouble(s, start) {
  let j = start + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\' && /["\\$`]/.test(s[j + 1] ?? '')) {
      j += 2;
      continue;
    }
    if (c === '`' && s[j + 1] === '"') {
      j += 2;
      continue;
    }
    if (c === '"') return { content: s.slice(start + 1, j), end: j + 1 };
    j += 1;
  }
  return { content: s.slice(start + 1), end: s.length };
}

/** Bodies of `$(...)` and backtick substitutions inside a double-quoted string. */
function substitutions(content) {
  const bodies = [];
  for (let i = 0; i < content.length; i += 1) {
    const c = content[i];
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c === '$' && content[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < content.length && depth > 0; j += 1) {
        if (content[j] === '(') depth += 1;
        else if (content[j] === ')') depth -= 1;
      }
      bodies.push(content.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    } else if (c === '`') {
      const end = content.indexOf('`', i + 1);
      const stop = end === -1 ? content.length : end;
      bodies.push(content.slice(i + 1, stop));
      i = stop;
    }
  }
  return bodies;
}

const PLAIN_WORD = /^[\w.+-]+$/;

/** Where a quote opened at `start` closes (contentEnd is the index of the closing quote). */
function readQuoteEnd(s, start) {
  const q = s[start];
  if (q === "'") {
    const close = s.indexOf("'", start + 1);
    return close === -1 ? { closed: false, contentEnd: s.length, end: s.length } : { closed: true, contentEnd: close, end: close + 1 };
  }
  const { end } = readDouble(s, start);
  const closed = end > start + 1 && s[end - 1] === '"';
  return closed ? { closed: true, contentEnd: end - 1, end } : { closed: false, contentEnd: s.length, end: s.length };
}

function atCommandPosition(out) {
  const t = out.replace(/[ \t]+$/, '');
  return t === '' || /[;&|(`{\n]$/.test(t);
}

function programLike(content) {
  return /(?:^|[\\/])[\w.+-]+$/.test(content) && !/["'$`]/.test(content);
}

/**
 * Replace every quoted string with "" so quoted words are never read as commands.
 * Two refinements (both locked by tests):
 *  - a quoted string in command position that looks like an executable path is kept
 *    (spaces become underscores), so `& 'C:\Program Files\Git\cmd\git.exe' push` is still a push;
 *  - `$(...)` and backtick substitutions inside double quotes EXECUTE, so their bodies are
 *    surfaced as separate commands: `echo "$(git push)"` is a push.
 * @param {string} command
 * @param {{keepCommandPosition?: boolean}} [opts]
 * @returns {string}
 */
export function stripQuoted(command, { keepCommandPosition = true } = {}) {
  const s = String(command ?? '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && (s[i + 1] === '"' || s[i + 1] === "'")) {
      out += '_';
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const quoteEnd = readQuoteEnd(s, i);
      const word = s.slice(i + 1, quoteEnd.contentEnd);
      const glued = /[\w.+-]$/.test(out) || /^[\w.+-]/.test(s[quoteEnd.end] ?? '');
      if (quoteEnd.closed && word === '' && glued) {
        // POSIX quote removal: g''it, p"" ush pieces glued to a word vanish.
        i = quoteEnd.end;
        continue;
      }
      if (quoteEnd.closed && PLAIN_WORD.test(word)) {
        // A quoted plain word is the same word to the shell: git "push", pu"sh".
        out += word;
        i = quoteEnd.end;
        continue;
      }
      let content;
      let end;
      if (c === '"') {
        ({ content, end } = readDouble(s, i));
      } else {
        const close = s.indexOf("'", i + 1);
        content = close === -1 ? s.slice(i + 1) : s.slice(i + 1, close);
        end = close === -1 ? s.length : close + 1;
      }
      const next = s[end];
      const keep =
        keepCommandPosition &&
        atCommandPosition(out) &&
        programLike(content) &&
        (next === undefined || /[\s;&|)]/.test(next));
      if (keep) {
        out += content.replace(/\s/g, '_');
      } else {
        out += '""';
        if (c === '"') {
          for (const body of substitutions(content)) out += ` ; ${stripQuoted(body, { keepCommandPosition })} ; `;
        }
      }
      i = end;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * Forward slashes, optional msys drive conversion (/c/x to c:/x), no duplicate or trailing
 * slash. Case is preserved (compare with matchKey).
 * @param {string} p
 * @param {{windows?: boolean}} [opts]
 */
export function normalizePath(p, { windows = process.platform === 'win32' } = {}) {
  let s = String(p ?? '').replace(/\\/g, '/');
  if (windows) s = s.replace(/^\/([A-Za-z])(?=\/|$)/, (_m, d) => `${d}:`);
  s = s.replace(/(?<=.)\/{2,}/g, '/');
  if (s.length > 1 && s.endsWith('/') && !/^[A-Za-z]:\/$/.test(s)) s = s.slice(0, -1);
  return s;
}

/** Case-insensitive comparison key for a path. */
export function matchKey(p, opts) {
  return normalizePath(p, opts).toLowerCase();
}

/**
 * One call builds all views of a shell command.
 * @param {string} raw
 */
export function normalizeCommand(raw) {
  // A backslash-newline is a line continuation: `git \<newline>push` is `git push`.
  const text = stripHeredocBodies(raw).replace(/\\\r?\n/g, '');
  const code = stripQuoted(text);
  return { raw: String(raw ?? ''), text, code };
}

// ---------------------------------------------------------------- file path normalization

/**
 * Canonical form of a FILE path, so a write tool cannot dodge a path rule with Windows path
 * quirks. Applied before every protected-path match:
 *  - a relative path is resolved against `cwd` (when given; else it stays relative);
 *  - `.` and `..` segments collapse;
 *  - per segment, an NTFS alternate data stream suffix (`settings.json::$DATA`, `a.json:s`) and
 *    trailing dots and spaces are stripped (Windows ignores both), the drive colon is kept.
 * Case is preserved (compare with matchKey). Pure: no filesystem access (see realPathOf).
 * @param {string} p
 * @param {{cwd?: string, windows?: boolean}} [opts]
 */
export function normalizeFilePath(p, { cwd, windows } = {}) {
  let s = normalizePath(p, { windows });
  const rooted = (x) => x.startsWith('/') || /^[A-Za-z]:(?:\/|$)/.test(x);
  if (!rooted(s) && cwd) {
    let base = normalizePath(cwd, { windows });
    if (!rooted(base)) base = normalizePath(resolvePath(cwd), { windows });
    s = `${base}/${s}`;
  }
  let prefix = '';
  const drive = s.match(/^([A-Za-z]:)(?:\/|$)/);
  if (drive) {
    prefix = drive[1];
    s = s.slice(2);
  }
  const absolute = prefix !== '' || s.startsWith('/');
  const out = [];
  for (const seg of s.split('/')) {
    const t = seg.replace(/ +$/, '');
    if (t === '' || t === '.') continue;
    if (t === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
      continue;
    }
    const clean = t.replace(/:.*$/, '').replace(/[. ]+$/, '');
    if (clean === '') continue;
    out.push(clean);
  }
  return `${prefix}${absolute ? '/' : ''}${out.join('/')}` || '.';
}

/**
 * The same path with 8.3 short names (HOOKS~1) and links resolved, when it (or an ancestor)
 * exists. A path that does not exist keeps its normalized form. Never throws.
 * @param {string} normalized output of normalizeFilePath
 */
export function realPathOf(normalized) {
  try {
    let head = normalized;
    const tail = [];
    for (let i = 0; i < 64; i += 1) {
      if (existsSync(head)) {
        const real = normalizePath(realpathSync.native(head));
        return tail.length > 0 ? `${real.replace(/\/$/, '')}/${tail.reverse().join('/')}` : real;
      }
      const parent = normalizePath(dirname(head));
      if (parent === head || parent === '.') break;
      tail.push(head.slice(parent.length).replace(/^\//, ''));
      head = parent;
    }
  } catch {
    // an unreadable path keeps its normalized form
  }
  return normalized;
}
