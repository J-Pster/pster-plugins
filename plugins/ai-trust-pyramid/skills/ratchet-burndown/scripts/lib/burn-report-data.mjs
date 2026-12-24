/**
 * burn-report-data.mjs: pure data functions behind burn-report.mjs, plus the kit locator both burn scripts share.
 *
 * Kit location (the burn scripts reuse the ratchet kit's config loader, adapter wrapper and baseline reader so the
 * baseline format is never re-implemented here). Search order, first directory holding `ratchet.mjs` and
 * `lib/config.mjs` wins:
 *   1. `--kit-dir` (explicit)
 *   2. `kitDir` from `<repo>/.trust-pyramid/config.json`
 *   3. `<repo>/tools/trust-kit` (the vendored copy the repo's own CI runs, preferred over the plugin copy)
 *   4. the sibling skill inside the plugin: `skills/ratchet-gate/scripts/kit`
 * Nothing is found: exit 2 with the list of places tried (never a silent fallback).
 *
 * Pure functions (no I/O): buildReport, moduleOf, sumByRule, likeForLike, perRuleDelta, parseChurn.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LayoutError, detectLayout } from '../../../ratchet-gate/scripts/layout.mjs';

/** Error that ends a burn script with a message and an exit code (1 policy, 2 setup or tool error). */
export class BurnError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.name = 'BurnError';
    this.code = code;
  }
}

/** The generated rules doc the ratchet rewrites on update (kit lib/rules-doc.mjs owns it; an older vendored kit may lack that module, so it is not loaded). */
export const RULES_DOC_FILE = 'docs/trust-rules.md';
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_KIT_DIR = path.resolve(HERE, '..', '..', '..', 'ratchet-gate', 'scripts', 'kit');
export const DEFAULT_REPAIR_MODULE = path.join(HERE, 'autofix-repair.mjs');
const KIT_MARKERS = ['ratchet.mjs', path.join('lib', 'config.mjs'), path.join('lib', 'adapter.mjs')];

const isKitDir = (dir) => KIT_MARKERS.every((marker) => existsSync(path.join(dir, marker)));

function projectKitDir(cwd) {
  const file = path.join(cwd, '.trust-pyramid', 'config.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed.kitDir === 'string' && parsed.kitDir !== '' ? parsed.kitDir : null;
  } catch (error) {
    throw new BurnError(`.trust-pyramid/config.json is not valid JSON: ${error.message}`, 2);
  }
}

/**
 * A repo on the lint-kit layout vendors its own burn tools (`tools/lint-kit/src/burn-down.mjs`, `burn-report.mjs`)
 * with the same job and their own options, so those run instead of the plugin's copy: the plugin never loads a lint-kit
 * as if it were a trust-kit. Anything else (trust-kit layout, no gate) returns null and the caller carries on.
 * @param {{cwd: string, tool: 'burn-down'|'burn-report', argv: string[]}} options
 * @returns {number|null} the exit code of the vendored tool, or null when the repo is not on the lint-kit layout
 */
export function delegateToLintKit({ cwd, tool, argv }) {
  let layout;
  try {
    layout = detectLayout(cwd);
  } catch (error) {
    if (error instanceof LayoutError) throw new BurnError(error.message, 2);
    throw error;
  }
  if (layout?.id !== 'lint-kit') return null;
  const script = path.join(layout.repo, layout.scriptsDir, `${tool}.mjs`);
  if (!existsSync(script)) throw new BurnError(`this repo uses the lint-kit gate, but its vendored kit (${layout.kitDir}/, version ${layout.version ?? 'unknown'}) has no ${tool}.mjs. Move to a kit release that has it; the plugin's own ${tool} only works on a trust-kit repo.`, 2);
  const args = argv.filter((arg, index) => !(arg.startsWith('--kit-dir=') || arg === '--kit-dir' || argv[index - 1] === '--kit-dir'));
  console.error(`${tool}: lint-kit layout, running the vendored ${layout.scriptsDir}/${tool}.mjs (its options apply, see the header of that file).`);
  const result = spawnSync(process.execPath, [script, ...args], { cwd: layout.repo, stdio: 'inherit' });
  if (result.error) throw new BurnError(`cannot run ${script}: ${result.error.message}`, 2);
  return result.status ?? 2;
}

