#!/usr/bin/env node
// Aggregates hollow-scan, map-tests and break-probe JSON into a per-module protection map.
// Zero dependencies. Node >= 20.
//
//   node protection-map.mjs --scan backend-scan.json [--map map-dues.json ...] [--probe probe-1.json ...]
//        [--depth 2 | --module-regex '^src/([^/]+)/'] [--format md|json] [--out file]
//   node protection-map.mjs sample --coverage coverage-final.json [--root <repo>] [--module <name>...] --n 20 --seed <s>
//        [--depth 2 | --module-regex re] [--arid-file re] [--arid-name re] [--out file]
//
// `sample` draws a seeded random sample of covered functions per module from an istanbul coverage-final.json
// (Jest, and Vitest's json reporter), so the Phase 4 interval rests on a random sample, not a hand-picked one.
//
// Module of a file: the first capture group of --module-regex, else the first --depth path segments.
// Verdicts and thresholds are documented in ../SKILL.md and below (THRESHOLDS).

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { relative, isAbsolute, resolve } from 'node:path';

export const THRESHOLDS = {
  illusoryHollowShare: 0.5, // INERT + ECHO_ONLY + WEAK_ONLY over all tests
  illusoryPseudoLower: 0.3, // lower bound of the Wilson interval of the pseudo-tested rate
  protectedHollowShare: 0.1,
  protectedPseudoUpper: 0.2,
};

const HOLLOW = new Set(['INERT', 'ECHO_ONLY', 'WEAK_ONLY']);
const KILLED = new Set(['KILLED', 'KILLED_RUNTIME']);

export class UsageError extends Error {}

export function parseArgs(argv) {
  const o = { scan: [], map: [], probe: [], depth: 2, moduleRegex: null, format: 'md', out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    if (a === '--scan') o.scan.push(next());
    else if (a === '--map') o.map.push(next());
    else if (a === '--probe') o.probe.push(next());
    else if (a === '--depth') {
      o.depth = Number(next());
      if (!Number.isInteger(o.depth) || o.depth < 1) throw new UsageError('--depth must be a positive integer');
    } else if (a === '--module-regex') o.moduleRegex = new RegExp(next());
    else if (a === '--format') {
      o.format = next();
      if (!['md', 'json'].includes(o.format)) throw new UsageError('--format is md or json');
    } else if (a === '--out') o.out = next();
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new UsageError(`Unknown argument: ${a}`);
  }
  if (!o.help && !o.scan.length && !o.map.length && !o.probe.length) {
    throw new UsageError('Give at least one --scan, --map or --probe file');
  }
  return o;
}

