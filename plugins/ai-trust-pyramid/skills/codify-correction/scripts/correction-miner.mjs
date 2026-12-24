#!/usr/bin/env node
/**
 * correction-miner.mjs: mine git history for mistakes that keep happening, so each one can become a check.
 *
 * Signals (a mistake class is reported only when it occurred at least twice):
 *   revert        revert commits, grouped by the folder they touched
 *   fix           fix commits that touch the same file or folder again and again
 *   prose-growth  lines ADDED to agent instruction files over time (CLAUDE.md, AGENTS.md, .cursor/rules, .claude/rules):
 *                 every added line is a correction somebody typed instead of enforcing it
 *   suppression   suppression and workaround markers in the tree now (eslint-disable, noqa, nolint, @ts-ignore,
 *                 type: ignore, the to-do marker, HACK, workaround)
 *   review        (--reviews, needs the gh CLI) pull request review comments grouped by folder
 *
 * Usage: node correction-miner.mjs --root . --since 180d [--reviews] [--json]
 * Exit:  0 ok (even with no class found), 2 setup error (not a git repo, bad argument). Mining never gates.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HELP = `correction-miner.mjs: rank repeated mistake classes from git history.

Usage: node correction-miner.mjs --root . --since 180d [--reviews] [--json]

  --root <dir>   git repository (default: .)
  --since <when> Nd, Nw, Nm, Ny or an ISO date (default 180d)
  --reviews      also read pull request review comments through 'gh api' (reported as unavailable, loudly, when gh is missing)
  --json         print JSON { root, since, classes[], unavailable[] }

A class is { id, signal, key, count, examples[], next }. Only classes with count >= 2 are listed.
Exit codes: 0 ok, 2 setup error.`;

const INSTRUCTION_PATHSPECS = [':(glob)**/CLAUDE.md', ':(glob)**/AGENTS.md', ':(glob)**/.cursor/rules/**', ':(glob)**/.claude/rules/**', '.cursorrules', 'CLAUDE.md', 'AGENTS.md'];
const IGNORED_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|go\.sum|CHANGELOG\.md|dist\/|build\/|.*\.snap$|.*\.min\.js$)/;
const IMPERATIVE = /\b(never|always|must|must not|do not|don't|forbidden|required|only|should not|nunca|sempre|deve|proibido|obrigat[oó]rio|somente|apenas)\b/i;
const SUPPRESSIONS = [
  ['eslint-disable', 'eslint-disable'],
  ['noqa', '#\\s*noqa'],
  ['nolint', '//\\s*nolint'],
  ['ts-ignore', '@ts-ignore'],
  ['type-ignore', 'type:\\s*ignore'],
  ['todo-hack-workaround', `\\b(${['TO', 'DO'].join('')}|HACK|workaround)\\b`],
];
const MIN_COUNT = 2;

class MinerError extends Error {}

const run = (args, cwd, { allowFail = false } = {}) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (allowFail) return { failed: true, stdout: String(error.stdout ?? ''), status: error.status };
    throw new MinerError(`git ${args.join(' ')} failed: ${String(error.stderr || error.message).trim()}`);
  }
};

export function parseSince(value, now = new Date()) {
  const rel = /^(\d+)([dwmy])$/.exec(value);
  if (rel) return new Date(now.getTime() - Number(rel[1]) * { d: 1, w: 7, m: 30, y: 365 }[rel[2]] * 86_400_000).toISOString();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new MinerError(`--since "${value}" is not Nd, Nw, Nm, Ny or an ISO date`);
  return date.toISOString();
}

const folderOf = (file) => {
  const parts = file.split('/');
  return parts.length === 1 ? '.' : parts.slice(0, Math.min(2, parts.length - 1)).join('/');
};

/** Commits in the window with their files: [{ sha, subject, date, files[] }]. */
export function readCommits(root, sinceIso) {
  const out = run(['log', `--since=${sinceIso}`, '--no-merges', '--name-only', '--format=%x1e%H%x1f%cI%x1f%s'], root);
  return out.split('\x1e').filter((chunk) => chunk.trim() !== '').map((chunk) => {
    const [head, ...rest] = chunk.split('\n');
    const [sha, date, subject] = head.split('\x1f');
    return { sha, date, subject, files: rest.map((f) => f.trim()).filter(Boolean) };
  });
}

