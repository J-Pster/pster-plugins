/**
 * The repo's own probe settings: `.test-quality/break-probe.json` under --root, edited by the owner only.
 *   { "arid": ["<regex>", ...] }   statements the probe never mutates (the repo's own logging and metrics sinks)
 * Its patterns are ADDED to the arid filter (the defaults, or --arid); they never replace it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Stop } from './safety.mjs';

export const REPO_CONFIG = join('.test-quality', 'break-probe.json');

/** { path, arid: RegExp[] }; path is null when the repo has no file. A malformed file is a setup error (2). */
export function loadRepoConfig(root) {
  const path = join(resolve(root), REPO_CONFIG);
  if (!existsSync(path)) return { path: null, arid: [] };
  let json;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Stop(2, `${path} is not valid JSON: ${error.message}`);
  }
  const list = json?.arid ?? [];
  if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) throw new Stop(2, `${path}: "arid" must be a list of regex strings`);
  const arid = list.map((source) => {
    try {
      return new RegExp(source);
    } catch (error) {
      throw new Stop(2, `${path}: arid pattern ${JSON.stringify(source)} is not a valid regex: ${error.message}`);
    }
  });
  return { path, arid };
}

/** One regex: the base arid filter plus the repo's patterns. */
export function aridFrom(base, extra = []) {
  if (extra.length === 0) return base;
  return new RegExp([base, ...extra].map((re) => `(?:${re.source})`).join('|'));
}