/** 95% Wilson score interval for k successes in n trials. */
export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const z2 = z * z;
  const center = (k + z2 / 2) / (n + z2);
  const half = (z * Math.sqrt((k * (n - k)) / n + z2 / 4)) / (n + z2);
  return { rate: k / n, low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

const toPosix = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');

export function moduleOf(file, { depth = 2, moduleRegex = null } = {}) {
  const f = toPosix(file);
  if (moduleRegex) {
    const m = moduleRegex.exec(f);
    if (m) return m[1] ?? m[0];
  }
  const parts = f.split('/');
  if (parts.length <= depth) return parts.slice(0, -1).join('/') || '.';
  return parts.slice(0, depth).join('/');
}

/** File of a map-tests item: `<kind>:<file>#...` or an explicit `file`. */
export function fileOfItem(item) {
  if (item.file) return item.file;
  const id = String(item.id ?? '');
  const colon = id.indexOf(':');
  const rest = colon >= 0 ? id.slice(colon + 1) : id;
  const hash = rest.indexOf('#');
  return hash >= 0 ? rest.slice(0, hash) : rest;
}

function blank() {
  return {
    tests: 0,
    classes: {},
    hollow: 0,
    hollowTier01: 0,
    forwarded: 0,
    behaviors: { total: 0, byTier: {} },
    probe: { sampled: 0, pseudo: 0, survivors: 0, killed: 0, pseudoList: [], survivorList: [] },
    sources: { scan: false, map: false, probe: false },
  };
}

export function aggregate({ scans = [], maps = [], probes = [] }, opts = {}) {
  const modules = new Map();
  const get = (file) => {
    const key = moduleOf(file, opts);
    if (!modules.has(key)) modules.set(key, blank());
    return modules.get(key);
  };

  for (const scan of scans) {
    for (const t of scan.tests ?? []) {
      const m = get(t.file);
      m.sources.scan = true;
      m.tests += 1;
      m.classes[t.class] = (m.classes[t.class] ?? 0) + 1;
      if (HOLLOW.has(t.class)) {
        m.hollow += 1;
        if (String(t.tier ?? '').includes('T0') || String(t.tier ?? '').includes('T1')) m.hollowTier01 += 1;
      }
      if (t.class === 'INTERACTION_ONLY' && t.sub === 'forwarded') m.forwarded += 1;
    }
  }

  for (const map of maps) {
    for (const item of map.results ?? []) {
      const m = get(fileOfItem(item));
      m.sources.map = true;
      m.behaviors.total += 1;
      const tier = String(item.tier ?? '?');
      const bucket = (m.behaviors.byTier[tier] ??= {});
      bucket[item.status] = (bucket[item.status] ?? 0) + 1;
    }
  }

  // The same mutant can appear in several probe JSONs (a function probed with EMPTY_BODY, then again per line).
  // Count each once: whole-function mutants by file + function (+ line), line mutants by file + line + operator +
  // replacement. When two runs disagree, the survivor wins (the conservative reading).
  const seen = new Map();
  for (const probe of probes) {
    for (const r of probe.mutants ?? []) {
      const decided = KILLED.has(r.verdict) || r.verdict === 'SURVIVED';
      const key = r.operator === 'EMPTY_BODY'
        ? `E|${toPosix(r.file)}|${r.function ?? ''}|${r.function ? '' : r.line}`
        : `L|${toPosix(r.file)}|${r.line}|${r.operator}|${r.replacement ?? r.description ?? ''}`;
      const prev = seen.get(key);
      if (!prev || (prev.verdict !== 'SURVIVED' && r.verdict === 'SURVIVED') || (!KILLED.has(prev.verdict) && prev.verdict !== 'SURVIVED' && decided)) {
        seen.set(key, r);
      }
    }
  }
  for (const r of seen.values()) {
    const m = get(r.file);
    m.sources.probe = true;
    const decided = KILLED.has(r.verdict) || r.verdict === 'SURVIVED';
    if (r.operator === 'EMPTY_BODY' && decided) {
      m.probe.sampled += 1;
      if (r.verdict === 'SURVIVED') {
        m.probe.pseudo += 1;
        m.probe.pseudoList.push(`${r.file}:${r.function ?? r.line}`);
      }
    } else if (r.verdict === 'SURVIVED') {
      m.probe.survivors += 1;
      m.probe.survivorList.push(`${r.file}:${r.line} ${r.operator}`);
    } else if (KILLED.has(r.verdict)) {
      m.probe.killed += 1;
    }
  }

  // A scan covers the whole repo, so a module it found no tests in is measured as having none.
  if (scans.length) for (const m of modules.values()) m.sources.scan = true;
  const rows = [];
  for (const [name, m] of modules) rows.push({ module: name, ...m, ...judge(m) });
  rows.sort((a, b) => rank(a.verdict) - rank(b.verdict) || b.tests - a.tests || a.module.localeCompare(b.module));
  return rows;
}

const ORDER = ['ILLUSORY', 'UNTESTED', 'SUSPECT', 'PARTIAL', 'NOT_MEASURED', 'PROTECTED'];
const rank = (v) => ORDER.indexOf(v);

function gapsOf(m, tiers) {
  let gaps = 0;
  let mapped = 0;
  let candidates = 0;
  for (const t of tiers) {
    const b = m.behaviors.byTier[t] ?? {};
    gaps += (b.UNMAPPED ?? 0) + (b.WEAK_GAP ?? 0);
    mapped += b.MAPPED ?? 0;
    candidates += b.CANDIDATE ?? 0; // a heuristic match nobody confirmed: never counted as covered
  }
  return { gaps, mapped, candidates, covered: mapped };
}

/**
 * Verdict for one module from whatever evidence exists. Every reason names its evidence.
 *
 * ILLUSORY needs measured evidence: a probe sample whose pseudo-tested lower bound is high, or a map showing Tier 0
 * behaviors with no test while the module has tests. A static hollow share alone is SUSPECT (a hypothesis).
 * PROTECTED needs all three: a map with no Tier 0/1 gap or unconfirmed candidate, a probe sample whose pseudo-tested
 * upper bound is low, and (when scanned) a low hollow share. Anything else is PARTIAL, with the missing evidence named.
 */
export function judge(m, th = THRESHOLDS) {
  const reasons = [];
  const pseudo = wilson(m.probe.pseudo, m.probe.sampled);
  const hollowShare = m.tests ? m.hollow / m.tests : null;
  const t0 = gapsOf(m, ['0']);
  const t01 = gapsOf(m, ['0', '1']);

  if (!m.sources.scan && !m.sources.map && !m.sources.probe) return { verdict: 'NOT_MEASURED', reasons: ['no evidence'], pseudo, hollowShare };
  if (m.sources.scan && m.tests === 0 && !m.sources.probe) {
    return { verdict: 'UNTESTED', reasons: ['no tests found by the scan'], pseudo, hollowShare };
  }
  const staticHollow = hollowShare !== null && hollowShare >= th.illusoryHollowShare;
  const hollowReason = () => `${pct(hollowShare)} of tests are INERT/ECHO_ONLY/WEAK_ONLY (static)`;

  let illusory = false;
  if (pseudo && pseudo.low >= th.illusoryPseudoLower) {
    illusory = true;
    reasons.push(`pseudo-tested ${m.probe.pseudo}/${m.probe.sampled} (95% CI ${pct(pseudo.low)}-${pct(pseudo.high)})`);
  }
  if (m.sources.map && m.tests > 0 && t0.gaps > 0 && t0.mapped === 0 && t0.candidates === 0) {
    illusory = true;
    reasons.push(`${m.tests} tests, yet no Tier 0 behavior has a test (${t0.gaps} Tier 0 gaps)`);
  }
  if (illusory) {
    if (staticHollow) reasons.push(hollowReason());
    return { verdict: 'ILLUSORY', reasons, pseudo, hollowShare };
  }

  if (staticHollow) {
    reasons.push(hollowReason());
    reasons.push('hypothesis: confirm with a probe sample or the Tier 0/1 map');
    return { verdict: 'SUSPECT', reasons, pseudo, hollowShare };
  }

  const strong =
    m.sources.map && t01.gaps === 0 && t01.candidates === 0 &&
    m.sources.probe && pseudo && pseudo.high < th.protectedPseudoUpper &&
    (hollowShare === null || hollowShare < th.protectedHollowShare);
  if (strong) {
    reasons.push(`no Tier 0/1 gaps; pseudo-tested ${m.probe.pseudo}/${m.probe.sampled}, upper bound ${pct(pseudo.high)}`);
    return { verdict: 'PROTECTED', reasons, pseudo, hollowShare };
  }

  if (t01.gaps > 0) reasons.push(`${t01.gaps} Tier 0/1 behaviors without a test`);
  if (t01.candidates > 0) reasons.push(`${t01.candidates} Tier 0/1 behaviors with an unconfirmed candidate test`);
  if (hollowShare !== null && hollowShare > 0) reasons.push(`${m.hollow} hollow-oracle tests (${pct(hollowShare)})`);
  if (pseudo && m.probe.pseudo > 0) reasons.push(`pseudo-tested ${m.probe.pseudo}/${m.probe.sampled} (95% CI ${pct(pseudo.low)}-${pct(pseudo.high)})`);
  else if (pseudo && pseudo.high >= th.protectedPseudoUpper) reasons.push(`sample too small: pseudo-tested upper bound ${pct(pseudo.high)} (n=${m.probe.sampled})`);
  if (m.probe.survivors) reasons.push(`${m.probe.survivors} surviving line mutants`);
  if (!m.sources.map) reasons.push('completeness not measured');
  if (!m.sources.probe || !pseudo) reasons.push('sensitivity not sampled');
  return { verdict: 'PARTIAL', reasons, pseudo, hollowShare };
}

const pct = (x) => `${Math.round(x * 100)}%`;

export function toMarkdown(rows) {
  const out = [];
  out.push('| Module | Verdict | Tests | Hollow (T0/1) | Fwd-only | T0 gaps | T1 gaps | Pseudo-tested (95% CI) | Line survivors | Why |');
  out.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const t0 = gapsOf(r, ['0']);
    const t1 = gapsOf(r, ['1']);
    const ps = r.pseudo ? `${r.probe.pseudo}/${r.probe.sampled} (${pct(r.pseudo.low)}-${pct(r.pseudo.high)})` : 'not sampled';
    const gap = (g) => (r.sources.map ? String(g.gaps) : 'n/m');
    out.push(
      `| ${r.module} | ${r.verdict} | ${r.sources.scan ? r.tests : 'n/m'} | ${r.sources.scan ? `${r.hollow} (${r.hollowTier01})` : 'n/m'} | ${r.sources.scan ? r.forwarded : 'n/m'} | ${gap(t0)} | ${gap(t1)} | ${ps} | ${r.sources.probe ? r.probe.survivors : 'n/m'} | ${r.reasons.join('; ')} |`,
    );
  }
  out.push('');
  out.push('n/m = not measured. Hollow = INERT + ECHO_ONLY + WEAK_ONLY (static, confirm by quoting the line). Pseudo-tested = whole-function mutant survived (break-probe). Gaps = UNMAPPED + WEAK_GAP behaviors (map-tests).');
  return out.join('\n');
}

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new UsageError(`Cannot read JSON ${p}: ${e.message}`);
  }
};


