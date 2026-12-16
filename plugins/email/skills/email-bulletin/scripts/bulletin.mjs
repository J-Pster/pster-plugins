#!/usr/bin/env node
// Inventory and coverage check for a release bulletin. Dependency-free (Node 20+), read-only on every repo.
//
//   node bulletin.mjs collect --repo <path>[@<from>..<to>] [--repo ...] [--since <date>] [--until <date>] [--out inventory.json]
//   node bulletin.mjs check <inventory.json> <plan.json>
//
// collect  lists every commit that shipped, parsed as a conventional commit, and marks the ones a reader never sees
//          (chore, ci, test, docs, style, build, refactor) as internal. A repo given as <path>@<from>..<to> uses that
//          range (take both ends from deploy evidence); a repo without a range uses --since/--until.
// check    fails (exit 3) while a shipped commit is in no bulletin topic and in no left_out entry, or while a selector
//          of the plan matches nothing. The bulletin is complete when Shipped minus Topics minus LeftOut is empty.
//
// Selectors in plan.json, each "<repo>:<what>" (repo "*" means every repo):
//   <sha prefix, 7+ chars>   one commit           backend:8e8ca3f0
//   <type>(<scope>)          one group            mobile:feat(vendor)
//   <type>                   every scope of it    backend:fix
//   internal                 every internal one   *:internal
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const INTERNAL_TYPES = new Set(['chore', 'ci', 'test', 'docs', 'style', 'build', 'refactor']);
const SEP = '\x1f';
const HEADER = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;
const TICKET = /^\[([A-Z][A-Z0-9]+-\d+)\]\s*/;
// gitmoji (":sparkles:") or a leading run of characters that are not letters, digits or an opening bracket
const LEADING_MARK = /^(?::[a-z0-9_+-]+:\s*|[^\p{L}\p{N}[]+)/u;

export function parseSubject(subject) {
  let rest = subject.trim();
  const tickets = [];
  for (let moved = true; moved; ) {
    moved = false;
    const ticket = TICKET.exec(rest);
    if (ticket) { tickets.push(ticket[1]); rest = rest.slice(ticket[0].length); moved = true; }
    const mark = LEADING_MARK.exec(rest);
    if (mark) { rest = rest.slice(mark[0].length); moved = true; }
  }
  const header = HEADER.exec(rest);
  if (!header) return { type: 'other', scope: null, breaking: false, text: rest, tickets };
  return { type: header[1], scope: header[2] ?? null, breaking: Boolean(header[3]), text: header[4], tickets };
}

export const groupOf = (commit) => (commit.scope ? `${commit.type}(${commit.scope})` : commit.type);

export function parseRepoArg(arg) {
  const at = arg.lastIndexOf('@');
  const hasRange = at > 0 && arg.slice(at + 1).includes('..');
  const dir = path.resolve(hasRange ? arg.slice(0, at) : arg);
  return { dir, name: path.basename(dir), range: hasRange ? arg.slice(at + 1) : null };
}

export function collectRepo({ dir, name, range }, { since, until } = {}, run = execFileSync) {
  if (!range && !since) throw new Error(`${name}: give a range (<path>@<from>..<to>) or --since`);
  const args = ['-C', dir, 'log', '--no-merges', `--format=%H${SEP}%cI${SEP}%s`];
  if (range) args.push(range);
  else { args.push(`--since=${since}`); if (until) args.push(`--until=${until}`); }
  const out = run('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).map((line) => {
    const [sha, date, subject] = line.split(SEP);
    const parsed = parseSubject(subject);
    return { repo: name, sha, date, subject, ...parsed, internal: INTERNAL_TYPES.has(parsed.type) };
  });
}

export function summarize(inventory) {
  const lines = [];
  for (const repo of inventory.repos) {
    const commits = inventory.commits.filter((c) => c.repo === repo.name);
    lines.push(`${repo.name} (${repo.range ?? `since ${inventory.since}`}): ${commits.length} commits, ${commits.filter((c) => c.internal).length} internal`);
    const groups = new Map();
    for (const c of commits) groups.set(groupOf(c), [...(groups.get(groupOf(c)) ?? []), c]);
    for (const [group, list] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
      lines.push(`  ${group}  x${list.length}${list[0].internal ? '  [internal]' : ''}`);
      for (const c of list.slice(0, 6)) lines.push(`    ${c.sha.slice(0, 8)} ${c.text}`);
      if (list.length > 6) lines.push(`    ... ${list.length - 6} more`);
    }
  }
  return lines.join('\n');
}

