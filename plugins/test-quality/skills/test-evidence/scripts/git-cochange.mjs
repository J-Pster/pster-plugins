#!/usr/bin/env node
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';
import { parseArgs, listTrackedFiles, isSpecFile, toPosix, writeJson, isMain, runCli } from './common.mjs';

const HELP = `git-cochange: per-spec change history from ONE git log pass

Usage:
  node git-cochange.mjs --repo <path> [--paths <subdir>] [--since 2.years] [--out f.json] [--top 50]

For each git-tracked spec file: commits touching it, the guessed subject file (same dir, spec
suffix removed, if tracked), sameCommitCoChange, coChangeRatio, snapshotCommits (commits touching
__snapshots__/<name>.snap), bugLinked commits (spec or subject touched by a commit whose subject
line matches fix|bug|regress|hotfix|security|vuln|leak|idor|tenant|cross-org|auth; commits touching more
than 100 files are ignored for this link, they are mass edits), firstSeen and
lastTouched.

Options:
  --repo <path>    Repository root (default: current directory)
  --paths <dir>    Restrict specs and history to this repo-relative directory
  --since <spec>   Passed to git log --since (for example 2.years); default is full history
  --top <N>        Cap on changeDetectorCandidates and regressionKeep lists (default 50)
  --all-specs      Include every spec record in the output
  --out <file>     Write JSON here instead of stdout
  --help           Show this text

Limits: rename-tolerant tracking is NOT implemented. History before a rename or move is
attributed to the old path and is not counted, so ratios for moved files are understated.
changeDetectorCandidates (commits >= 5 and coChangeRatio >= 0.8) is a triage hint only.
`;

const BUG_RE = /\b(fix\w*|bug\w*|regress\w*|hotfix\w*|security|vuln\w*|leak\w*|idor|tenant\w*|cross-org|authn|authz|auth|authenticat\w*|authoriz\w*|permission\w*)\b/i;
const SENTINEL = '@@COMMIT@@';
const BUG_LINK_MAX_FILES = 100;
const SPEC_SUFFIX_RE = /\.(spec|test|e2e-spec|cy)(\.(ts|tsx|js|jsx|mjs|cjs))$/;
const SUBJECT_EXTS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'];

export function guessSubject(specPath, trackedSet) {
  const m = SPEC_SUFFIX_RE.exec(specPath);
  if (!m) return null;
  const stem = specPath.slice(0, m.index);
  const dirs = [stem];
  const slash = stem.lastIndexOf('/');
  const dir = slash >= 0 ? stem.slice(0, slash) : '';
  const base = stem.slice(slash + 1);
  if (/(^|\/)__tests__$/.test(dir)) dirs.push(`${dir.slice(0, Math.max(dir.lastIndexOf('/'), 0))}${dir.includes('/') ? '/' : ''}${base}`);
  const origExt = m[3];
  for (const d of dirs) {
    for (const ext of [origExt, ...SUBJECT_EXTS.filter((e) => e !== origExt)]) {
      const candidate = `${d}.${ext}`;
      if (trackedSet.has(candidate)) return candidate;
    }
  }
  return null;
}