/**
 * Finds the kit directory (see the file header for the order).
 * @param {{cwd: string, kitDir?: string}} options
 * @returns {string} absolute kit directory
 */
export function locateKit({ cwd, kitDir }) {
  const tried = [];
  const candidates = [];
  if (kitDir) candidates.push(path.resolve(cwd, kitDir));
  else {
    const configured = projectKitDir(cwd);
    if (configured) candidates.push(path.resolve(cwd, configured));
    candidates.push(path.resolve(cwd, 'tools', 'trust-kit'), PLUGIN_KIT_DIR);
  }
  for (const candidate of candidates) {
    tried.push(candidate);
    if (isKitDir(candidate)) return candidate;
  }
  throw new BurnError(`cannot find the ratchet kit. Tried: ${tried.join(', ')}. Install the gate first (skill ratchet-gate) or pass --kit-dir=<dir>. The burn tools never run without the gate.`, 2);
}

/**
 * Imports the kit modules the burn scripts need.
 * @param {string} dir kit directory from `locateKit`
 */
export async function loadKit(dir) {
  const load = (relative) => import(pathToFileURL(path.join(dir, relative)).href);
  try {
    const [config, adapter, baseline, linted, git] = await Promise.all([
      load('lib/config.mjs'), load('lib/adapter.mjs'), load('lib/baseline.mjs'), load('lib/linted-files.mjs'), load('lib/git.mjs'),
    ]);
    return { dir, config, adapter, baseline, linted, git, ratchet: path.join(dir, 'ratchet.mjs') };
  } catch (error) {
    throw new BurnError(`cannot load the ratchet kit in ${dir}: ${error.message}`, 2);
  }
}

/** Adds the `code` of a kit error to a thrown BurnError so exit codes are preserved. */
export function asBurnError(error) {
  if (error instanceof BurnError) return error;
  if (error && typeof error.code === 'number' && error.name === 'KitError') return new BurnError(error.message, error.code);
  return error;
}

/** Sum of violations per rule: `{rule: count}`. `only` restricts to a set of rules. */
export function sumByRule(violations, only = null) {
  const sums = {};
  for (const rules of Object.values(violations)) {
    for (const [rule, count] of Object.entries(rules)) {
      if (only && !only.has(rule)) continue;
      sums[rule] = (sums[rule] ?? 0) + count;
    }
  }
  return sums;
}

/**
 * Per-rule before and after for two violation maps, sorted by rule.
 * @returns {{rule: string, before: number, after: number, delta: number}[]}
 */
export function perRuleDelta(beforeViolations, afterViolations) {
  const before = sumByRule(beforeViolations);
  const after = sumByRule(afterViolations);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().map((rule) => ({
    rule, before: before[rule] ?? 0, after: after[rule] ?? 0, delta: (after[rule] ?? 0) - (before[rule] ?? 0),
  }));
}

/**
 * Like-for-like trend: compares two baselines over the INTERSECTION of their enabled rules, and reports the debt a
 * newly enabled rule froze as "widening" so a wider gate is never read as a regression.
 * @param {{enabledRules: string[], violations: object}} older
 * @param {{enabledRules: string[], violations: object}} newer
 */
export function likeForLike(older, newer) {
  const oldRules = new Set(older.enabledRules);
  const newRules = new Set(newer.enabledRules);
  const common = new Set([...oldRules].filter((rule) => newRules.has(rule)));
  const added = [...newRules].filter((rule) => !oldRules.has(rule)).sort();
  const removed = [...oldRules].filter((rule) => !newRules.has(rule)).sort();
  const total = (violations, set) => Object.values(sumByRule(violations, set)).reduce((sum, count) => sum + count, 0);
  const before = total(older.violations, common);
  const after = total(newer.violations, common);
  return {
    commonRules: common.size,
    before,
    after,
    delta: after - before,
    rawBefore: total(older.violations, oldRules),
    rawAfter: total(newer.violations, newRules),
    widening: { rules: added, violations: total(newer.violations, new Set(added)) },
    removedRules: removed,
  };
}

