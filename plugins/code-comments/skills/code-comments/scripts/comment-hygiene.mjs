#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TIER_AMBIGUOUS,
  TIER_KEEP,
  TIER_REMOVE,
  classifyFileComments,
} from './classifier.mjs';
import {
  detectLanguage,
  extractCommentsWithLexer,
  isJsTsLang,
} from './lexers.mjs';
import { applyRemovals, verifySemanticEquivalence } from './remover.mjs';
import { extractCommentsWithTs, loadTypeScript } from './ts-extractor.mjs';

export const DEFAULT_EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.angular',
  '.expo',
  '.terraform',
  'vendor',
  'out',
  'tmp',
]);

// --- Zero-dependency Glob Matcher ---

function globToRegExp(glob) {
  const norm = String(glob).replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 3;
        } else {
          re += '.*';
          i += 2;
        }
      } else {
        re += '[^/]*';
        i++;
      }
    } else if (ch === '?') {
      re += '[^/]';
      i++;
    } else if (ch === '{') {
      const close = norm.indexOf('}', i + 1);
      if (close !== -1) {
        const alts = norm
          .slice(i + 1, close)
          .split(',')
          .map((s) => s.replace(/[.+^$|()[\]\\]/g, '\\$&'));
        re += `(?:${alts.join('|')})`;
        i = close + 1;
      } else {
        re += '\\{';
        i++;
      }
    } else if (ch === '[') {
      const close = norm.indexOf(']', i + 1);
      if (close !== -1) {
        re += norm.slice(i, close + 1);
        i = close + 1;
      } else {
        re += '\\[';
        i++;
      }
    } else if (/[.+^$|()\\]/.test(ch)) {
      re += '\\' + ch;
      i++;
    } else {
      re += ch;
      i++;
    }
  }
  re += '$';
  return new RegExp(re);
}

function matchesAnyGlob(relPosix, regexes) {
  for (const r of regexes) {
    if (r.test(relPosix)) return true;
  }
  return false;
}

// --- File Discovery ---

export function discoverFiles(rootDir, { includes = [], excludes = [] } = {}) {
  const absRoot = resolve(rootDir);
  if (!existsSync(absRoot)) {
    throw new CliError(`Root path does not exist: ${absRoot}`, 2);
  }

  const includeRes = includes.map(globToRegExp);
  const excludeRes = excludes.map(globToRegExp);
  const results = [];

  const rootStat = statSync(absRoot);
  if (rootStat.isFile()) {
    const lang = detectLanguage(absRoot);
    if (lang) {
      results.push({ absPath: absRoot, relPath: relative(dirname(absRoot), absRoot).replace(/\\/g, '/'), lang });
    }
    return results;
  }

  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = join(dir, entry.name);
      const relPosix = relative(absRoot, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (DEFAULT_EXCLUDED_DIRS.has(entry.name)) continue;
        if (excludeRes.length > 0 && matchesAnyGlob(relPosix, excludeRes)) continue;
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      const lang = detectLanguage(entry.name);
      if (!lang) continue;

      if (includeRes.length > 0 && !matchesAnyGlob(relPosix, includeRes)) continue;
      if (excludeRes.length > 0 && matchesAnyGlob(relPosix, excludeRes)) continue;

      results.push({ absPath: fullPath, relPath: relPosix, lang });
    }
  }

  walk(absRoot);
  return results;
}

// --- Core Scan Engine ---

