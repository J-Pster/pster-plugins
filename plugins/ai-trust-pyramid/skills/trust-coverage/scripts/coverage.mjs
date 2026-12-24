#!/usr/bin/env node
/**
 * coverage.mjs: answer "is every repository actually protected?" and fail the rollout when it is not.
 *
 * Scans every git repository directly under --root (or the root itself when it is a repository) and reports, per repo:
 * kit version, vendored-copy integrity (anchored against the SOURCE of the kit when --kit is given), git hooks wired,
 * commit-msg wired, a CI job named Lint, enabled rule count, frozen violations per rule, agent-guard rules file,
 * ceilings, and version skew. Non-git folders are listed as not scannable; repos without a vendored kit are listed as
 * not covered. This script only reports what it can see: list known uncovered repos yourself.
 *
 * It imports nothing from the kit itself. It imports the layout module of the sibling ratchet-gate skill (which gate layout
 * a repo uses, see layout.mjs) and its own baseline-history.mjs for --history. Both layouts are covered: trust-kit (this
 * plugin's gate, integrity anchored here) and lint-kit (the gate, integrity anchored by that kit's own coverage.mjs and
 * reported as "NOT CHECKED HERE" with the command to run). The rules doc status comes from the repo's vendored rules-doc.mjs --check.
 *
 * Usage: node coverage.mjs --root <dir> [--json] [--kit <dir|git repo>] [--max-skew N] [--history [--since 30d]]
 * Exit:  0 ok (warnings allowed), 1 TAMPERED, CI Lint job MISSING, commit-msg NOT wired, hooks NOT wired or an invalid
 *        baseline in a covered repo (each named on stderr), 2 setup error (no root, no repos, bad argument).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LayoutError, detectLayout } from '../../ratchet-gate/scripts/layout.mjs';
import { historyForRepo } from './baseline-history.mjs';

const HELP = `coverage.mjs: is every repository protected by the trust kit?

Usage: node coverage.mjs --root <dir> [--json] [--kit <dir|git repo>] [--max-skew N] [--history [--since 30d]]

  --root <dir>      folder holding the repositories (or a repository itself)
  --kit <path>      SOURCE of the kit (a plugin checkout, a kit directory, or a git repo with release tags). Integrity is
                    anchored against it. Without it the kit bundled with this plugin
                    (skills/ratchet-gate/scripts/kit) is used when present, and the output says "bundled default kit".
                    Only when neither exists is integrity SELF-ATTESTED, and a warning says so.
  --max-skew <N>    warn when a repo is more than N minor versions behind the newest version seen (major counts 100)
  --history         add the like-for-like baseline trend from git (see baseline-history.mjs); --since limits it
  --json            print JSON

Exit codes: 0 ok, 1 TAMPERED | CI Lint job MISSING | commit-msg NOT wired | hooks NOT wired | invalid baseline,
2 setup error.`;

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage']);
const DEFAULT_TRUST_KIT_DIR = 'tools/trust-kit';
const KIT_PREFIXES = ['skills/ratchet-gate/scripts/kit/', ''];
const RATCHET_RE = /ratchet\.mjs|trust-kit|guard-baseline\.mjs/;
const COMMIT_MSG_RE = /commit-msg-guard\.mjs|trust-kit[^\n]*commit-msg/;

export class CoverageError extends Error {}

const lfNormalize = (buffer) => Buffer.from(buffer.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');

/** sha256 over sorted `path NUL content NUL` pairs; content is CRLF-normalized so Windows checkouts hash the same. */
export function hashFiles(files) {
  const hash = createHash('sha256');
  for (const name of [...files.keys()].sort()) {
    hash.update(Buffer.from(name, 'utf8'));
    hash.update(Buffer.from([0]));
    hash.update(lfNormalize(files.get(name)));
    hash.update(Buffer.from([0]));
  }
  return hash.digest('hex');
}

/** Reads a directory into a Map of forward-slash path -> Buffer. `skipTopDirs` are top-level folders to leave out. */
export function readDirFiles(dir, { skipTopDirs = [], skipNames = [] } = {}) {
  const files = new Map();
  const visit = (current, rel) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (rel === '' && skipTopDirs.includes(entry.name)) continue;
        visit(path.join(current, entry.name), childRel);
      } else if (entry.isFile() && !(rel === '' && skipNames.includes(entry.name))) files.set(childRel, readFileSync(path.join(current, entry.name)));
    }
  };
  visit(dir, '');
  return files;
}

