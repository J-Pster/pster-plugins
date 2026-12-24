// shell-segments.mjs: quote-aware command segments and nested shell wrappers.
//
// Two jobs on the heredoc-stripped command text (quotes kept):
//  1. nestedCommands: the inner command text of `bash -c "..."`, `powershell -Command ...`,
//     `cmd /c ...`, `Start-Process git -ArgumentList push`, `iex "..."`, `eval "..."` (recursively,
//     bounded depth), so every rule also sees what the wrapper runs.
//  2. splitSegments / segmentHeadEnd: the command split on ; && || | newline (comments removed), and
//     where the "program" part of a segment ends, so an exemption must match the command being run,
//     not text in an echo or a comment.

import { baseName, programIndex } from './commands.mjs';

const MAX_DEPTH = 4;

/**
 * Split a command on ; & && || | newline ( ) and backtick outside quotes, dropping # comments
 * (outside quotes, at a word start). Redirects like 2>&1 and &> are not separators.
 * @param {string} text
 * @returns {string[]}
 */
export function splitSegments(text) {
  const s = String(text ?? '');
  const out = [];
  let cur = '';
  let quote = null;
  let keptParens = 0;
  const flush = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = '';
    keptParens = 0;
  };
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quote) {
      cur += c;
      if (quote === '"' && (c === '\\' || c === '`') && i + 1 < s.length) {
        cur += s[i + 1];
        i += 1;
      } else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === '#' && (cur === '' || /\s$/.test(cur))) {
      while (i + 1 < s.length && s[i + 1] !== '\n') i += 1;
    } else if (c === '\\' && i + 1 < s.length) {
      cur += c + s[i + 1];
      i += 1;
    } else if (c === '&' && (s[i - 1] === '>' || s[i + 1] === '>' || s[i - 1] === '<')) {
      cur += c;
    } else if (c === '(' && cur.trim() !== '' && s[i - 1] !== '$') {
      // `iex ("git push")`: a parenthesis that is an argument, not a subshell or substitution, stays in the word.
      cur += c;
      keptParens += 1;
    } else if (c === ')' && keptParens > 0) {
      cur += c;
      keptParens -= 1;
    } else if (/[;&|\n()`]/.test(c)) {
      flush();
    } else {
      cur += c;
    }
  }
  flush();
  return out;
}

/** Whitespace-separated tokens outside quotes, with positions. `value` keeps quotes. */
function tokenize(seg) {
  const tokens = [];
  const s = String(seg ?? '');
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i += 1;
      continue;
    }
    const start = i;
    let quote = null;
    while (i < s.length && (quote || !/\s/.test(s[i]))) {
      const c = s[i];
      if (quote) {
        if (quote === '"' && (c === '\\' || c === '`') && i + 1 < s.length) i += 1;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      i += 1;
    }
    tokens.push({ value: s.slice(start, i), start, end: i });
  }
  return tokens;
}

/**
 * Remove one layer of quotes and shell escapes from a token or joined text, with the escaping of the shell that
 * reads it: POSIX double quotes take backslash escapes only; PowerShell takes backtick escapes and `""`; cmd takes
 * `""`. Applying another dialect's escapes would unbalance the inner text and hide the command after it
 * (`bash -c "echo \"\" && git push"`).
 * @param {string} raw
 * @param {'posix' | 'ps' | 'cmd'} [dialect]
 */