export function scanRepository({
  root,
  includes = [],
  excludes = [],
  tsPath = null,
}) {
  const absRoot = resolve(root);
  const ts = loadTypeScript(tsPath || absRoot);
  const files = discoverFiles(absRoot, { includes, excludes });

  const comments = [];
  const countsByTier = {
    [TIER_KEEP]: 0,
    [TIER_REMOVE]: 0,
    [TIER_AMBIGUOUS]: 0,
  };
  const countsByRule = {};
  const countsByLang = {};

  for (const file of files) {
    let source;
    try {
      source = readFileSync(file.absPath, 'utf8');
    } catch {
      continue;
    }
    // Skip binary files defensively
    if (source.includes('\0')) continue;

    const rawComments =
      isJsTsLang(file.lang) && ts
        ? extractCommentsWithTs(ts, file.absPath, source, file.lang)
        : extractCommentsWithLexer(file.absPath, source, file.lang);

    const classified = classifyFileComments({
      relFile: file.relPath,
      source,
      lang: file.lang,
      comments: rawComments,
      ts,
    });

    countsByLang[file.lang] = (countsByLang[file.lang] ?? 0) + classified.length;

    for (const item of classified) {
      comments.push(item);
      countsByTier[item.tier] = (countsByTier[item.tier] ?? 0) + 1;
      countsByRule[item.rule] = (countsByRule[item.rule] ?? 0) + 1;
    }
  }

  return {
    version: 1,
    root: absRoot,
    extractorMode: ts ? 'typescript-ast+lexers' : 'lexers-only',
    filesScanned: files.length,
    totalComments: comments.length,
    summary: {
      byTier: countsByTier,
      byRule: countsByRule,
      byLang: countsByLang,
    },
    comments,
  };
}

// --- Error Handling & JSON Helpers ---

class CliError extends Error {
  constructor(message, exitCode = 2, payload = null) {
    super(message);
    this.exitCode = exitCode;
    this.payload = payload;
  }
}

function readJsonFile(filePath, label) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new CliError(`${label} file not found: ${abs}`, 2);
  }
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    throw new CliError(`Invalid JSON in ${label} (${abs}): ${err.message}`, 2);
  }
}

function loadAndValidateAllowlist(filePath) {
  const raw = readJsonFile(filePath, 'Allowlist');
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.entries) ? raw.entries : null;
  if (!list) {
    throw new CliError('Allowlist must be a JSON array or an object with an "entries" array', 2);
  }

  const requiredFields = ['id', 'reason', 'evidence', 'addedBy'];
  const entries = [];
  const byId = new Map();

  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') {
      throw new CliError(`Allowlist entry #${i} must be an object`, 2);
    }
    const missing = requiredFields.filter(
      (f) => typeof entry[f] !== 'string' || entry[f].trim().length === 0
    );
    if (missing.length > 0) {
      throw new CliError(
        `Allowlist entry #${i} (${entry.id || 'unknown'}) missing required field(s): ${missing.join(', ')}`,
        2
      );
    }
    entries.push(entry);
    byId.set(entry.id, entry);
  }

  return { entries, byId };
}

function loadAndValidateBaseline(filePath) {
  const raw = readJsonFile(filePath, 'Baseline');
  if (Array.isArray(raw)) {
    if (!raw.every((x) => typeof x === 'string')) {
      throw new CliError('Baseline array must contain string IDs only', 2);
    }
    return { ceiling: raw.length, ids: raw };
  }
  if (!raw || typeof raw !== 'object') {
    throw new CliError('Baseline must be a JSON object or array of IDs', 2);
  }
  const ids = Array.isArray(raw.ids)
    ? raw.ids
    : Array.isArray(raw.removeIds)
      ? raw.removeIds
      : null;
  if (ids && !ids.every((x) => typeof x === 'string')) {
    throw new CliError('Baseline ids/removeIds must be an array of strings', 2);
  }
  const hasCeiling = typeof raw.ceiling === 'number' && Number.isInteger(raw.ceiling) && raw.ceiling >= 0;
  if (!hasCeiling && !ids) {
    throw new CliError('Baseline must specify a non-negative integer "ceiling" and/or "ids" array', 2);
  }
  return {
    ceiling: hasCeiling ? raw.ceiling : ids.length,
    ids,
  };
}

function loadAndValidateDecisions(filePath) {
  const raw = readJsonFile(filePath, 'Decisions');
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.decisions) ? raw.decisions : null;
  if (!list) {
    throw new CliError('Decisions must be a JSON array or an object with a "decisions" array', 2);
  }
  const byId = new Map();
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim()) {
      throw new CliError(`Decisions entry #${i} must have a non-empty string "id"`, 2);
    }
    const verdict = String(item.verdict || '').toUpperCase();
    if (verdict !== 'REMOVE' && verdict !== 'KEEP') {
      throw new CliError(`Decisions entry #${i} (${item.id}) has invalid verdict "${item.verdict}" (expected REMOVE or KEEP)`, 2);
    }
    byId.set(item.id, { ...item, verdict });
  }
  return byId;
}