const git = (args, cwd, { buffer = false, allowFail = false } = {}) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: buffer ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (allowFail) return undefined;
    throw new CoverageError(`git ${args.join(' ')} failed in ${cwd}: ${String(error.stderr || error.message).trim()}`);
  }
};

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return undefined;
  }
};
const readText = (file) => {
  try {
    return readFileSync(file, 'utf8').replace(/^﻿/, '');
  } catch {
    return '';
  }
};

/** Kit source: a working tree directory, or a git repo read at a release tag. Resolved per version, cached by the caller. */
export function resolveKitSource(kitPath, version) {
  const base = path.resolve(kitPath);
  if (!existsSync(base)) throw new CoverageError(`--kit "${kitPath}" does not exist.`);
  const kitDirs = KIT_PREFIXES.map((prefix) => path.join(base, prefix)).filter((dir) => existsSync(path.join(dir, 'ratchet.mjs')));
  const treeDir = kitDirs[0];
  const treeVersion = treeDir ? readJson(path.join(treeDir, 'kit.json'))?.kitVersion : undefined;
  if (treeDir && treeVersion === version) {
    return { kind: 'working-tree', label: `${path.relative(process.cwd(), treeDir) || treeDir} (${version})`, files: readDirFiles(treeDir, { skipTopDirs: ['test'], skipNames: ['VERSION.json'] }) };
  }
  const top = git(['rev-parse', '--show-toplevel'], base, { allowFail: true })?.trim();
  if (top) {
    for (const tag of [`v${version}`, version, `ai-trust-pyramid@${version}`]) {
      const commit = git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], top, { allowFail: true })?.trim();
      if (!commit) continue;
      const listing = git(['ls-tree', '-r', '-z', '--name-only', commit], top).split('\0').filter(Boolean);
      const prefix = KIT_PREFIXES.find((p) => listing.includes(`${p}ratchet.mjs`));
      if (prefix === undefined) continue;
      const files = new Map();
      for (const name of listing.filter((n) => n.startsWith(prefix))) {
        const inner = name.slice(prefix.length);
        if (inner.startsWith('test/') || inner === 'VERSION.json') continue;
        files.set(inner, git(['show', `${commit}:${name}`], top, { buffer: true }));
      }
      return { kind: 'tag', label: `tag ${tag}`, files };
    }
  }
  return { kind: 'unknown', label: `version ${version} is not known to ${kitPath}`, files: undefined };
}

const fileDiff = (expected, actual) => {
  const missing = [...expected.keys()].filter((name) => !actual.has(name));
  const extra = [...actual.keys()].filter((name) => !expected.has(name));
  const changed = [...expected.keys()].filter((name) => actual.has(name) && !lfNormalize(expected.get(name)).equals(lfNormalize(actual.get(name))));
  return { missing: missing.sort(), extra: extra.sort(), changed: changed.sort() };
};
const describeDiff = (diff) => [
  diff.changed.length ? `changed: ${diff.changed.slice(0, 5).join(', ')}` : '',
  diff.missing.length ? `missing: ${diff.missing.slice(0, 5).join(', ')}` : '',
  diff.extra.length ? `extra: ${diff.extra.slice(0, 5).join(', ')}` : '',
].filter(Boolean).join('; ');