/** Module name of a file: first folder under a configured module root, or the first path segment. */
export function moduleOf(file, moduleRoots) {
  if (moduleRoots && moduleRoots.length > 0) {
    const roots = [...moduleRoots].sort((left, right) => right.length - left.length);
    for (const root of roots) {
      if (root === '.') {
        return file.includes('/') ? file.split('/')[0] : '(root)';
      }
      if (file.startsWith(`${root}/`)) {
        const rest = file.slice(root.length + 1);
        return rest.includes('/') ? `${root}/${rest.split('/')[0]}` : root;
      }
    }
    return '(other)';
  }
  return file.includes('/') ? file.split('/')[0] : '(root)';
}

/** Parses `git log --name-only --pretty=format:` output into `Map<file, commits touching it>`. */
export function parseChurn(text) {
  const churn = new Map();
  for (const line of text.split(/\r?\n/)) {
    const file = line.trim().replaceAll('\\', '/');
    if (file === '') continue;
    churn.set(file, (churn.get(file) ?? 0) + 1);
  }
  return churn;
}

/**
 * Commits per file over the last `days` days. A repo with no commit yet has no churn (empty map).
 * @returns {Map<string, number>}
 */
export function churnFromGitLog(cwd, days = 90) {
  const run = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    run(['rev-parse', '--verify', 'HEAD']);
  } catch {
    return new Map();
  }
  try {
    return parseChurn(run(['-c', 'core.quotepath=false', 'log', `--since=${days}.days`, '--name-only', '--no-renames', '--pretty=format:']));
  } catch (error) {
    throw new BurnError(`git log failed in ${cwd}: ${String(error.stderr || error.message).trim()}`, 2);
  }
}

/**
 * Builds the burn report from a baseline.
 * @param {{baseline: {enabledRules: string[], violations: Record<string, Record<string, number>>},
 *          safeFixRules?: string[], moduleRoots?: string[]|null, churn?: Map<string, number>, topN?: number}} input
 */
export function buildReport({ baseline, safeFixRules = [], moduleRoots = null, churn = new Map(), topN = 10 }) {
  const safe = new Set(safeFixRules);
  const ruleTotals = {};
  const fileTotals = [];
  const modules = new Map();
  const pool = { files: [], violations: 0 };
  let total = 0;
  for (const [file, rules] of Object.entries(baseline.violations).sort(([left], [right]) => left.localeCompare(right))) {
    const entries = Object.entries(rules);
    const fileTotal = entries.reduce((sum, [, count]) => sum + count, 0);
    const safeInFile = entries.filter(([rule]) => safe.has(rule)).reduce((sum, [, count]) => sum + count, 0);
    total += fileTotal;
    for (const [rule, count] of entries) {
      const row = (ruleTotals[rule] ??= { rule, total: 0, files: 0, safeFix: safe.has(rule) });
      row.total += count;
      row.files += 1;
    }
    fileTotals.push({ file, total: fileTotal, rules: Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))) });
    const onlySafe = entries.length > 0 && entries.every(([rule]) => safe.has(rule));
    if (onlySafe) {
      pool.files.push(file);
      pool.violations += fileTotal;
    }
    const name = moduleOf(file, moduleRoots);
    const row = modules.get(name) ?? { module: name, total: 0, files: 0, safeFixViolations: 0, safeFixFiles: 0, churn: 0, rules: {} };
    row.total += fileTotal;
    row.files += 1;
    row.safeFixViolations += safeInFile;
    if (onlySafe) row.safeFixFiles += 1;
    row.churn += churn.get(file) ?? 0;
    for (const [rule, count] of entries) row.rules[rule] = (row.rules[rule] ?? 0) + count;
    modules.set(name, row);
  }
  const moduleRows = [...modules.values()]
    .map((row) => ({
      ...row,
      topRules: Object.entries(row.rules).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([rule, count]) => ({ rule, count })),
    }))
    .map(({ rules, ...row }) => row)
    .sort((a, b) => b.safeFixViolations - a.safeFixViolations || b.total - a.total || b.churn - a.churn || a.module.localeCompare(b.module));
  return {
    total,
    ruleCount: Object.keys(ruleTotals).length,
    rules: Object.values(ruleTotals).sort((a, b) => b.total - a.total || a.rule.localeCompare(b.rule)),
    topFiles: fileTotals.sort((a, b) => b.total - a.total || a.file.localeCompare(b.file)).slice(0, topN),
    safeFixPool: pool,
    modules: moduleRows,
  };
}
