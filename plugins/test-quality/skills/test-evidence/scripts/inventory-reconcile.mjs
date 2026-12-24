#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, listTrackedFiles, isSpecFile, toPosix, writeJson, isMain, runCli } from './common.mjs';

const HELP = `inventory-reconcile: compare git-tracked spec files with what test runners actually list

Usage:
  node inventory-reconcile.mjs --repo <path> --listed <file> [--listed <file> ...] [--out f.json]

Each --listed file is one of:
  Jest        jest --listTests --json            (array of absolute path strings)
  Vitest      vitest list --json                 (array of objects with file and name)
  Playwright  playwright test --list --reporter=json   (object with a suites tree)

Findings:
  NEVER_RUN         tracked spec file that no runner lists (it never executes)
  UNTRACKED_LISTED  file a runner lists that git does not track
Also reported: counts per runner and files listed by 2 or more runners (informational).

Options:
  --repo <path>   Repository root (default: current directory)
  --listed <f>    Runner output file, repeatable
  --out <file>    Write JSON here instead of stdout
  --no-git        List tracked files by walking the directory instead of git ls-files
  --help          Show this text

Exit 0 normally, 2 when no listed input could be parsed. Only specs the listed runners were
configured to cover can be judged: pass every runner config (unit, e2e, component) or expect
NEVER_RUN for the ones you left out.
`;

const normalizeSlashes = (p) => p.replace(/\\/g, '/');

function extractJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const starts = [text.indexOf('['), text.indexOf('{')].filter((i) => i >= 0).sort((a, b) => a - b);
    for (const s of starts) {
      const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
      try {
        return JSON.parse(text.slice(s, end + 1));
      } catch {
        // try the next start
      }
    }
    return null;
  }
}

export function parseListing(text) {
  const data = extractJson(text);
  if (data === null) return null;
  if (Array.isArray(data)) {
    if (data.every((x) => typeof x === 'string')) return { format: 'jest', files: [...new Set(data)], roots: [] };
    if (data.every((x) => x && typeof x === 'object' && typeof x.file === 'string')) {
      return { format: 'vitest', files: [...new Set(data.map((x) => x.file))], roots: [] };
    }
    return null;
  }
  if (data && typeof data === 'object' && Array.isArray(data.suites)) {
    const files = new Set();
    const visit = (suite) => {
      if (typeof suite.file === 'string') files.add(suite.file);
      for (const spec of suite.specs ?? []) if (typeof spec.file === 'string') files.add(spec.file);
      for (const child of suite.suites ?? []) visit(child);
    };
    data.suites.forEach(visit);
    const roots = [data.config?.rootDir, ...(data.config?.projects ?? []).flatMap((p) => [p.testDir, p.rootDir])].filter(Boolean);
    return { format: 'playwright', files: [...files], roots };
  }
  return null;
}