/** Integrity of one vendored copy. Returns { status: 'OK'|'TAMPERED'|'SELF-ATTESTED'|'not covered', detail }. */
export function checkIntegrity({ repo, kitDir, kitSource }) {
  const dir = path.join(repo, kitDir);
  const versionFile = path.join(dir, 'VERSION.json');
  if (!existsSync(versionFile)) return { status: 'not covered', detail: `no ${kitDir}/VERSION.json` };
  const meta = readJson(versionFile);
  if (!meta || typeof meta.version !== 'string' || typeof meta.sha256 !== 'string') {
    return { status: 'TAMPERED', detail: `${kitDir}/VERSION.json is not valid (needs version and sha256)` };
  }
  const vendored = readDirFiles(dir, { skipNames: ['VERSION.json'] });
  const vendoredHash = hashFiles(vendored);
  if (kitSource === undefined) {
    return vendoredHash === meta.sha256
      ? { status: 'SELF-ATTESTED', detail: 'files match VERSION.json, but no --kit source was given to anchor the hash', version: meta.version }
      : { status: 'TAMPERED', detail: 'vendored files do not match VERSION.json sha256', version: meta.version };
  }
  if (kitSource.kind === 'unknown') return { status: 'TAMPERED', detail: kitSource.label, version: meta.version };
  const sourceHash = hashFiles(kitSource.files);
  if (vendoredHash === meta.sha256 && meta.sha256 === sourceHash) return { status: 'OK', detail: `matches ${kitSource.label}`, version: meta.version };
  const reasons = [];
  if (vendoredHash !== sourceHash) reasons.push(`vendored files differ from source ${kitSource.label}${describeDiff(fileDiff(kitSource.files, vendored)) ? ` (${describeDiff(fileDiff(kitSource.files, vendored))})` : ''}`);
  if (meta.sha256 !== sourceHash) reasons.push('VERSION.json sha256 differs from the source hash');
  if (meta.sha256 !== vendoredHash) reasons.push('VERSION.json sha256 differs from the vendored files');
  return { status: 'TAMPERED', detail: reasons.join('; '), version: meta.version };
}