function unwrap(raw, dialect = 'posix') {
  let t = String(raw).trim();
  const paren = t.match(/^\(([\s\S]*)\)$/);
  if (paren) t = paren[1].trim();
  const m = t.match(/^(["'])([\s\S]*)\1$/);
  if (!m) return t;
  // Single quotes: PowerShell escapes a quote as '', POSIX ends and reopens the string ('pu''sh' is push).
  if (m[1] === "'") return m[2].replace(/''/g, dialect === 'ps' ? "'" : '');
  if (dialect === 'ps') return m[2].replace(/`(["`$])/g, '$1').replace(/""/g, '"');
  if (dialect === 'cmd') return m[2].replace(/""/g, '"');
  return m[2].replace(/\\(["\\$`])/g, '$1');
}

/** Split a PowerShell array literal ('push','origin') on commas outside quotes. */
function splitCommas(token) {
  const parts = [];
  let cur = '';
  let quote = null;
  for (const c of String(token)) {
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ',') {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts.filter((p) => p !== '');
}

const unquoteWord = (t) => unwrap(t);
const restFrom = (tokens, k) => tokens.slice(k).map((t) => t.value).join(' ');

const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'csh', 'tcsh', 'busybox']);
const PS_SHELLS = new Set(['powershell', 'pwsh']);
const PS_COMMAND = /^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i;
const PS_ENCODED = /^-e(?:c|nc(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?$/i;
const PS_VALUE_OPTIONS = /^-(?:executionpolicy|ep|file|f|workingdirectory|wd|configurationname|inputformat|outputformat|version|v|windowstyle|w|psconsolefile|custompipename|settingsfile)$/i;
const START_FILE = /^-f(?:i(?:l(?:e(?:p(?:a(?:t(?:h)?)?)?)?)?)?)?$/i;
const START_ARGS = /^-a(?:r(?:g(?:u(?:m(?:e(?:n(?:t(?:l(?:i(?:s(?:t)?)?)?)?)?)?)?)?)?)?)?$/i;
const START_VALUE_OPTIONS = /^-(?:verb|workingdirectory|windowstyle|credential|redirectstandardinput|redirectstandardoutput|redirectstandarderror)$/i;

/** Inner command texts of one segment's wrapper, or []. */
function innerOf(seg) {
  const tokens = tokenize(seg);
  const values = tokens.map((t) => t.value);
  const j = programIndex(values, { cmdIsWrapper: false });
  if (j < 0) return [];
  const name = baseName(unquoteWord(values[j]));
  const args = tokens.slice(j + 1);

  if (POSIX_SHELLS.has(name) || name === 'eval') {
    if (name === 'eval') return args.length ? [unwrap(restFrom(args, 0))] : [];
    for (let k = 0; k < args.length; k += 1) {
      const v = args[k].value;
      if (!v.startsWith('-')) return [];
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(v)) {
        if (args[k + 1] === undefined) return [];
        return [/^["']/.test(args[k + 1].value) ? unwrap(args[k + 1].value) : restFrom(args, k + 1)];
      }
    }
    return [];
  }

  if (PS_SHELLS.has(name)) {
    for (let k = 0; k < args.length; k += 1) {
      const v = args[k].value;
      if (PS_COMMAND.test(v)) return args[k + 1] ? [unwrap(restFrom(args, k + 1), 'ps')] : [];
      if (PS_ENCODED.test(v)) {
        try {
          const b64 = unwrap(args[k + 1]?.value ?? '', 'ps');
          return [Buffer.from(b64, 'base64').toString('utf16le')];
        } catch {
          return [];
        }
      }
      if (v.startsWith('-')) {
        if (PS_VALUE_OPTIONS.test(v)) k += 1;
        continue;
      }
      return [unwrap(restFrom(args, k), 'ps')]; // the default parameter is -Command
    }
    return [];
  }

  if (name === 'cmd') {
    for (let k = 0; k < args.length; k += 1) {
      if (/^\/[ckr]$/i.test(args[k].value)) return args[k + 1] ? [unwrap(restFrom(args, k + 1), 'cmd')] : [];
    }
    return [];
  }

  if (name === 'wsl') {
    // `wsl [options] <command>`, `wsl -e|--exec <command>` and `wsl -- <command>` run the command in the distro.
    // An option this parser does not know may take a value or not: both readings are judged (fails closed).
    const guesses = [];
    for (let k = 0; k < args.length; k += 1) {
      const v = args[k].value;
      if (/^(?:-e|--exec|--)$/.test(v)) return args[k + 1] ? [restFrom(args, k + 1), ...guesses] : guesses;
      if (/^(?:-d|--distribution|--distribution-id|-u|--user|--cd|--shell-type)$/.test(v)) {
        k += 1;
        continue;
      }
      // `~` (start in the home directory) is a valueless first argument: `wsl ~ git push` runs git push.
      if (/^--?[A-Za-z][\w-]*=/.test(v) || /^(?:--system|~)$/.test(v)) continue;
      if (v.startsWith('-')) {
        if (args[k + 2]) guesses.push(restFrom(args, k + 2));
        continue;
      }
      return [restFrom(args, k), ...guesses];
    }
    return guesses;
  }

  if (name === 'iex' || name === 'invoke-expression') {
    const first = args.findIndex((t) => !/^-/.test(t.value));
    return first >= 0 ? [unwrap(restFrom(args, first), 'ps')] : [];
  }

  if (name === 'start-process' || name === 'saps' || name === 'start') {
    let file = null;
    let list = null;
    let positional = 0;
    for (let k = 0; k < args.length; k += 1) {
      const v = args[k].value;
      if (START_FILE.test(v)) {
        file = unwrap(args[k + 1]?.value ?? '', 'ps');
        k += 1;
      } else if (START_ARGS.test(v)) {
        const parts = [];
        while (args[k + 1] !== undefined && !/^-[A-Za-z]/.test(args[k + 1].value)) {
          parts.push(args[k + 1].value);
          k += 1;
        }
        list = parts;
      } else if (v.startsWith('-')) {
        if (START_VALUE_OPTIONS.test(v)) k += 1;
      } else {
        positional += 1;
        if (positional === 1 && file === null) file = unwrap(v, 'ps');
        else if (list === null) {
          list = [v];
          while (args[k + 1] !== undefined && !/^-[A-Za-z]/.test(args[k + 1].value)) {
            list.push(args[k + 1].value);
            k += 1;
          }
        }
      }
    }
    if (!file) return [];
    const argText = (list ?? []).flatMap(splitCommas).map(unwrap).join(' ');
    return [`${file} ${argText}`.trim()];
  }
  return [];
}

/**
 * Every command text run through a shell wrapper in `text`, recursively (depth bounded).
 * @param {string} text heredoc-stripped command, quotes kept
 * @param {number} [depth]
 * @returns {string[]}
 */
/** True when a double or single quote is left open (backslash- and backtick-escaped quotes do not count). */
function unbalancedQuotes(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if ((c === '\\' || c === '`') && quote !== "'") {
      i += 1;
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
  }
  return quote !== null;
}

export function nestedCommands(text, depth = 0) {
  const out = [];
  for (const seg of splitSegments(text)) {
    for (const inner of innerOf(seg)) {
      if (!inner.trim()) continue;
      // An inner text with an unbalanced quote was mis-split by an escape this parser does not model; read it
      // again with the quotes dropped, so the command after the stray quote is still judged (fails closed).
      const variants = unbalancedQuotes(inner) ? [inner, inner.replace(/["']/g, '')] : [inner];
      // PowerShell's own command line also takes \" as a quote (powershell -c "cmd /c \"git push\""): judge that
      // reading too. Applied as an extra variant, never in place, so POSIX text is still read as POSIX.
      const unescaped = inner.replace(/\\(["\\])/g, '$1');
      if (unescaped !== inner && !variants.includes(unescaped)) variants.push(unescaped);
      for (const v of variants) {
        out.push(v);
        if (depth < MAX_DEPTH) out.push(...nestedCommands(v, depth + 1));
      }
    }
  }
  return out;
}

// Programs that run a script or subcommand given as an argument: the exemption may sit in those arguments.
const RUNNERS = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'node', 'nodejs', 'deno', 'bun', 'python', 'python3', 'py', 'pwsh', 'powershell',
  'cmd', 'npm', 'npx', 'pnpm', 'yarn', 'make', 'just', 'task', 'ruby', 'perl', 'php', 'source', '.', 'call', '&',
]);

/**
 * Offset in `segText` where the command head ends: the program token, plus up to three more tokens when
 * the program is an interpreter or runner (bash scripts/x.sh, npm run deploy, node tool.mjs). An exemption
 * regex counts only when its (leftmost) match starts before this offset.
 * @param {string} segText
 * @returns {number}
 */
export function segmentHeadEnd(segText) {
  const tokens = tokenize(segText);
  const i = programIndex(tokens.map((t) => t.value));
  if (i < 0) return 0;
  const runner = RUNNERS.has(baseName(unquoteWord(tokens[i].value)));
  const last = runner ? Math.min(i + 3, tokens.length - 1) : i;
  return tokens[last].end;
}
