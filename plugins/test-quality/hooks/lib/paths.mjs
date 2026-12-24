// Path helpers shared by the test-quality hooks. Zero dependencies.
// Paths are compared in POSIX form: Windows backslashes become slashes, and a drive-letter path is compared
// case-insensitively (Claude Code hands Windows paths over with backslashes, see the hooks reference).
import { posix } from 'node:path';

const DRIVE = /^[a-zA-Z]:\//;

export function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/');
}

export function isAbsolute(p) {
  const s = toPosix(p);
  return s.startsWith('/') || DRIVE.test(s);
}

/** Normalize an absolute or cwd-relative path to a clean POSIX absolute path. */
export function resolvePath(cwd, p) {
  const s = toPosix(p);
  const joined = isAbsolute(s) ? s : `${toPosix(cwd).replace(/\/+$/, '')}/${s}`;
  // posix.normalize collapses `.`, `..` and duplicate slashes and keeps the drive prefix as a plain segment.
  let out = posix.normalize(joined);
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  if (DRIVE.test(out) || /^[a-zA-Z]:$/.test(out)) out = out[0].toLowerCase() + out.slice(1);
  return out;
}

/** Key used for comparisons: Windows drive paths are case-insensitive. */
export function cmpKey(p) {
  return DRIVE.test(p) || /^[a-zA-Z]:$/.test(p) ? p.toLowerCase() : p;
}

export function isInside(child, parent) {
  const c = cmpKey(child);
  const p = cmpKey(parent).replace(/\/+$/, '');
  return c === p || c.startsWith(`${p}/`);
}

export function expandBraces(glob) {
  const m = /\{([^{}]*)\}/.exec(glob);
  if (!m) return [glob];
  const head = glob.slice(0, m.index);
  const tail = glob.slice(m.index + m[0].length);
  return m[1].split(',').flatMap((alt) => expandBraces(head + alt + tail));
}

const reCache = new Map();

/**
 * Compile a gitignore-like glob to a RegExp tested against a POSIX absolute path.
 * `**` matches any number of segments, `*` and `?` stay inside one segment, `{a,b}` alternates.
 * A glob without a leading `/` or drive matches at any depth (as `** /glob`).
 */
export function globToRegExp(glob) {
  if (reCache.has(glob)) return reCache.get(glob);
  const parts = expandBraces(toPosix(glob)).map((g) => {
    let src = '';
    const anchored = isAbsolute(g);
    let body = g;
    if (!anchored) body = body.replace(/^\.\//, '').replace(/^\*\*\//, '');
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i];
      if (ch === '*') {
        if (body[i + 1] === '*') {
          const slashAfter = body[i + 2] === '/';
          src += slashAfter ? '(?:.*/)?' : '.*';
          i += slashAfter ? 2 : 1;
        } else {
          src += '[^/]*';
        }
      } else if (ch === '?') {
        src += '[^/]';
      } else {
        src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
      }
    }
    return anchored ? `^${src}$` : `(?:^|/)${src}$`;
  });
  const re = new RegExp(parts.join('|'), 'i');
  reCache.set(glob, re);
  return re;
}

export function matchesAny(globs, absPath) {
  return (globs || []).some((g) => globToRegExp(g).test(absPath));
}