export function createAccumulator({ tracked, specs }) {
  const trackedSet = new Set(tracked);
  const roles = new Map();
  const stats = new Map();
  const addRole = (file, spec, role) => {
    if (!roles.has(file)) roles.set(file, []);
    roles.get(file).push({ spec, role });
  };
  for (const spec of specs) {
    const subject = guessSubject(spec, trackedSet);
    const slash = spec.lastIndexOf('/');
    const dir = slash >= 0 ? spec.slice(0, slash + 1) : '';
    const base = spec.slice(slash + 1);
    stats.set(spec, {
      file: spec,
      subject,
      commits: 0,
      sameCommitCoChange: 0,
      coChangeRatio: 0,
      snapshotCommits: 0,
      bugLinkedTotal: 0,
      bugLinked: [],
      firstSeen: null,
      lastTouched: null,
    });
    addRole(spec, spec, 'spec');
    if (subject) addRole(subject, spec, 'subject');
    for (const snap of [`${dir}__snapshots__/${base}.snap`, `${dir}__snapshots__/${base.replace(SPEC_SUFFIX_RE, '')}.snap`]) addRole(snap, spec, 'snap');
  }

  let current = null;
  let commitsScanned = 0;

  const flush = () => {
    if (!current) return;
    commitsScanned++;
    const touched = new Map();
    for (const file of current.files) {
      const hits = roles.get(file);
      if (!hits) continue;
      for (const { spec, role } of hits) {
        if (!touched.has(spec)) touched.set(spec, new Set());
        touched.get(spec).add(role);
      }
    }
    const bug = BUG_RE.test(current.subject) && current.files.length <= BUG_LINK_MAX_FILES;
    for (const [spec, set] of touched) {
      const s = stats.get(spec);
      const touchesSpec = set.has('spec');
      if (touchesSpec) {
        s.commits++;
        if (set.has('subject')) s.sameCommitCoChange++;
        if (set.has('snap')) s.snapshotCommits++;
        s.firstSeen = current.date;
        if (!s.lastTouched) s.lastTouched = current.date;
      }
      if (bug && (touchesSpec || set.has('subject'))) {
        s.bugLinkedTotal++;
        if (s.bugLinked.length < 10) s.bugLinked.push({ sha: current.sha, date: current.date, subject: current.subject });
      }
    }
    current = null;
  };

  return {
    line(line) {
      if (line.startsWith(SENTINEL)) {
        flush();
        const [sha, date, ...rest] = line.slice(SENTINEL.length).split('\t');
        current = { sha, date, subject: rest.join('\t'), files: [] };
      } else if (current && line) {
        current.files.push(line);
      }
    },
    finish() {
      flush();
      for (const s of stats.values()) s.coChangeRatio = s.commits ? Math.round((s.sameCommitCoChange / s.commits) * 1000) / 1000 : 0;
      return { commitsScanned, specs: [...stats.values()] };
    },
  };
}

export function buildReport({ repo, since, paths, top, specs, commitsScanned, allSpecs }) {
  const detectors = specs
    .filter((s) => s.commits >= 5 && s.coChangeRatio >= 0.8)
    .sort((a, b) => b.coChangeRatio - a.coChangeRatio || b.commits - a.commits);
  const keep = specs.filter((s) => s.bugLinked.length > 0).sort((a, b) => b.bugLinkedTotal - a.bugLinkedTotal || (a.file < b.file ? -1 : 1));
  const report = {
    tool: 'git-cochange',
    version: 1,
    repo: toPosix(repo),
    since: since ?? null,
    paths: paths ?? null,
    commitsScanned,
    specsAnalyzed: specs.length,
    note: 'changeDetectorCandidates is a triage hint only: a spec that always changes with its subject may be a change detector or may just be well maintained. Rename history is not followed.',
    changeDetectorCandidatesTotal: detectors.length,
    changeDetectorCandidates: detectors.slice(0, top),
    regressionKeepTotal: keep.length,
    regressionKeep: keep.slice(0, top),
  };
  if (allSpecs) report.specs = specs;
  return report;
}

function streamLog(repo, { since, paths }, onLine) {
  const args = ['-C', repo, '-c', 'core.quotepath=false', 'log', '--no-merges', '--no-renames', '--name-only', `--format=${SENTINEL}%H%x09%ad%x09%s`, '--date=short'];
  if (since) args.push(`--since=${since}`);
  if (paths) args.push('--', paths);
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', onLine);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git log failed (${code}): ${stderr.trim()}`))));
  });
}

export async function main(argv) {
  const opts = parseArgs(argv, { repo: 'string', paths: 'string', since: 'string', out: 'string', top: 'string', 'all-specs': 'boolean', help: 'boolean' });
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const repo = path.resolve(opts.repo ?? '.');
  const top = opts.top ? Number(opts.top) : 50;
  const paths = opts.paths ? toPosix(opts.paths).replace(/\/+$/, '') : null;
  const tracked = listTrackedFiles(repo);
  const specs = tracked.filter((f) => isSpecFile(f) && (!paths || f === paths || f.startsWith(`${paths}/`)));
  const acc = createAccumulator({ tracked, specs });
  const started = Date.now();
  await streamLog(repo, { since: opts.since, paths }, (line) => acc.line(line));
  const { commitsScanned, specs: stats } = acc.finish();
  const report = buildReport({ repo, since: opts.since, paths, top, specs: stats, commitsScanned, allSpecs: opts.allSpecs });
  writeJson(report, opts.out);
  process.stderr.write(
    `git-cochange: ${commitsScanned} commits, ${stats.length} specs in ${((Date.now() - started) / 1000).toFixed(1)}s; ` +
      `${report.changeDetectorCandidatesTotal} change-detector candidates (hint only), ${report.regressionKeepTotal} bug-linked specs\n`,
  );
  return 0;
}

if (isMain(import.meta.url)) runCli(main);