function enforceLiveness(scan, { minCount, canaries }) {
  if (minCount !== null && minCount !== undefined) {
    if (!Number.isInteger(minCount) || minCount < 0) {
      throw new CliError(`Invalid --min-count value: ${minCount}`, 2);
    }
    if (scan.totalComments < minCount) {
      throw new CliError(
        `LIVENESS_MIN_COUNT_FAILED: scanned ${scan.totalComments} comment(s), expected at least ${minCount}`,
        2,
        { code: 'LIVENESS_MIN_COUNT_FAILED', totalComments: scan.totalComments, minCount }
      );
    }
  }

  if (canaries.length > 0) {
    const idSet = new Set(scan.comments.map((c) => c.id));
    const missing = canaries.filter((id) => !idSet.has(id));
    if (missing.length > 0) {
      throw new CliError(
        `LIVENESS_CANARY_MISSING: canary ID(s) not found in scan: ${missing.join(', ')}`,
        2,
        { code: 'LIVENESS_CANARY_MISSING', missingCanaries: missing }
      );
    }
  }
}

// --- Argument Parser ---

function parseArgs(argv) {
  const command = argv[0];
  const flags = {
    includes: [],
    excludes: [],
    canaries: [],
    json: false,
    failOnGap: false,
    dryRun: false,
    write: false,
    gitDiff: false,
    root: null,
    ts: null,
    out: null,
    outDir: null,
    input: null,
    allowlist: null,
    baseline: null,
    decisions: null,
    before: null,
    after: null,
    lang: null,
    minCount: null,
    chunkSize: 25,
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const nextVal = () => {
      if (i + 1 >= argv.length) throw new CliError(`Missing value for ${arg}`, 2);
      return argv[++i];
    };

    switch (arg) {
      case '--root':
        flags.root = nextVal();
        break;
      case '--include':
        flags.includes.push(nextVal());
        break;
      case '--exclude':
        flags.excludes.push(nextVal());
        break;
      case '--ts':
        flags.ts = nextVal();
        break;
      case '--out':
        flags.out = nextVal();
        break;
      case '--out-dir':
        flags.outDir = nextVal();
        break;
      case '--input':
        flags.input = nextVal();
        break;
      case '--allowlist':
        flags.allowlist = nextVal();
        break;
      case '--baseline':
        flags.baseline = nextVal();
        break;
      case '--decisions':
        flags.decisions = nextVal();
        break;
      case '--before':
        flags.before = nextVal();
        break;
      case '--after':
        flags.after = nextVal();
        break;
      case '--lang':
        flags.lang = nextVal();
        break;
      case '--min-count': {
        const raw = nextVal();
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0) throw new CliError(`Invalid --min-count: ${raw}`, 2);
        flags.minCount = n;
        break;
      }
      case '--canary':
        flags.canaries.push(nextVal());
        break;
      case '--chunk-size': {
        const raw = nextVal();
        const n = Number(raw);
        if (!Number.isInteger(n) || n <= 0) throw new CliError(`Invalid --chunk-size: ${raw}`, 2);
        flags.chunkSize = n;
        break;
      }
      case '--json':
        flags.json = true;
        break;
      case '--fail-on-gap':
        flags.failOnGap = true;
        break;
      case '--dry-run':
        flags.dryRun = true;
        break;
      case '--write':
        flags.write = true;
        break;
      case '--git-diff':
        flags.gitDiff = true;
        break;
      default:
        throw new CliError(`Unknown argument: ${arg}`, 2);
    }
  }

  return { command, flags };
}