const FIX_RE = /^(fix|bugfix|hotfix)(\(|:|!|\s)|\bfix(es|ed)?\b/i;

export function revertClasses(commits) {
  const groups = new Map();
  for (const commit of commits.filter((c) => /^revert\b/i.test(c.subject))) {
    const folders = [...new Set(commit.files.filter((f) => !IGNORED_FILE.test(f)).map(folderOf))];
    for (const folder of folders.length > 0 ? folders : ['.']) groups.set(folder, [...(groups.get(folder) ?? []), commit]);
  }
  return [...groups].map(([folder, list]) => ({ signal: 'revert', key: folder, count: list.length, examples: list.slice(0, 5).map((c) => `${c.sha.slice(0, 8)} ${c.subject}`), next: 'Read what was reverted and why; if the same bad change keeps landing, make the bad change impossible (type, boundary rule) or fail it (check).' }));
}

export function fixClasses(commits) {
  const byFile = new Map();
  const byFolder = new Map();
  for (const commit of commits.filter((c) => FIX_RE.test(c.subject))) {
    const files = commit.files.filter((f) => !IGNORED_FILE.test(f));
    for (const file of files) byFile.set(file, [...(byFile.get(file) ?? []), commit]);
    for (const folder of new Set(files.map(folderOf))) byFolder.set(folder, [...(byFolder.get(folder) ?? []), commit]);
  }
  const classes = [...byFile].map(([file, list]) => ({ signal: 'fix', key: file, count: list.length, examples: list.slice(0, 5).map((c) => `${c.sha.slice(0, 8)} ${c.subject}`), next: 'Find the common root cause of these fixes; encode it as a check instead of fixing the next instance by hand.' }));
  const fileMax = new Map();
  for (const [file, list] of byFile) fileMax.set(folderOf(file), Math.max(fileMax.get(folderOf(file)) ?? 0, list.length));
  for (const [folder, list] of byFolder) {
    if (list.length > (fileMax.get(folder) ?? 0)) classes.push({ signal: 'fix', key: `${folder}/`, count: list.length, examples: list.slice(0, 5).map((c) => `${c.sha.slice(0, 8)} ${c.subject}`), next: 'Fixes keep landing in this folder across different files: look for a missing boundary, type or invariant.' });
  }
  return classes;
}

/** Lines added to instruction files, from a unified diff log. */
export function parseProseGrowth(logText) {
  const byFile = new Map();
  for (const chunk of logText.split('\x1e').filter((c) => c.trim() !== '')) {
    const lines = chunk.split('\n');
    const [sha, date] = lines[0].split('\x1f');
    let file;
    for (const line of lines.slice(1)) {
      const header = /^\+\+\+ b\/(.+)$/.exec(line);
      if (header) {
        file = header[1];
        continue;
      }
      if (!file || !line.startsWith('+') || line.startsWith('+++')) continue;
      const text = line.slice(1).trim();
      if (text.length < 12 || /^#{1,6}\s/.test(text) || /^[-|:\s]+$/.test(text) || /^```/.test(text)) continue;
      const entry = byFile.get(file) ?? { commits: new Set(), lines: [] };
      entry.commits.add(sha);
      entry.lines.push({ sha: sha.slice(0, 8), date: date?.slice(0, 10), text });
      byFile.set(file, entry);
    }
  }
  return [...byFile].map(([file, { commits, lines }]) => {
    const ranked = [...lines.filter((l) => IMPERATIVE.test(l.text)), ...lines.filter((l) => !IMPERATIVE.test(l.text))];
    return { signal: 'prose-growth', key: file, count: commits.size, examples: ranked.slice(0, 5).map((l) => `${l.sha} ${l.date}: ${l.text.slice(0, 140)}`), next: 'Each added line is a correction typed as prose. Run the codify-correction loop on each: make it a check, then replace the line with a pointer.', linesAdded: lines.length };
  });
}

export function suppressionClasses(root) {
  const classes = [];
  for (const [kind, pattern] of SUPPRESSIONS) {
    const result = run(['grep', '-n', '-I', '-E', pattern, '--', '.', ':(exclude)*lock*', ':(exclude)*.md', ':(exclude)node_modules', ':(exclude)dist'], root, { allowFail: true });
    if (result.failed && result.status !== 1) throw new MinerError(`git grep failed for ${kind}: exit ${result.status}`);
    const lines = (result.failed ? result.stdout : result).split('\n').filter(Boolean);
    if (lines.length === 0) continue;
    const perFile = new Map();
    for (const line of lines) {
      const file = line.split(':')[0];
      perFile.set(file, (perFile.get(file) ?? 0) + 1);
    }
    const top = [...perFile].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([file, n]) => `${file} (${n})`);
    classes.push({ signal: 'suppression', key: kind, count: lines.length, examples: top, next: 'Every suppression is a rule someone worked around. Count them in the ratchet (disable-directive pseudo-rule) and look for the rule that keeps being fought.' });
  }
  return classes;
}

export function reviewClasses(root, sinceIso) {
  let raw;
  try {
    raw = execFileSync('gh', ['api', '--paginate', '--slurp', 'repos/{owner}/{repo}/pulls/comments?per_page=100&sort=created&direction=desc'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    return { unavailable: `reviews: gh api failed or gh is not installed (${String(error.stderr || error.message).trim().split('\n')[0]})` };
  }
  let comments;
  try {
    comments = JSON.parse(raw).flat();
  } catch {
    return { unavailable: 'reviews: gh returned output that is not JSON' };
  }
  const groups = new Map();
  for (const comment of comments.filter((c) => c && typeof c.path === 'string' && c.created_at >= sinceIso)) {
    const folder = folderOf(comment.path);
    groups.set(folder, [...(groups.get(folder) ?? []), comment]);
  }
  return { classes: [...groups].map(([folder, list]) => ({ signal: 'review', key: folder, count: list.length, examples: list.slice(0, 5).map((c) => String(c.body ?? '').replace(/\s+/g, ' ').slice(0, 140)), next: 'Reviewers keep saying the same thing about this folder: the repeated comment is the rule to check.' })) };
}

/** Mines `root`. Returns { classes, unavailable }. */
export function mine({ root, since = '180d', reviews = false }) {
  if (run(['rev-parse', '--is-inside-work-tree'], root, { allowFail: true }).failed) throw new MinerError(`${root} is not inside a git work tree.`);
  const sinceIso = parseSince(since);
  const commits = readCommits(root, sinceIso);
  const growthLog = run(['log', `--since=${sinceIso}`, '--no-merges', '-p', '--unified=0', '--format=%x1e%H%x1f%cI', '--', ...INSTRUCTION_PATHSPECS], root);
  let classes = [...revertClasses(commits), ...fixClasses(commits), ...parseProseGrowth(growthLog), ...suppressionClasses(root)];
  const unavailable = [];
  if (reviews) {
    const result = reviewClasses(root, sinceIso);
    if (result.unavailable) unavailable.push(result.unavailable);
    else classes.push(...result.classes);
  }
  classes = classes.filter((c) => c.count >= MIN_COUNT).sort((a, b) => b.count - a.count || (a.signal + a.key < b.signal + b.key ? -1 : 1));
  classes.forEach((c, i) => {
    c.id = `M${String(i + 1).padStart(2, '0')}`;
  });
  return { root: root.replaceAll('\\', '/'), since: sinceIso, commitsScanned: commits.length, classes: classes.map(({ id, signal, key, count, examples, next, linesAdded }) => ({ id, signal, key, count, ...(linesAdded === undefined ? {} : { linesAdded }), examples, next })), unavailable };
}

function parseArgs(argv) {
  const options = { root: '.', since: '180d', reviews: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--reviews') options.reviews = true;
    else if (arg === '--root') options.root = argv[++i];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else if (arg === '--since') options.since = argv[++i];
    else if (arg.startsWith('--since=')) options.since = arg.slice(8);
    else throw new MinerError(`unknown argument "${arg}". Run with --help.`);
  }
  if (!options.root || !options.since) throw new MinerError('--root and --since need values');
  return options;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(`${HELP}\n`);
      return 0;
    }
    const root = path.resolve(options.root);
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new MinerError(`root "${options.root}" is not a directory.`);
    const result = mine({ root, since: options.since, reviews: options.reviews });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return 0;
    }
    process.stdout.write(`${result.commitsScanned} commits since ${result.since.slice(0, 10)}; ${result.classes.length} mistake classes with at least ${MIN_COUNT} occurrences\n`);
    for (const c of result.classes) {
      process.stdout.write(`${c.id} [${c.signal}] x${c.count} ${c.key}\n`);
      for (const example of c.examples) process.stdout.write(`    ${example}\n`);
      process.stdout.write(`    next: ${c.next}\n`);
    }
    if (result.classes.length === 0) process.stdout.write('No class reached 2 occurrences: nothing to codify from history yet.\n');
    for (const note of result.unavailable) process.stderr.write(`correction-miner: not run, ${note}\n`);
    return 0;
  } catch (error) {
    if (error instanceof MinerError) {
      process.stderr.write(`correction-miner: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
