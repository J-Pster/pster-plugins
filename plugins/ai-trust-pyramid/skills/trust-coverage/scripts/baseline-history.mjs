#!/usr/bin/env node
/**
 * baseline-history.mjs: read the git history of ratchet baseline files and report the trend LIKE FOR LIKE.
 *
 * The raw frozen total misleads: enabling a rule or widening a scope adds frozen entries on purpose. For each pair of
 * consecutive commits that touched a baseline this script compares only the rules enabled in BOTH versions, and shows
 * newly enabled rules and added frozen scopes separately as "widening". There is no committed trend file: git is the
 * history.
 *
 * Usage: node baseline-history.mjs [--root .] [--baseline <file> ...] [--since 30d] [--json]
 * Exit:  0 ok, 1 like-for-like GROWTH found without a widening reason (the baseline is shrink-only, so growth means a
 *        guard failed), 2 setup error (not a git repo, no baseline, unreadable history).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { LayoutError, detectLayout } from '../../ratchet-gate/scripts/layout.mjs';

const HELP = `baseline-history.mjs: like-for-like trend of ratchet baselines from git history.

Usage: node baseline-history.mjs [--root .] [--baseline <file> ...] [--since 30d] [--json]

  --root <dir>        git repository (default: .)
  --baseline <file>   baseline path relative to root (repeatable; default: trust-baseline*.json or lint-baseline*.json at the root)
  --since <when>      Nd, Nw, Nm, Ny (days, weeks, 30-day months, 365-day years) or an ISO date; default: all history
  --json              print JSON

Per commit: like-for-like delta over rules enabled in both versions; "widening" lists newly enabled rules (with their
frozen counts) and added frozenScopes; "REMOVED" lists rules that left enabledRules (a loosening).
Exit codes: 0 ok, 1 unexplained like-for-like growth, 2 setup error.`;

export class HistoryError extends Error {}

const git = (args, cwd, { buffer = false } = {}) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: buffer ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw new HistoryError(`git ${args.join(' ')} failed: ${String(error.stderr || error.message).trim()}`);
  }
};

/** Converts "30d", "4w", "6m", "1y" or an ISO date into an ISO timestamp (relative to `now`). */
export function parseSince(value, now = new Date()) {
  if (value === undefined) return undefined;
  const rel = /^(\d+)([dwmy])$/.exec(value);
  if (rel) {
    const days = Number(rel[1]) * { d: 1, w: 7, m: 30, y: 365 }[rel[2]];
    return new Date(now.getTime() - days * 86_400_000).toISOString();
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HistoryError(`--since "${value}" is not Nd, Nw, Nm, Ny or an ISO date`);
  return date.toISOString();
}

const sumFor = (violations, rules) => {
  const wanted = new Set(rules);
  let total = 0;
  for (const perRule of Object.values(violations)) for (const [rule, count] of Object.entries(perRule)) if (wanted.has(rule)) total += count;
  return total;
};
const frozenByRule = (violations) => {
  const out = {};
  for (const perRule of Object.values(violations)) for (const [rule, count] of Object.entries(perRule)) out[rule] = (out[rule] ?? 0) + count;
  return out;
};

/** Parses baseline JSON text. Throws HistoryError with the reason when it is not a baseline. */
export function parseBaselineText(text) {
  let data;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch (error) {
    throw new HistoryError(`not valid JSON: ${error.message}`);
  }
  if (!data || !Array.isArray(data.enabledRules) || !data.violations || typeof data.violations !== 'object') {
    throw new HistoryError('not a baseline (needs enabledRules array and violations object)');
  }
  return { enabledRules: [...data.enabledRules].sort(), violations: data.violations, frozenScopes: Array.isArray(data.frozenScopes) ? [...data.frozenScopes] : [] };
}

/** Compares two baseline versions like for like. */
export function comparePair(prev, cur) {
  const prevSet = new Set(prev.enabledRules);
  const curSet = new Set(cur.enabledRules);
  const both = cur.enabledRules.filter((rule) => prevSet.has(rule));
  const newRules = cur.enabledRules.filter((rule) => !prevSet.has(rule));
  const removedRules = prev.enabledRules.filter((rule) => !curSet.has(rule));
  const curByRule = frozenByRule(cur.violations);
  const scopesAdded = cur.frozenScopes.filter((scope) => !prev.frozenScopes.includes(scope));
  const before = sumFor(prev.violations, both);
  const after = sumFor(cur.violations, both);
  const delta = after - before;
  const widening = newRules.length > 0 || scopesAdded.length > 0;
  let kind = 'flat';
  if (delta < 0) kind = 'shrink';
  else if (delta > 0) kind = widening ? 'widening' : 'GROWTH';
  else if (widening) kind = 'widening';
  if (removedRules.length > 0) kind = kind === 'GROWTH' ? 'GROWTH' : 'REMOVED';
  return {
    kind,
    likeForLike: { rules: both.length, before, after, delta },
    newRules: newRules.map((rule) => ({ rule, frozen: curByRule[rule] ?? 0 })),
    removedRules,
    scopesAdded,
    rawTotal: { before: sumFor(prev.violations, prev.enabledRules), after: sumFor(cur.violations, cur.enabledRules) },
  };
}

/** History of one baseline file in one repository. */
export function analyzeHistory({ repo, file, since }) {
  const sinceIso = parseSince(since);
  const args = ['log', '--reverse', '--format=%H%x09%cI%x09%s'];
  if (sinceIso) args.push(`--since=${sinceIso}`);
  args.push('--', file);
  const out = git(args, repo).split('\n').filter(Boolean);
  const commits = out.map((line) => {
    const [sha, date, ...subject] = line.split('\t');
    return { sha, date, subject: subject.join('\t') };
  });
  const entries = [];
  const warnings = [];
  let prev;
  if (sinceIso && commits.length > 0) {
    const parent = git(['log', '-1', '--format=%H', `--until=${sinceIso}`, '--', file], repo).trim();
    if (parent && parent !== commits[0].sha) {
      try {
        prev = parseBaselineText(git(['show', `${parent}:${file}`], repo));
      } catch (error) {
        warnings.push(`baseline before the window (${parent.slice(0, 8)}) is unreadable: ${error.message}`);
      }
    }
  }
  for (const commit of commits) {
    let text;
    try {
      text = git(['show', `${commit.sha}:${file}`], repo);
    } catch {
      entries.push({ ...commit, kind: 'DELETED', detail: `${file} does not exist at this commit` });
      prev = undefined;
      continue;
    }
    let cur;
    try {
      cur = parseBaselineText(text);
    } catch (error) {
      warnings.push(`${commit.sha.slice(0, 8)}: ${error.message}`);
      entries.push({ ...commit, kind: 'UNREADABLE', detail: error.message });
      prev = undefined;
      continue;
    }
    if (!prev) {
      entries.push({ ...commit, kind: 'baseline', total: sumFor(cur.violations, cur.enabledRules), rules: cur.enabledRules.length });
    } else {
      entries.push({ ...commit, ...comparePair(prev, cur) });
    }
    prev = cur;
  }
  const growth = entries.filter((entry) => entry.kind === 'GROWTH');
  return { file, since: sinceIso ?? null, commits: entries.length, entries, warnings, growth: growth.length };
}

/** Baseline files at a repo root on either gate layout: `trust-baseline*.json` or `lint-baseline*.json` (see layout.mjs). */
export function findBaselines(repo) {
  try {
    return detectLayout(repo)?.baselines ?? [];
  } catch (error) {
    if (error instanceof LayoutError) throw new HistoryError(error.message);
    throw error;
  }
}

/** History of every baseline of a repository. */
export function historyForRepo(repo, { baselines, since } = {}) {
  if (!existsSync(path.join(repo, '.git'))) throw new HistoryError(`${repo} is not a git repository root (no .git).`);
  const files = baselines && baselines.length > 0 ? baselines : findBaselines(repo);
  if (files.length === 0) throw new HistoryError(`no trust-baseline*.json or lint-baseline*.json at the root of ${repo}. Pass --baseline <file>.`);
  return files.map((file) => analyzeHistory({ repo, file, since }));
}

const short = (sha) => sha.slice(0, 8);

export function formatHistory(histories) {
  const lines = [];
  for (const history of histories) {
    lines.push(`${history.file}: ${history.commits} commits${history.since ? ` since ${history.since.slice(0, 10)}` : ''}`);
    for (const entry of history.entries) {
      const head = `  ${short(entry.sha)} ${entry.date.slice(0, 10)} ${entry.kind.padEnd(9)}`;
      if (entry.kind === 'baseline') lines.push(`${head} ${entry.total} frozen across ${entry.rules} rules | ${entry.subject}`);
      else if (entry.likeForLike) {
        const l = entry.likeForLike;
        let text = `${head} like-for-like ${l.before} -> ${l.after} (${l.delta >= 0 ? '+' : ''}${l.delta}) over ${l.rules} rules`;
        if (entry.newRules.length > 0) text += ` | widening: ${entry.newRules.map((r) => `${r.rule} (+${r.frozen} frozen)`).join(', ')}`;
        if (entry.scopesAdded.length > 0) text += ` | new frozen scopes: ${entry.scopesAdded.join(', ')}`;
        if (entry.removedRules.length > 0) text += ` | REMOVED rules: ${entry.removedRules.join(', ')}`;
        lines.push(`${text} | ${entry.subject}`);
      } else lines.push(`${head} ${entry.detail}`);
    }
    for (const warning of history.warnings) lines.push(`  warning: ${warning}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { root: '.', baselines: [], json: false, since: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root') options.root = argv[++i];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else if (arg === '--baseline') options.baselines.push(argv[++i]);
    else if (arg.startsWith('--baseline=')) options.baselines.push(arg.slice(11));
    else if (arg === '--since') options.since = argv[++i];
    else if (arg.startsWith('--since=')) options.since = arg.slice(8);
    else throw new HistoryError(`unknown argument "${arg}". Run with --help.`);
  }
  if (!options.root) throw new HistoryError('--root needs a directory');
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(`${HELP}\n`);
      return 0;
    }
    const repo = path.resolve(options.root);
    if (!existsSync(repo) || !statSync(repo).isDirectory()) throw new HistoryError(`root "${options.root}" is not a directory.`);
    const histories = historyForRepo(repo, { baselines: options.baselines, since: options.since });
    process.stdout.write(options.json ? `${JSON.stringify({ repo: repo.replaceAll('\\', '/'), histories }, null, 2)}\n` : `${formatHistory(histories)}\n`);
    const growth = histories.reduce((sum, h) => sum + h.growth, 0);
    if (growth > 0) {
      process.stderr.write(`baseline-history: ${growth} commit(s) grew the like-for-like frozen count without enabling a rule or adding a scope. The baseline only shrinks: find the commit and the guard that let it through.\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof HistoryError) {
      process.stderr.write(`baseline-history: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