function printOutput(payload, jsonMode, humanLines) {
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanLines.join('\n')}\n`);
  }
}

// --- Subcommand Handlers ---

function cmdScan(flags) {
  if (!flags.root) throw new CliError('scan requires --root <dir>', 2);
  const scan = scanRepository({
    root: flags.root,
    includes: flags.includes,
    excludes: flags.excludes,
    tsPath: flags.ts,
  });
  enforceLiveness(scan, flags);

  if (flags.out) {
    const outAbs = resolve(flags.out);
    mkdirSync(dirname(outAbs), { recursive: true });
    writeFileSync(outAbs, `${JSON.stringify(scan, null, 2)}\n`, 'utf8');
  }

  printOutput(scan, flags.json, [
    `Scanned ${scan.filesScanned} file(s) [${scan.extractorMode}] — ${scan.totalComments} comment(s)`,
    `  KEEP_DETERMINISTIC:   ${scan.summary.byTier[TIER_KEEP]}`,
    `  REMOVE_DETERMINISTIC: ${scan.summary.byTier[TIER_REMOVE]}`,
    `  AMBIGUOUS_RESIDUAL:   ${scan.summary.byTier[TIER_AMBIGUOUS]}`,
  ]);
  return 0;
}

function cmdCheck(flags) {
  if (!flags.root) throw new CliError('check requires --root <dir>', 2);
  const scan = scanRepository({
    root: flags.root,
    includes: flags.includes,
    excludes: flags.excludes,
    tsPath: flags.ts,
  });
  enforceLiveness(scan, flags);

  const allowlist = flags.allowlist ? loadAndValidateAllowlist(flags.allowlist) : { entries: [], byId: new Map() };
  const baseline = flags.baseline ? loadAndValidateBaseline(flags.baseline) : null;

  const commentById = new Map(scan.comments.map((c) => [c.id, c]));

  // Two-sided allowlist check
  const staleAllowlist = [];
  const redundantAllowlist = [];
  const activeAllowlistIds = new Set();

  for (const entry of allowlist.entries) {
    const match = commentById.get(entry.id);
    if (!match) {
      staleAllowlist.push(entry.id);
    } else if (match.tier === TIER_KEEP) {
      redundantAllowlist.push(entry.id);
    } else {
      activeAllowlistIds.add(entry.id);
    }
  }

  const removeItems = scan.comments.filter((c) => c.tier === TIER_REMOVE);
  const effectiveGaps = removeItems.filter((c) => !activeAllowlistIds.has(c.id));
  const effectiveGapIds = effectiveGaps.map((c) => c.id);
  const effectiveGapSet = new Set(effectiveGapIds);

  // Shrink-only baseline check
  let baselineExceeded = false;
  let newViolations = [];
  let staleBaselineIds = [];
  let canShrinkBaseline = false;

  if (baseline) {
    if (effectiveGapIds.length > baseline.ceiling) {
      baselineExceeded = true;
    }
    if (baseline.ids) {
      const baselineSet = new Set(baseline.ids);
      newViolations = effectiveGapIds.filter((id) => !baselineSet.has(id));
      staleBaselineIds = baseline.ids.filter((id) => !effectiveGapSet.has(id));
      if (staleBaselineIds.length > 0) canShrinkBaseline = true;
    }
    if (effectiveGapIds.length < baseline.ceiling) {
      canShrinkBaseline = true;
    }
  }

  const reasons = [];
  if (staleAllowlist.length > 0) reasons.push(`staleAllowlist(${staleAllowlist.length})`);
  if (redundantAllowlist.length > 0) reasons.push(`redundantAllowlist(${redundantAllowlist.length})`);
  if (baseline) {
    if (baselineExceeded) {
      reasons.push(`baselineExceeded(${effectiveGapIds.length} > ${baseline.ceiling})`);
    }
    if (newViolations.length > 0) {
      reasons.push(`newViolations(${newViolations.length})`);
    }
    if (flags.failOnGap && effectiveGapIds.length > 0) {
      reasons.push(`failOnGap(${effectiveGapIds.length})`);
    }
  } else if (effectiveGapIds.length > 0) {
    reasons.push(`policyGap(${effectiveGapIds.length})`);
  }

  const ok = reasons.length === 0;
  const report = {
    ok,
    root: scan.root,
    extractorMode: scan.extractorMode,
    filesScanned: scan.filesScanned,
    totalComments: scan.totalComments,
    summary: scan.summary,
    effectiveGapCount: effectiveGapIds.length,
    effectiveGapIds,
    staleAllowlist,
    redundantAllowlist,
    baseline: baseline
      ? {
          ceiling: baseline.ceiling,
          current: effectiveGapIds.length,
          baselineExceeded,
          newViolations,
          staleBaselineIds,
          canShrink: canShrinkBaseline,
        }
      : null,
    reasons,
  };

  printOutput(report, flags.json, [
    `Check ${ok ? 'PASSED' : 'FAILED'}: ${effectiveGapIds.length} deterministic removal gap(s), ${scan.summary.byTier[TIER_AMBIGUOUS]} residual`,
    ...(staleAllowlist.length ? [`  Stale allowlist entries: ${staleAllowlist.length}`] : []),
    ...(redundantAllowlist.length ? [`  Redundant allowlist entries: ${redundantAllowlist.length}`] : []),
    ...(baselineExceeded ? [`  Baseline exceeded: ${effectiveGapIds.length} > ${baseline.ceiling}`] : []),
    ...(newViolations.length ? [`  New unbaselined violations: ${newViolations.length}`] : []),
    ...(canShrinkBaseline ? [`  Baseline can shrink to ${effectiveGapIds.length}`] : []),
  ]);

  return ok ? 0 : 1;
}

function cmdFix(flags) {
  if (!flags.root) throw new CliError('fix requires --root <dir>', 2);
  if (flags.dryRun && flags.write) {
    throw new CliError('Cannot pass both --dry-run and --write', 2);
  }
  const writeMode = Boolean(flags.write);
  const absRoot = resolve(flags.root);
  const ts = loadTypeScript(flags.ts || absRoot);

  const allowlist = flags.allowlist ? loadAndValidateAllowlist(flags.allowlist) : { entries: [], byId: new Map() };
  const decisions = flags.decisions ? loadAndValidateDecisions(flags.decisions) : new Map();

  const scan = scanRepository({
    root: absRoot,
    includes: flags.includes,
    excludes: flags.excludes,
    tsPath: flags.ts,
  });

  const removalsByFile = new Map();
  const skippedKeepOverrides = [];

  for (const c of scan.comments) {
    const decision = decisions.get(c.id);
    const isAllowlisted = allowlist.byId.has(c.id);

    if (c.tier === TIER_KEEP) {
      if (decision?.verdict === 'REMOVE') {
        skippedKeepOverrides.push(c.id);
      }
      continue;
    }

    if (isAllowlisted) continue;

    let shouldRemove = false;
    if (c.tier === TIER_REMOVE) {
      shouldRemove = decision?.verdict !== 'KEEP';
    } else if (c.tier === TIER_AMBIGUOUS) {
      shouldRemove = decision?.verdict === 'REMOVE';
    }

    if (shouldRemove) {
      if (!removalsByFile.has(c.file)) {
        removalsByFile.set(c.file, { lang: c.lang, items: [] });
      }
      removalsByFile.get(c.file).items.push(c);
    }
  }

  const touchedFiles = [];
  const failedFiles = [];
  let totalRemoved = 0;

  for (const [relFile, group] of removalsByFile.entries()) {
    const absPath = statSync(absRoot).isFile() ? absRoot : join(absRoot, relFile);
    const source = readFileSync(absPath, 'utf8');
    const result = applyRemovals(source, group.items, group.lang, {
      filePath: absPath,
      ts,
    });

    if (!result.ok) {
      failedFiles.push({
        file: relFile,
        error: result.error,
        proof: result.proof,
      });
      continue;
    }

    if (result.changed) {
      if (writeMode) {
        writeFileSync(absPath, result.output, 'utf8');
      }
      totalRemoved += result.removedCount;
      touchedFiles.push({
        file: relFile,
        removedCount: result.removedCount,
        written: writeMode,
        proofMethod: result.proof.method,
        removedIds: group.items.map((c) => c.id),
      });
    }
  }

  const ok = failedFiles.length === 0;
  const report = {
    ok,
    mode: writeMode ? 'write' : 'dry-run',
    root: absRoot,
    extractorMode: scan.extractorMode,
    totalRemoved,
    filesTouched: touchedFiles.length,
    touchedFiles,
    failedFiles,
    skippedKeepOverrides,
  };

  printOutput(report, flags.json, [
    `Fix (${report.mode}) ${ok ? 'OK' : 'FAILED'}: ${totalRemoved} comment(s) across ${touchedFiles.length} file(s)`,
    ...(failedFiles.length ? [`  Equivalence proof failures: ${failedFiles.length}`] : []),
    ...(skippedKeepOverrides.length ? [`  Refused Tier-1 KEEP overrides: ${skippedKeepOverrides.length}`] : []),
  ]);

  return ok ? 0 : 1;
}

function cmdVerifyDiff(flags) {
  if (flags.gitDiff) {
    if (!flags.root) throw new CliError('verify-diff --git-diff requires --root <dir>', 2);
    const absRoot = resolve(flags.root);
    const ts = loadTypeScript(flags.ts || absRoot);

    let diffOut;
    try {
      diffOut = execFileSync('git', ['-C', absRoot, 'diff', '--name-only', 'HEAD'], {
        encoding: 'utf8',
      });
    } catch (err) {
      throw new CliError(`Failed to run git diff in ${absRoot}: ${err.message}`, 2);
    }

    const relFiles = diffOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const results = [];
    let failedCount = 0;

    for (const relFile of relFiles) {
      const lang = detectLanguage(relFile);
      if (!lang) continue;
      const absPath = join(absRoot, relFile);
      if (!existsSync(absPath)) continue; // deleted file

      let before;
      try {
        before = execFileSync('git', ['-C', absRoot, 'show', `HEAD:${relFile}`], {
          encoding: 'utf8',
        });
      } catch {
        // Untracked or newly added in index
        continue;
      }
      const after = readFileSync(absPath, 'utf8');
      const proof = verifySemanticEquivalence(before, after, {
        filePath: absPath,
        lang,
        ts,
      });
      if (!proof.ok) failedCount++;
      results.push({ file: relFile, lang, ...proof });
    }

    const ok = failedCount === 0;
    const report = { ok, mode: 'git-diff', root: absRoot, filesVerified: results.length, failedCount, results };
    printOutput(report, flags.json, [
      `verify-diff (--git-diff) ${ok ? 'PASSED' : 'FAILED'}: ${results.length} file(s), ${failedCount} failure(s)`,
    ]);
    return ok ? 0 : 1;
  }

  if (!flags.before || !flags.after) {
    throw new CliError('verify-diff requires --before <path> --after <path> (or --root <dir> --git-diff)', 2);
  }
  const beforePath = resolve(flags.before);
  const afterPath = resolve(flags.after);
  if (!existsSync(beforePath)) throw new CliError(`--before file not found: ${beforePath}`, 2);
  if (!existsSync(afterPath)) throw new CliError(`--after file not found: ${afterPath}`, 2);

  const lang = flags.lang || detectLanguage(afterPath) || detectLanguage(beforePath);
  if (!lang) throw new CliError('Could not detect language; pass --lang <lang>', 2);

  const ts = loadTypeScript(flags.ts || dirname(afterPath));
  const before = readFileSync(beforePath, 'utf8');
  const after = readFileSync(afterPath, 'utf8');
  const proof = verifySemanticEquivalence(before, after, {
    filePath: afterPath,
    lang,
    ts,
  });

  const report = {
    ok: proof.ok,
    mode: 'files',
    lang,
    before: beforePath,
    after: afterPath,
    ...proof,
  };
  printOutput(report, flags.json, [
    `verify-diff ${proof.ok ? 'PASSED' : 'FAILED'} [${proof.method}] (${lang})`,
  ]);
  return proof.ok ? 0 : 1;
}

function cmdShard(flags) {
  if (!flags.input || !flags.outDir) {
    throw new CliError('shard requires --input <scan.json> --out-dir <dir>', 2);
  }
  const scan = readJsonFile(flags.input, 'Scan input');
  if (!Array.isArray(scan.comments)) {
    throw new CliError('Scan input must contain a "comments" array', 2);
  }

  const residuals = scan.comments.filter((c) => c.tier === TIER_AMBIGUOUS);
  const byFile = new Map();
  for (const item of residuals) {
    if (!byFile.has(item.file)) byFile.set(item.file, []);
    byFile.get(item.file).push({
      id: item.id,
      file: item.file,
      lang: item.lang,
      line: item.line,
      endLine: item.endLine,
      kind: item.kind,
      raw: item.raw,
      text: item.text,
      cCoeff: item.cCoeff,
      novelTokens: item.novelTokens,
      attached: item.attached,
      contextSnippet: item.contextSnippet,
    });
  }

  // Sort files deterministically; within each file sort by highest cCoeff (most likely redundant first) then line
  const fileGroups = [...byFile.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([file, items]) => {
      items.sort((a, b) => b.cCoeff - a.cCoeff || a.line - b.line);
      return { file, items };
    });

  const chunkSize = flags.chunkSize;
  const packets = [];
  let currentPacket = { files: [], items: [] };

  function flushPacket() {
    if (currentPacket.items.length > 0) {
      packets.push(currentPacket);
      currentPacket = { files: [], items: [] };
    }
  }

  for (const group of fileGroups) {
    if (group.items.length > chunkSize) {
      flushPacket();
      for (let i = 0; i < group.items.length; i += chunkSize) {
        const slice = group.items.slice(i, i + chunkSize);
        packets.push({ files: [group.file], items: slice });
      }
      continue;
    }
    if (currentPacket.items.length + group.items.length > chunkSize) {
      flushPacket();
    }
    currentPacket.files.push(group.file);
    currentPacket.items.push(...group.items);
  }
  flushPacket();

  const outDirAbs = resolve(flags.outDir);
  mkdirSync(outDirAbs, { recursive: true });

  const shardFiles = [];
  for (let i = 0; i < packets.length; i++) {
    const fileName = `shard-${String(i + 1).padStart(3, '0')}.json`;
    const filePath = join(outDirAbs, fileName);
    const packetPayload = {
      shardIndex: i + 1,
      totalShards: packets.length,
      itemCount: packets[i].items.length,
      files: packets[i].files,
      items: packets[i].items,
    };
    writeFileSync(filePath, `${JSON.stringify(packetPayload, null, 2)}\n`, 'utf8');
    shardFiles.push({ file: fileName, path: filePath, itemCount: packetPayload.itemCount, files: packetPayload.files });
  }

  const manifest = {
    version: 1,
    sourceScan: resolve(flags.input),
    chunkSize,
    totalResiduals: residuals.length,
    shardCount: shardFiles.length,
    shards: shardFiles,
  };
  writeFileSync(join(outDirAbs, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  printOutput(manifest, flags.json, [
    `Sharded ${residuals.length} AMBIGUOUS_RESIDUAL item(s) into ${shardFiles.length} packet(s) at ${outDirAbs}`,
  ]);
  return 0;
}

export function main(argv) {
  if (!argv || argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(
      [
        'Usage: comment-hygiene.mjs <command> [options]',
        '',
        'Commands:',
        '  scan         --root <dir> [--include <glob>] [--exclude <glob>] [--ts <path>] [--out <file>] [--min-count <n>] [--canary <id>] [--json]',
        '  check        --root <dir> [--allowlist <file>] [--baseline <file>] [--ts <path>] [--min-count <n>] [--canary <id>] [--fail-on-gap] [--json]',
        '  fix          --root <dir> [--decisions <file>] [--allowlist <file>] [--ts <path>] [--dry-run | --write] [--json]',
        '  verify-diff  --before <path> --after <path> [--ts <path>] [--json] | --root <dir> --git-diff [--ts <path>] [--json]',
        '  shard        --input <scan.json> --out-dir <dir> [--chunk-size <n>] [--json]',
        '',
      ].join('\n')
    );
    return 0;
  }

  const { command, flags } = parseArgs(argv);
  switch (command) {
    case 'scan':
      return cmdScan(flags);
    case 'check':
      return cmdCheck(flags);
    case 'fix':
      return cmdFix(flags);
    case 'verify-diff':
      return cmdVerifyDiff(flags);
    case 'shard':
      return cmdShard(flags);
    default:
      throw new CliError(`Unknown command: ${command}`, 2);
  }
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(self);
  } catch {
    return resolve(entry) === self;
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    const exitCode = err instanceof CliError ? err.exitCode : 2;
    if (process.argv.includes('--json')) {
      process.stdout.write(
        `${JSON.stringify({ ok: false, error: err.message, ...(err.payload || {}) }, null, 2)}\n`
      );
    } else {
      process.stderr.write(`Error: ${err.message}\n`);
    }
    process.exitCode = exitCode;
  }
}