/** Text of the scripts a hook names (npm scripts, make targets, shell and node files), up to `depth` levels. */
function reaches(repo, text, regex, depth = 3, seen = new Set()) {
  const body = text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n');
  if (regex.test(body)) return true;
  if (depth === 0) return false;
  const pkg = readJson(path.join(repo, 'package.json'));
  const next = [];
  for (const m of body.matchAll(/(?:npm run|pnpm run|pnpm|yarn run|yarn|bun run)\s+([\w:.-]+)/g)) {
    const script = pkg?.scripts?.[m[1]];
    if (typeof script === 'string' && !seen.has(`s:${m[1]}`)) {
      seen.add(`s:${m[1]}`);
      next.push(script);
    }
  }
  for (const m of body.matchAll(/(?:^|[\s"'=(])\.?\/?((?:[\w.-]+\/)*[\w.-]+\.(?:sh|mjs|cjs|js|ps1))(?=$|[\s"')])/gm)) {
    const file = path.join(repo, m[1]);
    if (!seen.has(`f:${m[1]}`) && existsSync(file) && statSync(file).isFile()) {
      seen.add(`f:${m[1]}`);
      next.push(readText(file));
    }
  }
  return next.some((entry) => reaches(repo, entry, regex, depth - 1, seen));
}

/** Is the git hook `name` wired: will git run it, and does it reach the kit? */
export function hookStatus(repo, name, regex) {
  const hooksPathRaw = git(['config', '--get', 'core.hooksPath'], repo, { allowFail: true })?.trim() || undefined;
  const hooksPath = hooksPathRaw?.replace(/[\\/]+$/, '');
  const gitHooksDir = (() => {
    const out = git(['rev-parse', '--git-path', 'hooks'], repo, { allowFail: true })?.trim();
    return out ? path.resolve(repo, out) : path.join(repo, '.git', 'hooks');
  })();
  const candidates = [];
  const add = (file, active, why) => existsSync(file) && statSync(file).isFile() && candidates.push({ file, active, why });
  add(path.join(repo, '.husky', name), true, 'husky');
  if (hooksPath && hooksPath !== '.husky' && hooksPath !== '.husky/_') add(path.resolve(repo, hooksPath, name), true, `core.hooksPath=${hooksPathRaw}`);
  for (const dir of ['.githooks', 'hooks', 'scripts/hooks', 'scripts/git-hooks']) {
    if (hooksPath !== dir) add(path.join(repo, dir, name), false, `${dir}/${name} exists but core.hooksPath is ${hooksPathRaw ?? 'unset'}`);
  }
  const localHook = path.join(gitHooksDir, name);
  add(localHook, true, '.git/hooks');
  for (const config of ['.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml']) {
    const file = path.join(repo, config);
    if (existsSync(file) && existsSync(localHook)) candidates.push({ file, active: true, why: `${config} installed into .git/hooks` });
  }
  for (const candidate of candidates.filter((c) => c.active)) {
    if (reaches(repo, readText(candidate.file), regex)) return { wired: true, detail: `${path.relative(repo, candidate.file).replaceAll('\\', '/')} reaches the kit` };
  }
  const inactive = candidates.find((c) => !c.active);
  if (inactive) return { wired: false, detail: inactive.why };
  if (candidates.length > 0) return { wired: false, detail: `${path.relative(repo, candidates[0].file).replaceAll('\\', '/')} does not reach the kit` };
  return { wired: false, detail: `no ${name} hook found` };
}

/** Does any CI configuration define a job named Lint? */
export function ciLintJob(repo) {
  const workflowDir = path.join(repo, '.github', 'workflows');
  const files = existsSync(workflowDir) ? readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join(workflowDir, f)) : [];
  for (const file of files) {
    const lines = readText(file).split(/\r?\n/);
    let inJobs = false;
    let current;
    const blocks = [];
    for (const line of lines) {
      if (/^jobs:\s*$/.test(line)) {
        inJobs = true;
        continue;
      }
      if (inJobs && /^\S/.test(line) && line.trim() !== '') inJobs = false;
      if (!inJobs) continue;
      const job = /^ {2}([\w-]+):\s*$/.exec(line);
      if (job) {
        current = { id: job[1], body: [] };
        blocks.push(current);
      } else if (current) current.body.push(line);
    }
    for (const block of blocks) {
      if (block.id.toLowerCase() === 'lint' || block.body.some((line) => /^ {4}name:\s*["']?lint["']?\s*$/i.test(line))) {
        return { present: true, detail: `${path.relative(repo, file).replaceAll('\\', '/')} job ${block.id}` };
      }
    }
  }
  const gitlab = path.join(repo, '.gitlab-ci.yml');
  if (existsSync(gitlab) && /^lint:\s*$/im.test(readText(gitlab))) return { present: true, detail: '.gitlab-ci.yml job lint' };
  const circle = path.join(repo, '.circleci', 'config.yml');
  if (existsSync(circle) && /^ {2}lint:\s*$/im.test(readText(circle))) return { present: true, detail: '.circleci/config.yml job lint' };
  return { present: false, detail: 'no job named Lint in .github/workflows, .gitlab-ci.yml or .circleci/config.yml' };
}

/**
 * The rules doc status of a repo, from its own vendored `rules-doc.mjs --check` (layout.commands.rulesDoc).
 * `not available` (no such script in the vendored kit) is not an error; a failing check is `needs regeneration`
 * (exit 1, the doc is stale, missing or an enabled rule has no catalog entry) and a broken catalog or config is `error`.
 */
export function rulesDocStatus(repo, layout) {
  const doc = layout.commands.rulesDoc;
  if (doc === null) return { status: 'not available', detail: `no ${layout.scriptsDir}/rules-doc.mjs in the vendored kit` };
  const run = spawnSync(process.execPath, [doc.script, '--check'], { cwd: repo, encoding: 'utf8', timeout: 120000 });
  const firstLine = (text) => text.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== '') ?? '';
  if (run.error) return { status: 'error', detail: `cannot run ${doc.script}: ${run.error.message}` };
  if (run.status === 0) return { status: 'current', detail: firstLine(run.stdout) };
  const detail = firstLine(run.stderr) || firstLine(run.stdout);
  return run.status === 1 ? { status: 'needs regeneration', detail: `${detail} Fix: ${doc.write}` } : { status: 'error', detail: `${doc.script} exited ${run.status}: ${detail}` };
}

/** Enabled rules and frozen violations from the repo's baseline files. */
export function baselineStats(repo, names) {
  const baselines = [];
  const frozenByRule = {};
  const enabled = new Set();
  const invalid = [];
  for (const name of names) {
    const data = readJson(path.join(repo, name));
    if (!data || !Array.isArray(data.enabledRules) || !data.violations || typeof data.violations !== 'object') {
      invalid.push(name);
      continue;
    }
    let frozen = 0;
    for (const perRule of Object.values(data.violations)) {
      for (const [rule, count] of Object.entries(perRule)) {
        if (!Number.isInteger(count) || count < 1) continue;
        frozen += count;
        frozenByRule[rule] = (frozenByRule[rule] ?? 0) + count;
      }
    }
    for (const rule of data.enabledRules) enabled.add(rule);
    baselines.push({ file: name, enabledRules: data.enabledRules.length, frozen, frozenScopes: Array.isArray(data.frozenScopes) ? data.frozenScopes.length : 0 });
  }
  const sorted = Object.fromEntries(Object.entries(frozenByRule).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
  return { baselines, invalid, enabledRules: enabled.size, frozenTotal: Object.values(frozenByRule).reduce((a, b) => a + b, 0), frozenByRule: sorted };
}

const parseSemver = (version) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ''));
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : undefined;
};
const compareSemver = (a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch;
/** Minor versions behind `newest`; a major behind counts 100 per major. */
export function skewOf(version, newest) {
  const v = parseSemver(version);
  const n = parseSemver(newest);
  if (!v || !n || compareSemver(v, n) >= 0) return 0;
  return v.major < n.major ? (n.major - v.major) * 100 : n.minor - v.minor;
}

/** Discovers repositories under `root`. */
export function discoverRepos(root) {
  if (existsSync(path.join(root, '.git'))) return { repos: [root], notScannable: [] };
  const repos = [];
  const notScannable = [];
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const dir = path.join(root, entry.name);
    if (existsSync(path.join(dir, '.git'))) repos.push(dir);
    else notScannable.push(entry.name);
  }
  return { repos, notScannable };
}

/** Builds the report for every repo. */
export function buildReport({ root, kit, kitOrigin = 'explicit', maxSkew, history, since }) {
  const { repos, notScannable } = discoverRepos(root);
  if (repos.length === 0) throw new CoverageError(`no git repositories found under ${root}. Point --root at the folder that holds them.`);
  const sourceCache = new Map();
  const records = repos.map((repo) => {
    let layout;
    try {
      layout = detectLayout(repo);
    } catch (error) {
      if (!(error instanceof LayoutError)) throw error;
      const message = error.message.replaceAll('\n', ' ');
      return { name: path.basename(repo), path: repo.replaceAll('\\', '/'), covered: false, layout: 'conflict', kitDir: null, version: null, integrity: 'not covered', integrityDetail: message, problems: [`gate layout: ${message}`], warnings: [] };
    }
    const lintKit = layout?.id === 'lint-kit';
    const kitDir = layout?.kitDir ?? DEFAULT_TRUST_KIT_DIR;
    const meta = layout?.versionMeta ?? null;
    let source;
    if (kit && !lintKit && typeof meta?.version === 'string') {
      if (!sourceCache.has(meta.version)) sourceCache.set(meta.version, resolveKitSource(kit, meta.version));
      source = sourceCache.get(meta.version);
    }
    // A lint-kit copy is anchored by the lint-kit repo's own coverage.mjs (its VERSION.json carries a tag, not the hash of this plugin's kit).
    const integrity = lintKit && meta !== null ? { status: 'NOT CHECKED HERE', detail: `anchor the vendored copy with the kit's own coverage: ${layout.commands.coverage}`, version: layout.version } : checkIntegrity({ repo, kitDir, kitSource: source });
    const record = { name: path.basename(repo), path: repo.replaceAll('\\', '/'), layout: layout?.id ?? null, kitDir, version: integrity.version ?? meta?.version ?? null, integrity: integrity.status, integrityDetail: integrity.detail, problems: [], warnings: [] };
    if (integrity.status === 'not covered') {
      record.covered = false;
      return record;
    }
    record.covered = true;
    record.sourceId = meta?.sourceId ?? meta?.commit ?? null;
    const ratchetNames = ['pre-commit', 'pre-push'];
    record.hooks = Object.fromEntries(ratchetNames.map((name) => [name, hookStatus(repo, name, RATCHET_RE)]));
    record.commitMsg = hookStatus(repo, 'commit-msg', COMMIT_MSG_RE);
    record.ciLint = ciLintJob(repo);
    const stats = baselineStats(repo, layout.baselines);
    record.rulesDoc = rulesDocStatus(repo, layout);
    Object.assign(record, { baselines: stats.baselines, enabledRules: stats.enabledRules, frozenTotal: stats.frozenTotal, frozenByRule: stats.frozenByRule });
    record.agentGuardRules = existsSync(path.join(repo, '.trust-pyramid', 'agent-guard.rules.json'));
    const inventoryDir = path.join(repo, '.trust-pyramid', 'inventories');
    const ceilings = existsSync(inventoryDir) ? readdirSync(inventoryDir).filter((f) => f.endsWith('.json') && typeof readJson(path.join(inventoryDir, f))?.ceiling === 'number').length : 0;
    record.ceilings = ceilings;

    if (integrity.status === 'TAMPERED') record.problems.push(`TAMPERED: ${integrity.detail}`);
    if (integrity.status === 'SELF-ATTESTED') record.warnings.push('integrity is self-attested only: pass --kit <source> to anchor it.');
    for (const name of ratchetNames) if (!record.hooks[name].wired) record.problems.push(`hooks NOT wired: ${name} (${record.hooks[name].detail})`);
    if (!record.commitMsg.wired) record.problems.push(`commit-msg NOT wired (${record.commitMsg.detail})`);
    if (!record.ciLint.present) record.problems.push(`CI Lint job MISSING (${record.ciLint.detail})`);
    for (const name of stats.invalid) record.problems.push(`baseline ${name} is not a valid baseline`);
    if (lintKit && integrity.status === 'NOT CHECKED HERE') record.warnings.push(`lint-kit layout: ${integrity.detail}`);
    if (stats.baselines.length === 0 && stats.invalid.length === 0) record.warnings.push(`no ${lintKit ? 'lint' : 'trust'}-baseline*.json at the repo root: nothing is frozen or enabled yet.`);
    if (record.rulesDoc.status === 'needs regeneration') record.warnings.push(`rules doc: ${record.rulesDoc.detail}`);
    if (record.rulesDoc.status === 'error') record.problems.push(`rules doc check failed: ${record.rulesDoc.detail}`);
    return record;
  });

  // Versions are only comparable inside one layout (a trust-kit 0.2.0 and a lint-kit 1.19.1 are different products).
  const sourceVersions = kit ? [readJson(path.join(path.resolve(kit), 'skills/ratchet-gate/scripts/kit/kit.json'))?.version, readJson(path.join(path.resolve(kit), 'kit.json'))?.version].filter(Boolean) : [];
  const newestOf = (layoutId) => [...records.filter((r) => r.covered && r.layout === layoutId).map((r) => r.version).filter(Boolean), ...(layoutId === 'trust-kit' ? sourceVersions : [])]
    .filter((v) => parseSemver(v)).sort((a, b) => compareSemver(parseSemver(b), parseSemver(a)))[0] ?? null;
  const newestByLayout = { 'trust-kit': newestOf('trust-kit'), 'lint-kit': newestOf('lint-kit') };
  const newest = newestByLayout['trust-kit'] ?? newestByLayout['lint-kit'];
  for (const record of records.filter((r) => r.covered)) {
    const newestHere = newestByLayout[record.layout];
    record.skew = skewOf(record.version, newestHere);
    if (maxSkew !== undefined && record.skew > maxSkew) record.warnings.push(`version skew ${record.skew} behind ${newestHere} (allowed ${maxSkew}): roll out the newer kit.`);
    if (history && record.baselines?.length > 0) {
      try {
        record.history = historyForRepo(record.path, { baselines: record.baselines.map((b) => b.file), since });
        const growth = record.history.reduce((sum, h) => sum + h.growth, 0);
        if (growth > 0) record.warnings.push(`history shows ${growth} commit(s) with unexplained like-for-like growth (see baseline-history.mjs).`);
      } catch (error) {
        record.warnings.push(`history unavailable: ${error.message}`);
      }
    }
  }
  const uncovered = records.filter((r) => !r.covered).map((r) => r.name);
  return { root: root.replaceAll('\\', '/'), newestVersion: newest, anchored: Boolean(kit), kitOrigin: kit ? kitOrigin : null, kitPath: kit ? path.resolve(kit).replaceAll('\\', '/') : null, repos: records, uncovered, notScannable, exit: records.some((r) => r.problems.length > 0) ? 1 : 0 };
}

export function formatReport(report) {
  const lines = [`root: ${report.root} | newest kit seen: ${report.newestVersion ?? 'none'} | integrity ${report.anchored ? (report.kitOrigin === 'default' ? `anchored to the bundled default kit (${report.kitPath}), no --kit given` : 'anchored to --kit') : 'self-attested only'}`];
  for (const r of report.repos) {
    if (!r.covered) {
      lines.push(`\n${r.name}: NOT COVERED (${r.integrityDetail})`);
      continue;
    }
    lines.push(`\n${r.name}: ${r.layout} ${r.version ?? 'unknown version'} | integrity ${r.integrity} | skew ${r.skew} | rules doc ${r.rulesDoc.status}`);
    lines.push(`  hooks: pre-commit ${r.hooks['pre-commit'].wired ? 'wired' : 'NOT wired'}, pre-push ${r.hooks['pre-push'].wired ? 'wired' : 'NOT wired'} | commit-msg ${r.commitMsg.wired ? 'wired' : 'NOT wired'} | CI Lint ${r.ciLint.present ? 'present' : 'MISSING'}`);
    const top = Object.entries(r.frozenByRule).slice(0, 3).map(([rule, n]) => `${rule} ${n}`).join(', ');
    lines.push(`  rules: ${r.enabledRules} enabled, ${r.frozenTotal} frozen${top ? ` (top: ${top})` : ''} | agent-guard rules ${r.agentGuardRules ? 'present' : 'absent'} | ceilings ${r.ceilings}`);
    if (r.history) for (const h of r.history) lines.push(`  history ${h.file}: ${h.commits} commits, ${h.growth} unexplained growth`);
    for (const w of r.warnings) lines.push(`  warning: ${w}`);
  }
  if (report.uncovered.length > 0) lines.push(`\nNot covered (no vendored kit): ${report.uncovered.join(', ')}`);
  if (report.notScannable.length > 0) lines.push(`Not scannable (not git repositories): ${report.notScannable.join(', ')}`);
  lines.push('Coverage only reports what it can see: list repos that live elsewhere as known uncovered.');
  return lines.join('\n');
}

function parseArgs(argv) {
  const options = { root: undefined, json: false, kit: undefined, maxSkew: undefined, history: false, since: undefined };
  const value = (i, flag) => {
    if (argv[i + 1] === undefined) throw new CoverageError(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const take = () => (inline !== undefined ? inline : value(i++, flag));
    if (flag === '--help' || flag === '-h') options.help = true;
    else if (flag === '--json') options.json = true;
    else if (flag === '--history') options.history = true;
    else if (flag === '--root') options.root = take();
    else if (flag === '--kit') options.kit = take();
    else if (flag === '--since') options.since = take();
    else if (flag === '--max-skew') {
      const n = Number(take());
      if (!Number.isInteger(n) || n < 0) throw new CoverageError('--max-skew needs a non-negative integer');
      options.maxSkew = n;
    } else throw new CoverageError(`unknown argument "${arg}". Run with --help.`);
  }
  if (options.since && !options.history) throw new CoverageError('--since only applies with --history');
  return options;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(`${HELP}\n`);
      return 0;
    }
    if (!options.root) throw new CoverageError('--root <dir> is required');
    const root = path.resolve(options.root);
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new CoverageError(`root "${options.root}" is not a directory.`);
    const defaultKit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ratchet-gate', 'scripts', 'kit');
    const kit = options.kit ?? (existsSync(path.join(defaultKit, 'ratchet.mjs')) ? defaultKit : undefined);
    const kitOrigin = options.kit ? 'explicit' : 'default';
    const report = buildReport({ root, kit, kitOrigin, maxSkew: options.maxSkew, history: options.history, since: options.since });
    process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatReport(report)}\n`);
    for (const record of report.repos) for (const problem of record.problems) process.stderr.write(`COVERAGE FAIL ${record.name}: ${problem}\n`);
    return report.exit;
  } catch (error) {
    if (error instanceof CoverageError) {
      process.stderr.write(`coverage: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