export function reconcile({ repo, tracked, listings }) {
  const repoPosix = toPosix(path.resolve(repo));
  const repoLower = repoPosix.toLowerCase();
  const trackedSet = new Set(tracked);
  const trackedAll = new Set(tracked);

  const suffixIndex = new Map();
  for (const t of trackedSet) {
    const base = t.slice(t.lastIndexOf('/') + 1);
    if (!suffixIndex.has(base)) suffixIndex.set(base, []);
    suffixIndex.get(base).push(t);
  }

  const resolveOne = (raw, roots) => {
    const p = normalizeSlashes(raw);
    const isAbs = p.startsWith('/') || /^[A-Za-z]:\//.test(p);
    if (!isAbs) {
      for (const root of [...roots.map(normalizeSlashes), repoPosix]) {
        const abs = path.posix.normalize(`${root}/${p}`);
        const rel = abs.toLowerCase().startsWith(`${repoLower}/`) ? abs.slice(repoPosix.length + 1) : null;
        if (rel && trackedAll.has(rel)) return rel;
      }
      const clean = path.posix.normalize(p);
      return trackedAll.has(clean) ? clean : clean;
    }
    if (p.toLowerCase().startsWith(`${repoLower}/`)) return p.slice(repoPosix.length + 1);
    const candidates = suffixIndex.get(p.slice(p.lastIndexOf('/') + 1)) ?? [];
    const hit = candidates.filter((c) => p.endsWith(`/${c}`)).sort((a, b) => b.length - a.length)[0];
    return hit ?? p;
  };

  const runners = [];
  const listedBy = new Map();
  for (const l of listings) {
    const rel = new Set(l.files.map((f) => resolveOne(f, l.roots ?? [])));
    for (const f of rel) {
      if (!listedBy.has(f)) listedBy.set(f, []);
      listedBy.get(f).push(l.label);
    }
    runners.push({
      runner: l.label,
      format: l.format,
      listed: rel.size,
      matchedTracked: [...rel].filter((f) => trackedSet.has(f)).length,
      untrackedListed: [...rel].filter((f) => !trackedSet.has(f)).length,
    });
  }

  const neverRun = tracked.filter((f) => !listedBy.has(f)).sort();
  const untrackedListed = [...listedBy]
    .filter(([f]) => !trackedSet.has(f))
    .map(([file, by]) => ({ file, runners: by }))
    .sort((a, b) => (a.file < b.file ? -1 : 1));
  const duplicates = [...listedBy]
    .filter(([, by]) => by.length > 1)
    .map(([file, by]) => ({ file, runners: by }))
    .sort((a, b) => (a.file < b.file ? -1 : 1));

  return { runners, neverRun, untrackedListed, duplicates };
}

export async function main(argv) {
  const opts = parseArgs(argv, { repo: 'string', listed: 'list', out: 'string', 'no-git': 'boolean', help: 'boolean' });
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const repo = path.resolve(opts.repo ?? '.');
  const listings = [];
  const unparsed = [];
  for (const file of opts.listed) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      unparsed.push({ file, reason: err.message });
      continue;
    }
    const parsed = parseListing(text);
    if (!parsed) unparsed.push({ file, reason: 'unrecognized format' });
    else listings.push({ ...parsed, label: `${parsed.format}:${path.basename(file)}` });
  }
  if (listings.length === 0) {
    process.stderr.write(`inventory-reconcile: no listed input could be parsed (${unparsed.map((u) => `${u.file}: ${u.reason}`).join('; ') || 'none given'}).\n`);
    return 2;
  }

  const tracked = listTrackedFiles(repo, { noGit: opts.noGit }).filter(isSpecFile);
  const result = reconcile({ repo, tracked, listings });
  const findings = [
    ...result.neverRun.map((file) => ({ rule: 'NEVER_RUN', file })),
    ...result.untrackedListed.map((u) => ({ rule: 'UNTRACKED_LISTED', file: u.file, runners: u.runners })),
  ];
  const report = {
    tool: 'inventory-reconcile',
    version: 1,
    repo: toPosix(repo),
    trackedSpecs: tracked.length,
    summary: { NEVER_RUN: result.neverRun.length, UNTRACKED_LISTED: result.untrackedListed.length, duplicates: result.duplicates.length },
    runners: result.runners,
    unparsed,
    findings,
    duplicates: result.duplicates,
  };
  writeJson(report, opts.out);
  process.stderr.write(
    `inventory-reconcile: ${tracked.length} tracked specs, ${report.summary.NEVER_RUN} never run, ${report.summary.UNTRACKED_LISTED} untracked listed, ${report.summary.duplicates} listed by 2+ runners\n` +
      result.runners.map((r) => `  ${r.runner}: ${r.listed} listed, ${r.matchedTracked} tracked, ${r.untrackedListed} untracked\n`).join(''),
  );
  return 0;
}

if (isMain(import.meta.url)) runCli(main);