// ---------- sample: seeded random draw of covered functions ----------

export const DEFAULT_ARID_FILE = '(\\.module|\\.dto|\\.entity|\\.spec|\\.test|\\.e2e-spec)\\.[cm]?[jt]sx?$';
export const DEFAULT_ARID_NAME = '^constructor$';

/** mulberry32: small, seedable PRNG; the seed is any string. */
export function rng(seed) {
  let h = 1779033703 ^ String(seed).length;
  for (const ch of String(seed)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseSampleArgs(argv) {
  const o = { coverage: null, root: process.cwd(), modules: [], n: 20, seed: null, depth: 2, moduleRegex: null,
    aridFile: new RegExp(DEFAULT_ARID_FILE), aridName: new RegExp(DEFAULT_ARID_NAME), out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    if (a === '--coverage') o.coverage = next();
    else if (a === '--root') o.root = next();
    else if (a === '--module') o.modules.push(next());
    else if (a === '--n') {
      o.n = Number(next());
      if (!Number.isInteger(o.n) || o.n < 1) throw new UsageError('--n must be a positive integer');
    } else if (a === '--seed') o.seed = next();
    else if (a === '--depth') {
      o.depth = Number(next());
      if (!Number.isInteger(o.depth) || o.depth < 1) throw new UsageError('--depth must be a positive integer');
    } else if (a === '--module-regex') o.moduleRegex = new RegExp(next());
    else if (a === '--arid-file') o.aridFile = new RegExp(next());
    else if (a === '--arid-name') o.aridName = new RegExp(next());
    else if (a === '--out') o.out = next();
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new UsageError(`Unknown argument: ${a}`);
  }
  if (!o.help && !o.coverage) throw new UsageError('sample needs --coverage <coverage-final.json>');
  if (!o.help && (o.seed === null || o.seed === '')) throw new UsageError('sample needs --seed (record it in the report)');
  return o;
}

/**
 * Covered and uncovered functions per module, then a seeded draw of n covered functions per module.
 * Returns { seed, n, modules: [{ module, covered, uncovered, arid, sample: [{ file, name, line, endLine, target }] }] }.
 */
export function sampleFunctions(coverage, o) {
  const perModule = new Map();
  for (const [key, entry] of Object.entries(coverage ?? {})) {
    const abs = entry?.path ?? key;
    const file = toPosix(isAbsolute(abs) ? relative(resolve(o.root), abs) : abs);
    if (file.startsWith('../')) continue; // outside the repo
    const module = moduleOf(file, o);
    if (o.modules.length && !o.modules.includes(module)) continue;
    if (!perModule.has(module)) perModule.set(module, { module, covered: [], uncovered: 0, arid: 0 });
    const bucket = perModule.get(module);
    const aridFile = o.aridFile.test(file);
    for (const [id, fn] of Object.entries(entry.fnMap ?? {})) {
      const line = fn.decl?.start?.line ?? fn.loc?.start?.line ?? fn.line;
      const endLine = fn.loc?.end?.line ?? line;
      const name = String(fn.name ?? '');
      if (aridFile || o.aridName.test(name)) {
        bucket.arid += 1;
        continue;
      }
      if ((entry.f?.[id] ?? 0) > 0) bucket.covered.push({ file, name, line, endLine });
      else bucket.uncovered += 1;
    }
  }
  const modules = [];
  for (const b of [...perModule.values()].sort((x, y) => x.module.localeCompare(y.module))) {
    const pool = b.covered.sort((x, y) => x.file.localeCompare(y.file) || x.line - y.line);
    const rand = rng(`${o.seed}:${b.module}`);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const sample = pool.slice(0, o.n).map((f) => ({
      ...f,
      target: /^\(anonymous|^$/.test(f.name) ? `--file ${f.file} --lines ${f.line}-${f.endLine}` : `--file ${f.file} --function ${f.name}`,
    }));
    modules.push({ module: b.module, covered: b.covered.length, uncovered: b.uncovered, arid: b.arid, sample });
  }
  return { tool: 'protection-map', command: 'sample', seed: o.seed, n: o.n, modules };
}

function mainSample(argv) {
  const o = parseSampleArgs(argv);
  if (o.help) {
    process.stdout.write('node protection-map.mjs sample --coverage coverage-final.json --seed <s> [--n 20] [--root dir] [--module name...] [--depth 2|--module-regex re] [--arid-file re] [--arid-name re] [--out file]\n');
    return 0;
  }
  const result = sampleFunctions(readJson(o.coverage), o);
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (o.out) writeFileSync(o.out, text);
  else process.stdout.write(text);
  return 0;
}

export function main(argv = process.argv.slice(2)) {
  if (argv[0] === 'sample') {
    try {
      return mainSample(argv.slice(1));
    } catch (e) {
      if (e instanceof UsageError) {
        process.stderr.write(`protection-map: ${e.message}\n`);
        return 2;
      }
      throw e;
    }
  }
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`protection-map: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if (o.help) {
    process.stdout.write('node protection-map.mjs --scan s.json [--map m.json] [--probe p.json] [--depth 2|--module-regex re] [--format md|json] [--out file]\nnode protection-map.mjs sample --help\n');
    return 0;
  }
  let rows;
  try {
    rows = aggregate({ scans: o.scan.map(readJson), maps: o.map.map(readJson), probes: o.probe.map(readJson) }, o);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`protection-map: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  const text = o.format === 'json' ? `${JSON.stringify({ tool: 'protection-map', thresholds: THRESHOLDS, modules: rows }, null, 2)}\n` : `${toMarkdown(rows)}\n`;
  if (o.out) writeFileSync(o.out, text);
  else process.stdout.write(text);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
