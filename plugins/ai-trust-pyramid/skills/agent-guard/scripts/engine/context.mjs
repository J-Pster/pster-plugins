// context.mjs: the lazy, memoized context handed to every rule.
//
// Transcript reads are lazy: a command that matches no rule never opens the transcript.
// Tests build a context with overrides (see test/guard.test.mjs), so rules need no real transcript.

import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as transcript from './transcript.mjs';

const MAX_EXISTING_BYTES = 8 * 1024 * 1024;

function lazy(fn) {
  let done = false;
  let value;
  return (...args) => {
    if (!done) {
      value = fn(...args);
      done = true;
    }
    return value;
  };
}

/** Comma list from the environment, lowercased. Read once, at process start. */
export function parseBypass(value) {
  return new Set(
    String(value ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Nearest package.json up to 6 levels from dir; true when its node_modules is a symlink or junction.
 * Installing through such a link rewrites the dependencies of the checkout it points to.
 */
export function junctionNodeModules(dir) {
  let d = dir;
  for (let i = 0; i < 6 && d; i += 1) {
    try {
      if (existsSync(join(d, 'package.json'))) {
        try {
          return lstatSync(join(d, 'node_modules')).isSymbolicLink();
        } catch {
          return false;
        }
      }
    } catch {
      return false;
    }
    const parent = dirname(d);
    if (parent === d) break;
    d = parent;
  }
  return false;
}

/**
 * @param {{input: object, env?: object, config?: object, now?: () => number, overrides?: object}} args
 */
export function createContext({ input, env = process.env, config = {}, now = Date.now, overrides = {} }) {
  const tpath = typeof input?.transcript_path === 'string' ? input.transcript_path : '';
  const extraPrefixes = Array.isArray(config.ignoreUserMessagePrefixes) ? config.ignoreUserMessagePrefixes : [];
  const bypass = parseBypass(env[config.bypassEnv ?? 'TRUST_GUARD_BYPASS']);
  const safe = (fn, fallback) => {
    if (!tpath) return fallback;
    try {
      return fn();
    } catch {
      return fallback; // unreadable transcript: no evidence of a grant, so no grant
    }
  };
  const userWindow = lazy(() =>
    safe(() => transcript.latestUserWindow(tpath, { extraPrefixes }), { found: false, typed: '', answers: [] }),
  );
  const session = lazy(() => safe(() => transcript.sessionHistory(tpath, { extraPrefixes }), { texts: [], answers: [] }));
  const recent = new Map();
  const ctx = {
    cwd: typeof input?.cwd === 'string' && input.cwd ? input.cwd : process.cwd(),
    toolName: input?.tool_name ?? '',
    bypass,
    now,
    env,
    /** @param {{kind: string, ms?: number}} win */
    grantPool(win) {
      if (win.kind === 'last-message') {
        const w = userWindow();
        return { texts: w.typed ? [{ text: w.typed }] : [], answers: w.answers };
      }
      if (win.kind === 'session') return session();
      if (win.kind === 'ttl') {
        if (!recent.has(win.ms)) {
          recent.set(
            win.ms,
            safe(() => transcript.recentHistory(tpath, win.ms, now(), { extraPrefixes }), { texts: [], answers: [] }),
          );
        }
        return recent.get(win.ms);
      }
      return { texts: [], answers: [] };
    },
    sessionModel: lazy(() => safe(() => transcript.lastAssistantModel(tpath), '')),
    readExisting(path) {
      try {
        if (statSync(path).size > MAX_EXISTING_BYTES) return '';
        return readFileSync(path, 'utf8');
      } catch {
        return '';
      }
    },
    hasJunctionNodeModules: junctionNodeModules,
  };
  return Object.assign(ctx, overrides);
}