function matches(selector, commit) {
  const colon = selector.indexOf(':');
  if (colon < 1) throw new Error(`selector "${selector}" must be "<repo>:<what>"`);
  const repo = selector.slice(0, colon);
  const what = selector.slice(colon + 1);
  if (repo !== '*' && repo !== commit.repo) return false;
  if (what === 'internal') return commit.internal;
  if (/^[0-9a-f]{7,40}$/.test(what)) return commit.sha.startsWith(what);
  return what === groupOf(commit) || what === commit.type;
}

export function checkPlan(inventory, plan) {
  const entries = [
    ...(plan.items ?? []).map((item) => ({ kind: 'item', label: item.title, covers: item.covers ?? [] })),
    ...(plan.left_out ?? []).map((item) => ({ kind: 'left_out', label: item.reason, covers: item.covers ?? [] })),
  ];
  const problems = [];
  for (const entry of entries) {
    if (!entry.label) problems.push(`a ${entry.kind} entry has no ${entry.kind === 'item' ? 'title' : 'reason'}`);
    for (const selector of entry.covers) {
      if (!inventory.commits.some((c) => matches(selector, c))) problems.push(`selector "${selector}" (${entry.label}) matches no shipped commit`);
    }
  }
  const coverage = entries.map((entry) => ({ ...entry, count: inventory.commits.filter((c) => entry.covers.some((s) => matches(s, c))).length }));
  const uncovered = inventory.commits.filter((c) => !entries.some((entry) => entry.covers.some((s) => matches(s, c))));
  return { coverage, uncovered, problems };
}

function parseArgs(argv) {
  const opts = { repos: [] };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--repo') opts.repos.push(parseRepoArg(argv[++i]));
    else if (flag === '--since') opts.since = argv[++i];
    else if (flag === '--until') opts.until = argv[++i];
    else if (flag === '--out') opts.out = argv[++i];
    else throw new Error(`unknown argument ${flag}`);
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'collect') {
      const opts = parseArgs(rest);
      if (!opts.repos.length) throw new Error('give at least one --repo');
      const commits = opts.repos.flatMap((repo) => collectRepo(repo, opts));
      const inventory = { schemaVersion: 1, since: opts.since ?? null, until: opts.until ?? null, repos: opts.repos.map(({ name, range }) => ({ name, range })), commits };
      if (opts.out) fs.writeFileSync(opts.out, `${JSON.stringify(inventory, null, 2)}\n`);
      console.log(summarize(inventory));
      console.log(`\n${commits.length} commits in ${opts.repos.length} repo(s)${opts.out ? `, written to ${opts.out}` : ''}`);
    } else if (cmd === 'check') {
      const [inventoryFile, planFile] = rest;
      if (!inventoryFile || !planFile) throw new Error('usage: bulletin.mjs check <inventory.json> <plan.json>');
      const inventory = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'));
      const result = checkPlan(inventory, JSON.parse(fs.readFileSync(planFile, 'utf8')));
      for (const entry of result.coverage) console.log(`${entry.kind === 'item' ? 'topic   ' : 'left out'} ${String(entry.count).padStart(4)}  ${entry.label}`);
      for (const problem of result.problems) console.log(`PROBLEM ${problem}`);
      for (const c of result.uncovered) console.log(`UNCOVERED ${c.repo} ${c.sha.slice(0, 8)} ${groupOf(c)}: ${c.text}`);
      const bad = result.problems.length + result.uncovered.length;
      console.log(bad ? `FAIL: ${result.uncovered.length} uncovered, ${result.problems.length} problem(s)` : `PASS: ${inventory.commits.length} shipped commits, all in a topic or left out with a reason`);
      process.exit(bad ? 3 : 0);
    } else {
      throw new Error('usage: bulletin.mjs collect|check (see the header of this file)');
    }
  } catch (error) {
    console.error(`bulletin: ${error.message}`);
    process.exit(2);
  }
}
