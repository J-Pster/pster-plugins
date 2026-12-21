#!/usr/bin/env node
/**
 * Optional Playwright/CDP Core Web Vitals, LoAF, Waterfall & Heap-Leak Profiler (Node 22+ ESM).
 *
 * Subcommands:
 *   login    Open headed browser to save authenticated storageState JSON
 *   capture  Run N+1 throttled production-build runs and emit structured CWV/LoAF/network/heap JSON
 *   compare  Diff --before and --after capture JSONs and enforce regression thresholds
 *
 * Zero required npm dependencies: `playwright-core` / `playwright` is dynamically imported
 * ONLY when running `login` or `capture`. All pure statistical, network, heap-leak, budget,
 * and diff functions are exported for offline `node:test` testing without a browser.
 *
 * Exit codes:
 *   0 - Clean pass (within budgets / thresholds)
 *   1 - Budget breach, heap leak, or regression failure
 *   2 - Usage error, invalid JSON/config, or missing optional Playwright prerequisite
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;

export const NETWORK_PROFILES = {
  'slow-4g': {
    offline: false,
    downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
    uploadThroughput: Math.floor((750 * 1024) / 8),
    latency: 150,
  },
  'fast-4g': {
    offline: false,
    downloadThroughput: Math.floor((10 * 1024 * 1024) / 8),
    uploadThroughput: Math.floor((1.5 * 1024 * 1024) / 8),
    latency: 40,
  },
  none: null,
};

const VALID_SUBCOMMANDS = new Set(['login', 'capture', 'compare']);
const VALID_NETWORKS = new Set(Object.keys(NETWORK_PROFILES));
const API_RESOURCE_TYPES = new Set(['fetch', 'xhr']);

const COMPARE_METRICS = [
  'ttfbMs',
  'fcpMs',
  'lcpMs',
  'inpMs',
  'cls',
  'tbtMs',
  'loafCount',
  'maxLoafForcedLayoutMs',
  'scriptDurationMs',
  'layoutDurationMs',
  'recalcStyleDurationMs',
  'domNodes',
  'jsEventListeners',
  'jsHeapUsedBytes',
  'jsTransferBytes',
  'firstWindowMaxJsChunkBytes',
  'apiRequestCount',
];

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function parseArgs(argv) {
  const opts = {
    subcommand: null,
    url: null,
    out: null,
    storageState: null,
    runs: 5,
    network: 'slow-4g',
    cpuThrottle: 4,
    viewport: '1440x900',
    viewportWidth: 1440,
    viewportHeight: 900,
    warmPass: false,
    interactions: null,
    leakCycles: 0,
    leakAltUrl: null,
    checkHiddenPoll: 0,
    budget: null,
    before: null,
    after: null,
    strict: false,
    json: false,
    help: false,
  };

  const valueFlags = new Set([
    '--url',
    '--out',
    '--storage-state',
    '--runs',
    '--network',
    '--cpu-throttle',
    '--viewport',
    '--interactions',
    '--leak-cycles',
    '--leak-alt-url',
    '--check-hidden-poll',
    '--budget',
    '--before',
    '--after',
  ]);

  const boolFlags = new Set([
    '--warm-pass',
    '--strict',
    '--json',
    '--help',
    '-h',
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];

    if (!raw.startsWith('-') && opts.subcommand === null) {
      if (!VALID_SUBCOMMANDS.has(raw)) {
        throw new UsageError(`Unknown subcommand: ${raw} (expected login | capture | compare)`);
      }
      opts.subcommand = raw;
      continue;
    }

    let flag = raw;
    let inlineVal = null;
    if (raw.startsWith('--') && raw.includes('=')) {
      const eq = raw.indexOf('=');
      flag = raw.slice(0, eq);
      inlineVal = raw.slice(eq + 1);
    }

    if (boolFlags.has(flag)) {
      if (inlineVal !== null) {
        throw new UsageError(`Flag ${flag} does not accept a value`);
      }
      if (flag === '--warm-pass') opts.warmPass = true;
      else if (flag === '--strict') opts.strict = true;
      else if (flag === '--json') opts.json = true;
      else if (flag === '--help' || flag === '-h') opts.help = true;
      continue;
    }

    if (!valueFlags.has(flag)) {
      throw new UsageError(`Unknown argument: ${raw}`);
    }

    let val = inlineVal;
    if (val === null) {
      if (i + 1 >= argv.length) {
        throw new UsageError(`Missing value for ${flag}`);
      }
      val = argv[++i];
    }

    if (flag === '--url') opts.url = val;
    else if (flag === '--out') opts.out = val;
    else if (flag === '--storage-state') opts.storageState = val;
    else if (flag === '--runs') {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 1) {
        throw new UsageError(`Invalid --runs value: ${val} (must be integer >= 1)`);
      }
      opts.runs = n;
    } else if (flag === '--network') {
      const lower = String(val).toLowerCase();
      if (!VALID_NETWORKS.has(lower)) {
        throw new UsageError(`Invalid --network profile: ${val} (expected slow-4g | fast-4g | none)`);
      }
      opts.network = lower;
    } else if (flag === '--cpu-throttle') {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 1) {
        throw new UsageError(`Invalid --cpu-throttle value: ${val} (must be >= 1)`);
      }
      opts.cpuThrottle = n;
    } else if (flag === '--viewport') {
      const m = /^(\d+)x(\d+)$/i.exec(val);
      if (!m) {
        throw new UsageError(`Invalid --viewport value: ${val} (expected WxH, e.g. 1440x900)`);
      }
      opts.viewport = `${m[1]}x${m[2]}`;
      opts.viewportWidth = Number(m[1]);
      opts.viewportHeight = Number(m[2]);
    } else if (flag === '--interactions') opts.interactions = val;
    else if (flag === '--leak-cycles') {
      const n = Number(val);
      if (!Number.isInteger(n) || n < 0) {
        throw new UsageError(`Invalid --leak-cycles value: ${val} (must be integer >= 0)`);
      }
      opts.leakCycles = n;
    } else if (flag === '--leak-alt-url') opts.leakAltUrl = val;
    else if (flag === '--check-hidden-poll') {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) {
        throw new UsageError(`Invalid --check-hidden-poll value: ${val} (must be > 0 ms)`);
      }
      opts.checkHiddenPoll = Math.floor(n);
    } else if (flag === '--budget') opts.budget = val;
    else if (flag === '--before') opts.before = val;
    else if (flag === '--after') opts.after = val;
  }

  return opts;
}

export function getHelpText() {
  return `Usage: node vitals-probe.mjs <subcommand> [options]

Optional Playwright/CDP Core Web Vitals, LoAF, network waterfall, and heap-leak profiler.

Subcommands:
  login      Open headed browser to save auth storageState JSON (reused by capture)
  capture    Run N+1 throttled production-build runs and emit structured CWV/LoAF/network/heap JSON
  compare    Diff --before and --after capture JSONs and enforce regression thresholds

Options (capture / login):
  --url <url>               Target route URL (production build recommended)
  --out <file>              Write JSON report to file
  --storage-state <file>    Playwright storageState JSON for authenticated routes
  --runs <n>                Measured runs after 1 discarded warmup (default: 5, min: 1)
  --network <profile>       slow-4g | fast-4g | none (default: slow-4g)
  --cpu-throttle <rate>     CDP CPU slowdown multiplier (default: 4)
  --viewport <WxH>          Viewport size (default: 1440x900)
  --warm-pass               Also run warm-cache pass after cold-cache pass
  --interactions <file>     JSON array of scripted actions for INP ([{ label, click|fill|press }])
  --leak-cycles <n>         Navigate --url <-> --leak-alt-url N times + CDP GC (default: 0)
  --leak-alt-url <url>      Alternate route for leak-cycle toggle
  --check-hidden-poll <ms>  Simulate hidden tab via page.clock + visibilitychange for <ms>
  --budget <file>           Budget JSON for exit-code gating
  --strict                  Fail on warning thresholds too
  --json                    Emit JSON to stdout
  --help                    Show this help message

Options (compare):
  --before <file>           Baseline capture JSON
  --after <file>            Candidate capture JSON
  --budget <file>           Optional max regression delta thresholds
  --strict                  Fail on warning regressions too
  --json                    Emit JSON diff

Exit codes:
  0  Clean pass (within budgets / thresholds)
  1  Budget breach, heap leak, or regression failure
  2  Usage error, invalid JSON, or missing Playwright dependency
`;
}

/**
 * Compute linear-interpolated percentile (p in [0, 100]) over finite numeric values.
 */
export function percentile(values, p) {
  if (!Array.isArray(values)) return null;
  const sorted = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const clamped = Math.max(0, Math.min(100, p));
  const rank = (clamped / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sorted[low];
  const weight = rank - low;
  return sorted[low] + (sorted[high] - sorted[low]) * weight;
}

function summarizeValues(values) {
  const finite = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (finite.length === 0) return null;
  return {
    median: percentile(finite, 50),
    p90: percentile(finite, 90),
    min: percentile(finite, 0),
    max: percentile(finite, 100),
  };
}

/**
 * Aggregate multi-run measurements into median, p90, min, max (discarding run 0 warmup by default).
 */
export function aggregateRuns(runs, options = {}) {
  const discardWarmup = options.discardWarmup !== false;
  if (!Array.isArray(runs) || runs.length === 0) {
    return {
      totalRuns: 0,
      measuredRuns: 0,
      warmupDiscarded: false,
      medians: {},
      p90: {},
      min: {},
      max: {},
      stats: {},
    };
  }

  const warmupDiscarded = discardWarmup && runs.length > 1;
  const measured = warmupDiscarded ? runs.slice(1) : runs.slice();

  const topNumericKeys = new Set();
  const nestedGroups = new Map();

  for (const run of measured) {
    if (!run || typeof run !== 'object') continue;
    for (const [k, v] of Object.entries(run)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        topNumericKeys.add(k);
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        if (!nestedGroups.has(k)) nestedGroups.set(k, new Set());
        const subKeys = nestedGroups.get(k);
        for (const [sk, sv] of Object.entries(v)) {
          if (typeof sv === 'number' && Number.isFinite(sv)) subKeys.add(sk);
        }
      }
    }
  }

  const medians = {};
  const p90 = {};
  const min = {};
  const max = {};
  const stats = {};

  for (const key of topNumericKeys) {
    const vals = measured.map((r) => r?.[key]);
    const s = summarizeValues(vals);
    if (!s) continue;
    medians[key] = s.median;
    p90[key] = s.p90;
    min[key] = s.min;
    max[key] = s.max;
    stats[key] = s;
  }

  for (const [group, subKeys] of nestedGroups.entries()) {
    if (subKeys.size === 0) continue;
    medians[group] = {};
    p90[group] = {};
    min[group] = {};
    max[group] = {};
    stats[group] = {};
    for (const sk of subKeys) {
      const vals = measured.map((r) => r?.[group]?.[sk]);
      const s = summarizeValues(vals);
      if (!s) continue;
      medians[group][sk] = s.median;
      p90[group][sk] = s.p90;
      min[group][sk] = s.min;
      max[group][sk] = s.max;
      stats[group][sk] = s;
    }
  }

  // Carry over selector from the median-LCP run (or first non-null)
  const selectors = measured
    .map((r) => ({ lcp: r?.lcpMs, selector: r?.lcpSelector }))
    .filter((x) => typeof x.selector === 'string' && x.selector.length > 0);
  if (selectors.length > 0) {
    if (typeof medians.lcpMs === 'number') {
      selectors.sort(
        (a, b) => Math.abs((a.lcp ?? 0) - medians.lcpMs) - Math.abs((b.lcp ?? 0) - medians.lcpMs),
      );
    }
    medians.lcpSelector = selectors[0].selector;
  }

  return {
    totalRuns: runs.length,
    measuredRuns: measured.length,
    warmupDiscarded,
    medians,
    p90,
    min,
    max,
    stats,
  };
}

/**
 * Normalize dynamic path segments (UUIDs, integer IDs, 24+ char hex IDs) to `:id`.
 */
export function normalizeRoutePattern(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  let pathname = urlStr;
  try {
    const u = new URL(urlStr, 'http://local.invalid');
    pathname = u.pathname;
  } catch {
    pathname = urlStr.split(/[?#]/)[0];
  }

  const segments = pathname.split('/').map((seg) => {
    if (!seg) return seg;
    // RFC 4122 UUID
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) {
      return ':id';
    }
    // Pure integer ID
    if (/^\d+$/.test(seg)) {
      return ':id';
    }
    // Hex object IDs / opaque hex tokens (>= 16 hex chars containing at least one digit)
    if (/^[0-9a-f]{16,}$/i.test(seg) && /\d/.test(seg)) {
      return ':id';
    }
    return seg;
  });

  return segments.join('/') || '/';
}

function isApiCandidate(req, includeAssets = false) {
  if (includeAssets) return true;
  if (!req.resourceType) return true;
  return API_RESOURCE_TYPES.has(String(req.resourceType).toLowerCase());
}

/**
 * Detect duplicate identical GET requests fired > 1 time within `windowMs` (default 1000ms).
 */
export function detectDuplicateGets(requests, options = {}) {
  if (!Array.isArray(requests)) return [];
  const windowMs = options.windowMs ?? 1000;
  const includeAssets = Boolean(options.includeAssets);
  const allowRegexes = (options.allowPatterns ?? []).map((p) =>
    p instanceof RegExp ? p : new RegExp(p),
  );

  const byUrl = new Map();
  for (const req of requests) {
    if (!req || !req.url) continue;
    const method = String(req.method ?? 'GET').toUpperCase();
    if (method !== 'GET') continue;
    if (!isApiCandidate(req, includeAssets)) continue;
    if (allowRegexes.some((re) => re.test(req.url))) continue;

    if (!byUrl.has(req.url)) byUrl.set(req.url, []);
    byUrl.get(req.url).push(typeof req.startMs === 'number' ? req.startMs : null);
  }

  const duplicates = [];
  for (const [url, times] of byUrl.entries()) {
    if (times.length <= 1) continue;
    const hasTimestamps = times.every((t) => t !== null);
    if (!hasTimestamps || !Number.isFinite(windowMs)) {
      duplicates.push({
        url,
        count: times.length,
        withinWindowMs: windowMs,
        timestamps: hasTimestamps ? times.sort((a, b) => a - b) : [],
      });
      continue;
    }

    const sorted = [...times].sort((a, b) => a - b);
    let maxCluster = 1;
    let left = 0;
    for (let right = 0; right < sorted.length; right += 1) {
      while (sorted[right] - sorted[left] > windowMs) left += 1;
      const size = right - left + 1;
      if (size > maxCluster) maxCluster = size;
    }

    if (maxCluster > 1) {
      duplicates.push({
        url,
        count: maxCluster,
        totalCount: sorted.length,
        withinWindowMs: windowMs,
        timestamps: sorted,
      });
    }
  }

  duplicates.sort((a, b) => b.count - a.count || a.url.localeCompare(b.url));
  return duplicates;
}

/**
 * Detect N+1 request fan-out patterns by normalizing UUID/integer path segments.
 */
export function detectNPlusOne(requests, options = {}) {
  if (!Array.isArray(requests)) return [];
  const maxPatternCount = options.maxPatternCount ?? options.threshold ?? 5;
  const includeAssets = Boolean(options.includeAssets);

  const groups = new Map();
  for (const req of requests) {
    if (!req || !req.url) continue;
    if (!isApiCandidate(req, includeAssets)) continue;
    const method = String(req.method ?? 'GET').toUpperCase();
    const pattern = normalizeRoutePattern(req.url);
    const key = `${method} ${pattern}`;
    let entry = groups.get(key);
    if (!entry) {
      entry = { method, pattern, count: 0, urls: new Set() };
      groups.set(key, entry);
    }
    entry.count += 1;
    entry.urls.add(req.url);
  }

  const flagged = [];
  for (const entry of groups.values()) {
    if (entry.count > maxPatternCount) {
      flagged.push({
        method: entry.method,
        pattern: entry.pattern,
        count: entry.count,
        distinctUrlCount: entry.urls.size,
        sampleUrls: [...entry.urls].slice(0, 5),
      });
    }
  }

  flagged.sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern));
  return flagged;
}

/**
 * Detect 403/404/5xx API read responses during page load.
 */
export function detectFailedReads(requests, options = {}) {
  if (!Array.isArray(requests)) return [];
  const includeMutations = Boolean(options.includeMutations);
  const includeAssets = Boolean(options.includeAssets);
  const allowRegexes = (options.allowPatterns ?? []).map((p) =>
    p instanceof RegExp ? p : new RegExp(p),
  );

  const failed = [];
  for (const req of requests) {
    if (!req || !req.url) continue;
    const status = Number(req.status);
    if (!Number.isFinite(status)) continue;
    if (!(status === 403 || status === 404 || status >= 500)) continue;
    const method = String(req.method ?? 'GET').toUpperCase();
    if (!includeMutations && method !== 'GET' && method !== 'HEAD') continue;
    if (!isApiCandidate(req, includeAssets)) continue;
    if (allowRegexes.some((re) => re.test(req.url))) continue;

    failed.push({
      url: req.url,
      method,
      status,
      resourceType: req.resourceType ?? null,
    });
  }

  return failed;
}

function isStrictlyMonotonicIncreasing(values) {
  if (values.length < 2) return false;
  for (let i = 1; i < values.length; i += 1) {
    if (!(values[i] > values[i - 1])) return false;
  }
  return true;
}

/**
 * Evaluate post-GC heap/node/listener samples across navigation cycles (cycle 2..N).
 */
export function evaluateHeapLeak(samples, options = {}) {
  const maxHeapGrowthPct = options.maxHeapGrowthPct ?? 15;
  const warmupCycles = options.warmupCycles ?? 1;
  const failOnMonotonicNodes = options.failOnMonotonicNodes !== false;
  const failOnMonotonicListeners = options.failOnMonotonicListeners !== false;
  const fullDocumentReloads = Number.isFinite(options.fullDocumentReloads)
    ? Math.max(0, Math.floor(options.fullDocumentReloads))
    : 0;
  const warnings = fullDocumentReloads > 0
    ? [
        `Detected ${fullDocumentReloads} full document reload(s) during SPA leak cycles; detached DOM/listener leaks may be masked because each reload resets the JS heap and DOM tree.`,
      ]
    : [];

  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      cycles: 0,
      evaluatedCycles: 0,
      heapGrowthPct: 0,
      monotonicHeap: false,
      monotonicNodes: false,
      monotonicListeners: false,
      fullDocumentReloads,
      warnings,
      leaked: false,
      reasons: [],
    };
  }

  const normalized = samples.map((s, idx) => ({
    cycle: s.cycle ?? idx + 1,
    jsHeapUsedBytes: Number(s.jsHeapUsedBytes ?? s.JSHeapUsedSize ?? 0),
    domNodes: s.domNodes ?? s.Nodes ?? null,
    jsEventListeners: s.jsEventListeners ?? s.JSEventListeners ?? null,
  }));

  const evalSlice = normalized.length > warmupCycles + 1
    ? normalized.slice(warmupCycles)
    : normalized;

  if (evalSlice.length < 2) {
    return {
      cycles: normalized.length,
      evaluatedCycles: evalSlice.length,
      startHeapBytes: evalSlice[0]?.jsHeapUsedBytes ?? 0,
      endHeapBytes: evalSlice[evalSlice.length - 1]?.jsHeapUsedBytes ?? 0,
      heapGrowthPct: 0,
      monotonicHeap: false,
      monotonicNodes: false,
      monotonicListeners: false,
      fullDocumentReloads,
      warnings,
      leaked: false,
      reasons: [],
    };
  }

  const heaps = evalSlice.map((s) => s.jsHeapUsedBytes);
  const startHeap = heaps[0];
  const endHeap = heaps[heaps.length - 1];
  const heapGrowthPct = startHeap > 0
    ? Number((((endHeap - startHeap) / startHeap) * 100).toFixed(2))
    : 0;

  const nodes = evalSlice
    .map((s) => s.domNodes)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const listeners = evalSlice
    .map((s) => s.jsEventListeners)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));

  const monotonicHeap = isStrictlyMonotonicIncreasing(heaps);
  const monotonicNodes = nodes.length === evalSlice.length && isStrictlyMonotonicIncreasing(nodes);
  const monotonicListeners =
    listeners.length === evalSlice.length && isStrictlyMonotonicIncreasing(listeners);

  const reasons = [];
  if (heapGrowthPct > maxHeapGrowthPct) {
    reasons.push(`JSHeapUsedSize grew ${heapGrowthPct}% (threshold: ${maxHeapGrowthPct}%)`);
  }
  if (failOnMonotonicNodes && monotonicNodes) {
    reasons.push(`DOM Nodes grew monotonically every cycle (${nodes.join(' -> ')})`);
  }
  if (failOnMonotonicListeners && monotonicListeners) {
    reasons.push(`JSEventListeners grew monotonically every cycle (${listeners.join(' -> ')})`);
  }

  return {
    cycles: normalized.length,
    evaluatedCycles: evalSlice.length,
    startHeapBytes: startHeap,
    endHeapBytes: endHeap,
    heapGrowthPct,
    monotonicHeap,
    monotonicNodes,
    monotonicListeners,
    fullDocumentReloads,
    warnings,
    leaked: reasons.length > 0,
    reasons,
  };
}

/**
 * Build the effective budget for a capture run so active probes (--check-hidden-poll, --leak-cycles)
 * enforce default gates through `evaluateBudgets` unless overridden by the user's budget config.
 */
export function buildEffectiveCaptureBudget(budget, options = {}) {
  const hasHiddenPollProbe = Number(options.checkHiddenPoll ?? 0) > 0;
  const hasLeakProbe = Number(options.leakCycles ?? 0) > 0;
  if (!budget && !hasHiddenPollProbe && !hasLeakProbe) {
    return null;
  }

  const effective = budget ? structuredClone(budget) : {};
  const hasExplicitHiddenPollBudget =
    effective.maxHiddenTabPolls != null ||
    effective.maxHiddenTabPollRequests != null ||
    effective.network?.maxHiddenTabPolls != null ||
    effective.network?.maxHiddenTabPollRequests != null ||
    effective.anomalies?.maxHiddenTabPolls != null ||
    effective.anomalies?.maxHiddenTabPollRequests != null;

  if (hasHiddenPollProbe && !hasExplicitHiddenPollBudget) {
    effective.anomalies = { ...(effective.anomalies ?? {}), maxHiddenTabPolls: 0 };
  }

  const hasExplicitHeapLeakGate =
    effective.anomalies?.allowHeapLeak != null ||
    effective.allowHeapLeak != null ||
    Boolean(effective.heapLeak);

  if (hasLeakProbe && !hasExplicitHeapLeakGate) {
    effective.anomalies = { ...(effective.anomalies ?? {}), allowHeapLeak: false };
  }

  return effective;
}

/**
 * Evaluate a capture report against numeric CWV/runtime/network budgets.
 */
export function evaluateBudgets(report, budget, options = {}) {
  const strict = Boolean(options.strict);
  const violations = [];
  if (!budget || typeof budget !== 'object') {
    return { passed: true, violations };
  }

  const medians = report?.medians ?? {};
  const anomalies = report?.anomalies ?? {};

  // Flatten nested budget sections (`cwv`, `runtime`, `network`, `thresholds`, `cdp`, `loaf`) alongside top-level keys
  const flatLimits = {};
  for (const [k, v] of Object.entries(budget)) {
    if (
      ['cwv', 'runtime', 'network', 'thresholds', 'medians', 'cdp', 'loaf'].includes(k) &&
      v &&
      typeof v === 'object'
    ) {
      Object.assign(flatLimits, v);
    } else if (
      k !== 'anomalies' &&
      k !== 'heapLeak' &&
      k !== 'regressionDeltas' &&
      k !== 'schemaVersion' &&
      k !== 'description'
    ) {
      flatLimits[k] = v;
    }
  }

  // Map template alias keys (`max*`) to report median keys when direct key is absent
  const metricAliases = {
    maxLoafCount: 'loafCount',
    maxForcedLayoutMs: 'maxLoafForcedLayoutMs',
    maxApiRequests: 'apiRequestCount',
    maxJsTransferBytes: 'jsTransferBytes',
    maxFirstWindowChunkBytes: 'firstWindowMaxJsChunkBytes',
  };
  for (const [alias, metricKey] of Object.entries(metricAliases)) {
    if (alias in flatLimits && !(metricKey in flatLimits)) {
      flatLimits[metricKey] = flatLimits[alias];
    }
  }

  const checkNumericLimit = (metric, actual, limitSpec) => {
    if (actual == null || !Number.isFinite(actual)) return;
    if (typeof limitSpec === 'number' && Number.isFinite(limitSpec)) {
      if (actual > limitSpec) {
        violations.push({
          metric,
          actual,
          threshold: limitSpec,
          severity: 'error',
          message: `${metric} (${actual}) exceeds budget (${limitSpec}).`,
        });
      }
      return;
    }
    if (limitSpec && typeof limitSpec === 'object') {
      const errorThreshold = typeof limitSpec.error === 'number'
        ? limitSpec.error
        : (typeof limitSpec.fail === 'number' ? limitSpec.fail : null);
      if (errorThreshold !== null && actual > errorThreshold) {
        violations.push({
          metric,
          actual,
          threshold: errorThreshold,
          severity: 'error',
          message: `${metric} (${actual}) exceeds error budget (${errorThreshold}).`,
        });
      } else if (typeof limitSpec.warn === 'number' && actual > limitSpec.warn) {
        violations.push({
          metric,
          actual,
          threshold: limitSpec.warn,
          severity: 'warn',
          message: `${metric} (${actual}) exceeds warning budget (${limitSpec.warn}).`,
        });
      }
    }
  };

  for (const [metric, limitSpec] of Object.entries(flatLimits)) {
    if (metric in medians && typeof medians[metric] === 'number') {
      checkNumericLimit(metric, medians[metric], limitSpec);
    }
  }

  // Anomaly gates
  const anomalyCfg = { ...flatLimits, ...(budget.heapLeak ?? {}), ...(budget.anomalies ?? {}) };

  if (anomalyCfg.maxDuplicateGets != null && Array.isArray(anomalies.duplicateGets)) {
    checkNumericLimit('duplicateGets', anomalies.duplicateGets.length, anomalyCfg.maxDuplicateGets);
  }
  if (
    (anomalyCfg.maxNPlusOnePatterns != null || anomalyCfg.maxNPlusOneCount != null) &&
    Array.isArray(anomalies.nPlusOnePatterns)
  ) {
    checkNumericLimit(
      'nPlusOnePatterns',
      anomalies.nPlusOnePatterns.length,
      anomalyCfg.maxNPlusOnePatterns ?? 0,
    );
  }
  if (anomalyCfg.maxFailedReads != null && Array.isArray(anomalies.failedReads)) {
    checkNumericLimit('failedReads', anomalies.failedReads.length, anomalyCfg.maxFailedReads);
  }
  const hiddenPollLimit = anomalyCfg.maxHiddenTabPollRequests ?? anomalyCfg.maxHiddenTabPolls;
  if (
    hiddenPollLimit != null &&
    typeof anomalies.hiddenTabPollRequests === 'number'
  ) {
    checkNumericLimit(
      'hiddenTabPollRequests',
      anomalies.hiddenTabPollRequests,
      hiddenPollLimit,
    );
  }
  if (
    anomalyCfg.allowHeapLeak !== true &&
    (anomalyCfg.allowHeapLeak === false || Boolean(budget.heapLeak)) &&
    anomalies.heapLeak?.leaked
  ) {
    violations.push({
      metric: 'heapLeak',
      actual: anomalies.heapLeak.heapGrowthPct,
      threshold: anomalyCfg.maxHeapGrowthPct ?? 15,
      severity: 'error',
      message: `Memory leak detected across cycles: ${anomalies.heapLeak.reasons.join('; ')}`,
    });
  }
  if (
    typeof anomalies.heapLeak?.fullDocumentReloads === 'number' &&
    anomalies.heapLeak.fullDocumentReloads > 0
  ) {
    violations.push({
      metric: 'heapLeakFullReloads',
      actual: anomalies.heapLeak.fullDocumentReloads,
      threshold: 0,
      severity: 'warn',
      message: `Detected ${anomalies.heapLeak.fullDocumentReloads} full document reload(s) during SPA leak cycles; detached DOM/listener leaks may be masked by document resets.`,
    });
  }

  const failing = violations.filter((v) => v.severity === 'error' || (strict && v.severity === 'warn'));
  return {
    passed: failing.length === 0,
    violations,
  };
}

/**
 * Compare before and after capture JSONs and enforce optional regression thresholds.
 */
export function compareCaptures(beforeReport, afterReport, options = {}) {
  const bMed = beforeReport?.medians ?? {};
  const aMed = afterReport?.medians ?? {};
  const budget = options.budget ?? null;
  const strict = Boolean(options.strict);

  const metricKeys = new Set([
    ...COMPARE_METRICS,
    ...Object.keys(bMed).filter((k) => typeof bMed[k] === 'number'),
    ...Object.keys(aMed).filter((k) => typeof aMed[k] === 'number'),
  ]);

  const maxAbsMap = budget?.maxRegressionAbs ?? budget?.maxDelta ?? budget?.regressionDeltas ?? {};
  const maxPctMap = budget?.maxRegressionPct ?? {};
  const flatDeltaMap =
    budget && !budget.maxRegressionAbs && !budget.maxDelta && !budget.maxRegressionPct && !budget.regressionDeltas
      ? budget
      : {};

  const metrics = {};
  const regressions = [];
  let improvedCount = 0;
  let regressedCount = 0;

  for (const key of metricKeys) {
    const bVal = bMed[key];
    const aVal = aMed[key];
    if (typeof bVal !== 'number' || typeof aVal !== 'number') continue;
    if (!Number.isFinite(bVal) || !Number.isFinite(aVal)) continue;

    const delta = Number((aVal - bVal).toFixed(4));
    const deltaPct = bVal !== 0
      ? Number((((aVal - bVal) / bVal) * 100).toFixed(2))
      : (aVal === 0 ? 0 : null);

    let status = 'neutral';
    if (delta < 0) {
      status = 'improved';
      improvedCount += 1;
    } else if (delta > 0) {
      status = 'regressed';
      regressedCount += 1;
    }

    metrics[key] = {
      beforeMedian: bVal,
      afterMedian: aVal,
      delta,
      deltaPct,
      status,
    };

    const absLimit = maxAbsMap[key] ?? (typeof flatDeltaMap[key] === 'number' ? flatDeltaMap[key] : null);
    const pctLimit = maxPctMap[key] ?? null;

    if (delta > 0 && absLimit != null && delta > absLimit) {
      regressions.push({
        metric: key,
        beforeMedian: bVal,
        afterMedian: aVal,
        delta,
        deltaPct,
        threshold: absLimit,
        kind: 'abs',
        severity: 'error',
        message: `${key} regressed by +${delta} (allowed max regression: +${absLimit}).`,
      });
    } else if (delta > 0 && pctLimit != null && deltaPct != null && deltaPct > pctLimit) {
      regressions.push({
        metric: key,
        beforeMedian: bVal,
        afterMedian: aVal,
        delta,
        deltaPct,
        threshold: pctLimit,
        kind: 'pct',
        severity: 'error',
        message: `${key} regressed by +${deltaPct}% (allowed max regression: +${pctLimit}%).`,
      });
    }
  }

  // If no explicit regression thresholds provided, flag strict regressions on core CWV when strict=true
  if (!budget && strict) {
    for (const core of ['lcpMs', 'inpMs', 'cls', 'tbtMs']) {
      if (metrics[core]?.status === 'regressed') {
        regressions.push({
          metric: core,
          beforeMedian: metrics[core].beforeMedian,
          afterMedian: metrics[core].afterMedian,
          delta: metrics[core].delta,
          deltaPct: metrics[core].deltaPct,
          threshold: 0,
          kind: 'abs',
          severity: 'error',
          message: `${core} regressed by +${metrics[core].delta} in --strict mode.`,
        });
      }
    }
  }

  let overallStatus = 'neutral';
  if (regressions.length > 0 || (regressedCount > 0 && improvedCount === 0)) {
    overallStatus = 'regressed';
  } else if (improvedCount > 0 && regressedCount === 0) {
    overallStatus = 'improved';
  } else if (regressedCount > 0 && improvedCount > 0) {
    overallStatus = 'mixed';
  }

  const exitCode = regressions.length > 0 ? 1 : 0;

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: 'vitals-probe',
    subcommand: 'compare',
    metrics,
    regressions,
    summary: {
      comparedMetrics: Object.keys(metrics).length,
      improvedCount,
      regressedCount,
      regressionViolations: regressions.length,
    },
    status: overallStatus,
    exitCode,
  };
}

async function loadPlaywright() {
  for (const pkg of ['playwright-core', 'playwright']) {
    try {
      return await import(pkg);
    } catch {
      // try next optional peer
    }
  }
  return null;
}

/**
 * In-page observer script injected via `page.addInitScript`.
 * Prompt-injection-safe: identifies DOM elements strictly by CSS selector path,
 * NEVER reading untrusted `innerText`, `textContent`, or `innerHTML`.
 */
function buildInPageObserverScript() {
  return () => {
    const state = {
      lcp: null,
      fcpMs: null,
      clsSessions: [],
      clsMax: 0,
      shiftingSelectors: [],
      longTasks: [],
      loafs: [],
      interactions: {},
    };
    window.__vitalsProbeState = state;

    function cssSelectorFor(el) {
      if (!el || el.nodeType !== 1) return null;
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 5) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id && /^[A-Za-z_][A-Za-z0-9_-]{0,60}$/.test(cur.id)) {
          seg += `#${cur.id}`;
          parts.unshift(seg);
          break;
        }
        const testId = cur.getAttribute && cur.getAttribute('data-testid');
        if (testId && /^[A-Za-z0-9_.:-]{1,60}$/.test(testId)) {
          seg += `[data-testid="${testId}"]`;
        } else if (cur.classList && cur.classList.length > 0) {
          const safeClasses = [];
          for (let i = 0; i < cur.classList.length && safeClasses.length < 2; i += 1) {
            const c = cur.classList[i];
            if (/^[A-Za-z_][A-Za-z0-9_-]{0,40}$/.test(c)) safeClasses.push(c);
          }
          if (safeClasses.length > 0) seg += `.${safeClasses.join('.')}`;
        }
        parts.unshift(seg);
        cur = cur.parentElement;
        depth += 1;
      }
      return parts.join(' > ');
    }

    function observe(type, opts, cb) {
      try {
        const po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) cb(entry);
        });
        po.observe({ type, buffered: true, ...opts });
      } catch {
        // Unsupported entry type in this browser build
      }
    }

    observe('paint', {}, (entry) => {
      if (entry.name === 'first-contentful-paint') {
        state.fcpMs = entry.startTime;
      }
    });

    observe('largest-contentful-paint', {}, (entry) => {
      state.lcp = {
        startTime: entry.startTime,
        renderTime: entry.renderTime || entry.startTime,
        loadTime: entry.loadTime || 0,
        url: entry.url || null,
        selector: cssSelectorFor(entry.element),
      };
    });

    let curSessionValue = 0;
    let curSessionStart = -1;
    let curSessionLast = -1;
    observe('layout-shift', {}, (entry) => {
      if (entry.hadRecentInput) return;
      if (
        curSessionStart < 0 ||
        entry.startTime - curSessionLast > 1000 ||
        entry.startTime - curSessionStart > 5000
      ) {
        curSessionStart = entry.startTime;
        curSessionValue = entry.value;
      } else {
        curSessionValue += entry.value;
      }
      curSessionLast = entry.startTime;
      if (curSessionValue > state.clsMax) state.clsMax = curSessionValue;
      if (Array.isArray(entry.sources)) {
        for (const src of entry.sources) {
          const sel = cssSelectorFor(src?.node);
          if (sel && state.shiftingSelectors.length < 20 && !state.shiftingSelectors.includes(sel)) {
            state.shiftingSelectors.push(sel);
          }
        }
      }
    });

    observe('longtask', {}, (entry) => {
      state.longTasks.push({
        startTime: entry.startTime,
        duration: entry.duration,
      });
    });

    observe('long-animation-frame', {}, (entry) => {
      const scripts = Array.isArray(entry.scripts)
        ? entry.scripts.slice(0, 10).map((s) => ({
            invoker: typeof s.invoker === 'string' ? s.invoker.slice(0, 120) : null,
            invokerType: s.invokerType || null,
            sourceURL: s.sourceURL || null,
            sourceFunctionName: s.sourceFunctionName || null,
            durationMs: Number((s.duration || 0).toFixed(2)),
            forcedLayoutMs: Number((s.forcedStyleAndLayoutDuration || 0).toFixed(2)),
          }))
        : [];
      state.loafs.push({
        startTime: entry.startTime,
        duration: entry.duration,
        blockingDuration: entry.blockingDuration || 0,
        renderDuration: entry.renderStart ? Math.max(0, entry.startTime + entry.duration - entry.renderStart) : 0,
        styleAndLayoutDuration: entry.styleAndLayoutStart
          ? Math.max(0, entry.startTime + entry.duration - entry.styleAndLayoutStart)
          : 0,
        hasUIEvent: Boolean(entry.firstUIEventTimestamp && entry.firstUIEventTimestamp > 0),
        scripts,
      });
    });

    observe('event', { durationThreshold: 16 }, (entry) => {
      const id = entry.interactionId;
      if (!id) return;
      const inputDelayMs = Math.max(0, (entry.processingStart || entry.startTime) - entry.startTime);
      const processingDurationMs = Math.max(
        0,
        (entry.processingEnd || entry.processingStart || entry.startTime) -
          (entry.processingStart || entry.startTime),
      );
      const presentationDelayMs = Math.max(
        0,
        entry.startTime + entry.duration - (entry.processingEnd || entry.startTime),
      );
      const prev = state.interactions[id];
      if (!prev || entry.duration > prev.duration) {
        state.interactions[id] = {
          name: entry.name,
          duration: entry.duration,
          inputDelayMs,
          processingDurationMs,
          presentationDelayMs,
          selector: cssSelectorFor(entry.target),
        };
      }
    });
  };
}

async function collectPageMetrics(page, cdp, loadEndMs = null) {
  const pageData = await page.evaluate((loadWindowEndMs) => {
    const state = window.__vitalsProbeState || {};
    const nav = performance.getEntriesByType('navigation')[0];
    const ttfbMs = nav ? Math.max(0, nav.responseStart - nav.startTime) : null;

    let lcpMs = null;
    let lcpSubparts = null;
    let lcpSelector = null;
    if (state.lcp) {
      lcpMs = Number(state.lcp.startTime.toFixed(2));
      lcpSelector = state.lcp.selector || null;
      const baseTtfb = ttfbMs ?? 0;
      let resourceLoadDelayMs = 0;
      let resourceLoadDurationMs = 0;
      let elementRenderDelayMs = Math.max(0, lcpMs - baseTtfb);

      if (state.lcp.url) {
        const res = performance
          .getEntriesByType('resource')
          .find((r) => r.name === state.lcp.url);
        if (res) {
          resourceLoadDelayMs = Math.max(0, res.startTime - baseTtfb);
          resourceLoadDurationMs = Math.max(0, res.responseEnd - res.startTime);
          elementRenderDelayMs = Math.max(0, lcpMs - res.responseEnd);
        }
      }
      lcpSubparts = {
        ttfbMs: Number(baseTtfb.toFixed(2)),
        resourceLoadDelayMs: Number(resourceLoadDelayMs.toFixed(2)),
        resourceLoadDurationMs: Number(resourceLoadDurationMs.toFixed(2)),
        elementRenderDelayMs: Number(elementRenderDelayMs.toFixed(2)),
      };
    }

    const interactions = Object.values(state.interactions || {});
    interactions.sort((a, b) => b.duration - a.duration);
    // W3C INP uses ~98th percentile (worst for < 50 interactions)
    const inpIdx = interactions.length >= 50 ? Math.floor(interactions.length / 50) : 0;
    const inpEntry = interactions[inpIdx] || null;

    const tbtStartMs = state.fcpMs ?? 0;
    const tbtEndMs =
      typeof loadWindowEndMs === 'number' && Number.isFinite(loadWindowEndMs)
        ? loadWindowEndMs
        : Infinity;
    const tbtMs = (state.longTasks || []).reduce((sum, t) => {
      const taskStart = t.startTime || 0;
      const taskEnd = taskStart + (t.duration || 0);
      const clippedStart = Math.max(taskStart, tbtStartMs);
      const clippedEnd = Math.min(taskEnd, tbtEndMs);
      const clippedDuration = Math.max(0, clippedEnd - clippedStart);
      return sum + Math.max(0, clippedDuration - 50);
    }, 0);

    const loafs = state.loafs || [];
    const allLoafScripts = loafs.flatMap((l) => l.scripts || []);
    const maxLoafForcedLayoutMs = allLoafScripts.reduce(
      (m, s) => Math.max(m, s.forcedLayoutMs || 0),
      0,
    );

    const devBuildDetected = Boolean(
      (window.ng && typeof window.ng.getComponent === 'function') ||
      window.__VITE_HMR__ ||
      document.querySelector('script[src*="/@vite/client"]') ||
      document.querySelector('script[src*="/@fs/"]') ||
      window.__webpack_hot_middleware__,
    );

    return {
      devBuildDetected,
      ttfbMs: ttfbMs != null ? Number(ttfbMs.toFixed(2)) : null,
      fcpMs: state.fcpMs != null ? Number(state.fcpMs.toFixed(2)) : null,
      lcpMs,
      lcpSubparts,
      lcpSelector,
      inpMs: inpEntry ? Number(inpEntry.duration.toFixed(2)) : null,
      inpSubparts: inpEntry
        ? {
            inputDelayMs: Number(inpEntry.inputDelayMs.toFixed(2)),
            processingDurationMs: Number(inpEntry.processingDurationMs.toFixed(2)),
            presentationDelayMs: Number(inpEntry.presentationDelayMs.toFixed(2)),
          }
        : null,
      cls: Number((state.clsMax || 0).toFixed(4)),
      tbtMs: Number(tbtMs.toFixed(2)),
      loafCount: loafs.length,
      maxLoafForcedLayoutMs: Number(maxLoafForcedLayoutMs.toFixed(2)),
      topLoafScripts: allLoafScripts
        .sort((a, b) => b.durationMs - a.durationMs)
        .slice(0, 10),
    };
  }, loadEndMs);

  const cdpRaw = await cdp.send('Performance.getMetrics');
  const cdpMap = new Map((cdpRaw?.metrics ?? []).map((m) => [m.name, m.value]));

  return {
    ...pageData,
    scriptDurationMs: Number(((cdpMap.get('ScriptDuration') ?? 0) * 1000).toFixed(2)),
    taskDurationMs: Number(((cdpMap.get('TaskDuration') ?? 0) * 1000).toFixed(2)),
    layoutDurationMs: Number(((cdpMap.get('LayoutDuration') ?? 0) * 1000).toFixed(2)),
    recalcStyleDurationMs: Number(((cdpMap.get('RecalcStyleDuration') ?? 0) * 1000).toFixed(2)),
    domNodes: Math.round(cdpMap.get('Nodes') ?? 0),
    jsEventListeners: Math.round(cdpMap.get('JSEventListeners') ?? 0),
    jsHeapUsedBytes: Math.round(cdpMap.get('JSHeapUsedSize') ?? 0),
  };
}

/**
 * Track actual wire transfer bytes from CDP Network events (works for chunked/HTTP2/compressed
 * responses that omit Content-Length), falling back to Content-Length only when CDP data is absent.
 */
export function createCdpNetworkTracker(getElapsedMs = () => 0) {
  const byId = new Map();

  function onRequestWillBeSent(evt) {
    if (!evt?.requestId || !evt.request?.url) return;
    const existing = byId.get(evt.requestId);
    byId.set(evt.requestId, {
      requestId: evt.requestId,
      url: evt.request.url,
      method: evt.request.method || existing?.method || 'GET',
      resourceType: evt.type ? String(evt.type).toLowerCase() : (existing?.resourceType ?? 'other'),
      status: existing?.status ?? null,
      startMs: existing?.startMs ?? getElapsedMs(),
      durationMs: existing?.durationMs ?? 0,
      contentLength: existing?.contentLength ?? null,
      responseEncodedBytes: existing?.responseEncodedBytes ?? null,
      finishedEncodedBytes: existing?.finishedEncodedBytes ?? null,
      hasResponse: existing?.hasResponse ?? false,
    });
  }

  function onResponseReceived(evt) {
    if (!evt?.requestId || !evt.response) return;
    const now = getElapsedMs();
    const existing = byId.get(evt.requestId) ?? {
      requestId: evt.requestId,
      url: evt.response.url || '',
      method: 'GET',
      resourceType: 'other',
      status: null,
      startMs: now,
      durationMs: 0,
      contentLength: null,
      responseEncodedBytes: null,
      finishedEncodedBytes: null,
      hasResponse: false,
    };
    existing.url = evt.response.url || existing.url;
    existing.status = Number(evt.response.status);
    if (evt.type) existing.resourceType = String(evt.type).toLowerCase();
    existing.hasResponse = true;
    existing.durationMs = Math.max(0, now - existing.startMs);

    const headers = evt.response.headers ?? {};
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === 'content-length') {
        const parsed = Number(v);
        if (Number.isFinite(parsed) && parsed >= 0) existing.contentLength = parsed;
        break;
      }
    }
    if (
      typeof evt.response.encodedDataLength === 'number' &&
      Number.isFinite(evt.response.encodedDataLength) &&
      evt.response.encodedDataLength >= 0
    ) {
      existing.responseEncodedBytes = evt.response.encodedDataLength;
    }
    byId.set(evt.requestId, existing);
  }

  function onLoadingFinished(evt) {
    if (!evt?.requestId) return;
    const existing = byId.get(evt.requestId);
    if (!existing) return;
    existing.durationMs = Math.max(0, getElapsedMs() - existing.startMs);
    if (
      typeof evt.encodedDataLength === 'number' &&
      Number.isFinite(evt.encodedDataLength) &&
      evt.encodedDataLength >= 0
    ) {
      existing.finishedEncodedBytes = evt.encodedDataLength;
    }
  }

  function finalize(fallbackRequests = []) {
    const cdpEntries = [];
    for (const rec of byId.values()) {
      if (!rec.hasResponse || !rec.url) continue;
      let encodedBytes = 0;
      if (rec.finishedEncodedBytes !== null) {
        encodedBytes = rec.finishedEncodedBytes;
      } else if (rec.responseEncodedBytes !== null && rec.responseEncodedBytes > 0) {
        encodedBytes = rec.responseEncodedBytes;
      } else if (rec.contentLength !== null) {
        encodedBytes = rec.contentLength;
      }
      cdpEntries.push({
        url: rec.url,
        method: rec.method,
        status: rec.status,
        resourceType: rec.resourceType,
        encodedBytes,
        startMs: rec.startMs,
        durationMs: rec.durationMs,
      });
    }
    return cdpEntries.length > 0 ? cdpEntries : fallbackRequests;
  }

  return { onRequestWillBeSent, onResponseReceived, onLoadingFinished, finalize };
}

export async function runSingleCapturePass(browser, opts, interactions, isWarmPass) {
  const contextOpts = {
    viewport: { width: opts.viewportWidth, height: opts.viewportHeight },
  };
  if (opts.storageState) {
    contextOpts.storageState = path.resolve(opts.storageState);
  }

  const context = await browser.newContext(contextOpts);

  // For warm-cache passes, prime the shared BrowserContext HTTP cache first, then measure
  // a second navigation on a clean page inside the same context so CDP timings start at 0.
  if (isWarmPass) {
    const primePage = await context.newPage();
    const primeCdp = await context.newCDPSession(primePage);
    await primeCdp.send('Network.enable');
    await primeCdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    await primePage.goto(opts.url, { waitUntil: 'networkidle', timeout: 60_000 }).catch(async () => {
      await primePage.waitForLoadState('load', { timeout: 30_000 });
    });
    await primePage.waitForTimeout(300);
    await primePage.close();
  }

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Network.enable');

  const netProfile = NETWORK_PROFILES[opts.network];
  if (netProfile) {
    await cdp.send('Network.emulateNetworkConditions', netProfile);
  }
  if (opts.cpuThrottle > 1) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.cpuThrottle });
  }
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: !isWarmPass });

  await page.addInitScript(buildInPageObserverScript());

  const targetOrigin = new URL(opts.url).origin;
  const fallbackRequests = [];
  const reqStartMap = new Map();
  let navStartMs = Date.now();

  const cdpTracker = createCdpNetworkTracker(() => Math.max(0, Date.now() - navStartMs));
  cdp.on('Network.requestWillBeSent', (evt) => cdpTracker.onRequestWillBeSent(evt));
  cdp.on('Network.responseReceived', (evt) => cdpTracker.onResponseReceived(evt));
  cdp.on('Network.loadingFinished', (evt) => cdpTracker.onLoadingFinished(evt));

  page.on('request', (req) => {
    reqStartMap.set(req, Date.now() - navStartMs);
  });

  page.on('response', async (res) => {
    const req = res.request();
    const startMs = reqStartMap.get(req) ?? Date.now() - navStartMs;
    const durationMs = Math.max(0, Date.now() - navStartMs - startMs);
    const headers = res.headers();
    let encodedBytes = Number(headers['content-length'] ?? 0);
    if (!Number.isFinite(encodedBytes)) encodedBytes = 0;
    fallbackRequests.push({
      url: req.url(),
      method: req.method(),
      status: res.status(),
      resourceType: req.resourceType(),
      encodedBytes,
      startMs,
      durationMs,
    });
  });

  navStartMs = Date.now();
  await page.goto(opts.url, { waitUntil: 'networkidle', timeout: 60_000 }).catch(async () => {
    await page.waitForLoadState('load', { timeout: 30_000 });
  });
  await page.waitForTimeout(500);

  const loadEndMs = await page.evaluate(() => performance.now());

  if (Array.isArray(interactions) && interactions.length > 0) {
    for (const step of interactions) {
      if (step.click) await page.locator(step.click).first().click({ timeout: 15_000 });
      if (step.fill && step.value !== undefined) {
        await page.locator(step.fill).first().fill(String(step.value), { timeout: 15_000 });
      }
      if (step.press) await page.keyboard.press(step.press);
      if (step.waitMs) await page.waitForTimeout(Number(step.waitMs));
      else await page.waitForTimeout(200);
    }
  }

  const metrics = await collectPageMetrics(page, cdp, loadEndMs);
  const requests = cdpTracker.finalize(fallbackRequests);

  const jsRequests = requests.filter((r) => r.resourceType === 'script');
  const jsTransferBytes = jsRequests.reduce((s, r) => s + r.encodedBytes, 0);
  const firstWindowJs = jsRequests.filter((r) => r.startMs <= 5000 && r.url.startsWith(targetOrigin));
  const firstWindowMaxJsChunkBytes = firstWindowJs.reduce((m, r) => Math.max(m, r.encodedBytes), 0);
  const apiRequests = requests.filter((r) => isApiCandidate(r, false));

  await context.close();

  return {
    metrics: {
      ...metrics,
      jsTransferBytes,
      firstWindowMaxJsChunkBytes,
      apiRequestCount: apiRequests.length,
    },
    requests,
  };
}

export async function runHiddenPollCheck(browser, opts) {
  const contextOpts = {
    viewport: { width: opts.viewportWidth, height: opts.viewportHeight },
  };
  if (opts.storageState) contextOpts.storageState = path.resolve(opts.storageState);
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();

  await page.clock.install();
  await page.goto(opts.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.clock.runFor(2000);

  let hiddenApiCount = 0;
  let hidden = false;
  page.on('request', (req) => {
    if (!hidden) return;
    if (isApiCandidate({ resourceType: req.resourceType() }, false)) {
      hiddenApiCount += 1;
    }
  });

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  hidden = true;
  await page.clock.runFor(opts.checkHiddenPoll);
  hidden = false;

  await context.close();
  return hiddenApiCount;
}

export async function navigateSpaRoute(page, destUrl) {
  const dest = new URL(destUrl);
  const current = new URL(page.url());
  if (dest.origin !== current.origin) {
    await page.goto(destUrl, { waitUntil: 'networkidle', timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(300);
    return;
  }

  const destHref = dest.href;
  const destRelative = `${dest.pathname}${dest.search}${dest.hash}`;
  const isHashOnlyChange =
    dest.pathname === current.pathname &&
    dest.search === current.search &&
    dest.hash !== current.hash;

  // Prefer clicking a matching same-origin SPA anchor if present, else use History API + popstate
  await page.evaluate(
    ({ targetHref, targetRelative, hashOnly, targetHash }) => {
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      for (const a of anchors) {
        if (a.target && a.target !== '_self') continue;
        try {
          const resolved = new URL(a.getAttribute('href'), window.location.href).href;
          if (resolved === targetHref) {
            const rect = a.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              a.click();
              return 'anchor-click';
            }
          }
        } catch {
          // Ignore malformed hrefs
        }
      }
      if (hashOnly) {
        window.location.hash = targetHash;
        return 'hash-change';
      }
      window.history.pushState(null, '', targetRelative);
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      return 'history-pushstate';
    },
    {
      targetHref: destHref,
      targetRelative: destRelative,
      hashOnly: isHashOnlyChange,
      targetHash: dest.hash,
    },
  );

  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(300);
}

export async function runLeakCycles(browser, opts, budget = null) {
  const contextOpts = {
    viewport: { width: opts.viewportWidth, height: opts.viewportHeight },
  };
  if (opts.storageState) contextOpts.storageState = path.resolve(opts.storageState);
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');

  // Load target URL once before the cycle loop so SPA heap, DOM, and listeners persist across hops
  await page.goto(opts.url, { waitUntil: 'networkidle', timeout: 60_000 }).catch(async () => {
    await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => {});
  });
  await page.waitForTimeout(300);

  const stampDocToken = () =>
    page.evaluate(() => {
      window.__vitalsProbeSpaDocToken = Symbol('vitals-probe-spa-doc');
    }).catch(() => {});

  await stampDocToken();

  let loadEventsAfterInit = 0;
  let tokenLostCount = 0;
  page.on('load', () => {
    loadEventsAfterInit += 1;
  });

  const checkDocReload = async () => {
    const survived = await page
      .evaluate(() => Boolean(window.__vitalsProbeSpaDocToken))
      .catch(() => false);
    if (!survived) {
      tokenLostCount += 1;
      await stampDocToken();
    }
  };

  const samples = [];
  for (let cycle = 1; cycle <= opts.leakCycles; cycle += 1) {
    await navigateSpaRoute(page, opts.leakAltUrl);
    await checkDocReload();
    await navigateSpaRoute(page, opts.url);
    await checkDocReload();
    await cdp.send('HeapProfiler.collectGarbage');
    const raw = await cdp.send('Performance.getMetrics');
    const m = new Map((raw?.metrics ?? []).map((x) => [x.name, x.value]));
    samples.push({
      cycle,
      jsHeapUsedBytes: Math.round(m.get('JSHeapUsedSize') ?? 0),
      domNodes: Math.round(m.get('Nodes') ?? 0),
      jsEventListeners: Math.round(m.get('JSEventListeners') ?? 0),
    });
  }

  await context.close();
  const fullDocumentReloads = Math.max(loadEventsAfterInit, tokenLostCount);
  return evaluateHeapLeak(samples, {
    ...(budget?.heapLeak ?? {}),
    fullDocumentReloads,
  });
}

function readJsonFile(filePath, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new UsageError(`Failed to read ${label} (${filePath}): ${err.message}`);
  }
}

function formatCaptureHuman(report) {
  const m = report.medians;
  const lines = [];
  lines.push(`vitals-probe capture (${report.url})`);
  if (report.devBuildDetected) {
    lines.push('  [P0 WARNING] Development build detected: do not use dev-server timings as production proof.');
  }
  lines.push(
    `  CWV medians: LCP=${m.lcpMs ?? 'n/a'}ms, INP=${m.inpMs ?? 'n/a'}ms, CLS=${m.cls ?? 'n/a'}, TBT=${m.tbtMs ?? 'n/a'}ms, TTFB=${m.ttfbMs ?? 'n/a'}ms, FCP=${m.fcpMs ?? 'n/a'}ms`,
  );
  lines.push(
    `  Runtime    : Script=${m.scriptDurationMs ?? 'n/a'}ms, Layout=${m.layoutDurationMs ?? 'n/a'}ms, RecalcStyle=${m.recalcStyleDurationMs ?? 'n/a'}ms, Nodes=${m.domNodes ?? 'n/a'}, Heap=${m.jsHeapUsedBytes ?? 'n/a'}B`,
  );
  lines.push(
    `  Network    : API=${m.apiRequestCount ?? 'n/a'}, dupGETs=${report.anomalies.duplicateGets.length}, N+1=${report.anomalies.nPlusOnePatterns.length}, failedReads=${report.anomalies.failedReads.length}`,
  );
  if (report.budgetViolations.length === 0) {
    lines.push('  Budgets    : PASS');
  } else {
    lines.push(`  Budgets    : ${report.budgetViolations.length} violation(s)`);
    for (const v of report.budgetViolations) {
      lines.push(`    [${v.severity.toUpperCase()}] ${v.message}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatCompareHuman(diff) {
  const lines = [];
  lines.push(`vitals-probe compare (${diff.status})`);
  for (const [k, v] of Object.entries(diff.metrics)) {
    const sign = v.delta > 0 ? '+' : '';
    const pct = v.deltaPct != null ? ` (${sign}${v.deltaPct}%)` : '';
    lines.push(`  ${k}: ${v.beforeMedian} -> ${v.afterMedian} [${sign}${v.delta}${pct}] (${v.status})`);
  }
  if (diff.regressions.length > 0) {
    lines.push(`  Regressions (${diff.regressions.length}):`);
    for (const r of diff.regressions) lines.push(`    [ERROR] ${r.message}`);
  }
  return `${lines.join('\n')}\n`;
}

export async function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`vitals-probe: ${err.message}\nRun with --help for usage.\n`);
    return 2;
  }

  if (opts.help || !opts.subcommand) {
    if (!opts.help && !opts.subcommand) {
      process.stderr.write('vitals-probe: missing subcommand (login | capture | compare)\n');
      process.stderr.write(getHelpText());
      return 2;
    }
    process.stdout.write(getHelpText());
    return 0;
  }

  try {
    if (opts.subcommand === 'compare') {
      if (!opts.before || !opts.after) {
        throw new UsageError('compare requires --before <file> and --after <file>');
      }
      const before = readJsonFile(path.resolve(opts.before), '--before');
      const after = readJsonFile(path.resolve(opts.after), '--after');
      const budget = opts.budget ? readJsonFile(path.resolve(opts.budget), '--budget') : null;
      const diff = compareCaptures(before, after, { budget, strict: opts.strict });

      if (opts.out) {
        const outPath = path.resolve(opts.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, `${JSON.stringify(diff, null, 2)}\n`, 'utf8');
      }

      if (opts.json) process.stdout.write(`${JSON.stringify(diff, null, 2)}\n`);
      else process.stdout.write(formatCompareHuman(diff));
      return diff.exitCode;
    }

    // Browser subcommands (`login` / `capture`) require optional Playwright
    if (!opts.url) {
      throw new UsageError(`${opts.subcommand} requires --url <url>`);
    }
    if (opts.subcommand === 'capture' && opts.leakCycles > 0 && !opts.leakAltUrl) {
      throw new UsageError('--leak-cycles requires --leak-alt-url <url>');
    }

    const pw = await loadPlaywright();
    if (!pw || !pw.chromium) {
      process.stderr.write(
        'vitals-probe: optional dependency "playwright-core" (or "playwright") is not installed.\n' +
          'Install it in your workspace or globally to run browser captures:\n' +
          '  npm i -D playwright-core && npx playwright-core install chromium\n',
      );
      return 2;
    }

    if (opts.subcommand === 'login') {
      const stateOut = opts.storageState || opts.out;
      if (!stateOut) {
        throw new UsageError('login requires --storage-state <file> (or --out <file>)');
      }
      const browser = await pw.chromium.launch({ headless: false });
      const context = await browser.newContext({
        viewport: { width: opts.viewportWidth, height: opts.viewportHeight },
      });
      const page = await context.newPage();
      await page.goto(opts.url, { waitUntil: 'domcontentloaded' });
      process.stderr.write('Complete authentication in the opened browser window, then press Enter here to save storageState...');
      await new Promise((resolve) => {
        process.stdin.resume();
        process.stdin.once('data', () => {
          process.stdin.pause();
          resolve();
        });
      });
      const absOut = path.resolve(stateOut);
      fs.mkdirSync(path.dirname(absOut), { recursive: true });
      await context.storageState({ path: absOut });
      await browser.close();
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ schemaVersion: SCHEMA_VERSION, tool: 'vitals-probe', subcommand: 'login', storageState: stateOut, exitCode: 0 }, null, 2)}\n`);
      } else {
        process.stdout.write(`Saved storageState to ${stateOut}\n`);
      }
      return 0;
    }

    // `capture`
    if (opts.viewportWidth < 500) {
      process.stderr.write(
        `vitals-probe: warning: viewport width ${opts.viewportWidth}px (< 500px) may trigger headless Chromium CDP layout quirks.\n`,
      );
    }

    const interactions = opts.interactions
      ? readJsonFile(path.resolve(opts.interactions), '--interactions')
      : null;
    const budget = opts.budget ? readJsonFile(path.resolve(opts.budget), '--budget') : null;

    const browser = await pw.chromium.launch({ headless: true });
    try {
      const totalPasses = opts.runs + 1; // 1 discarded warmup + N measured runs
      const coldRunMetrics = [];
      let lastRequests = [];
      let topLoafScripts = [];
      let devBuildDetected = false;

      for (let i = 0; i < totalPasses; i += 1) {
        const pass = await runSingleCapturePass(browser, opts, interactions, false);
        if (pass.metrics.devBuildDetected) devBuildDetected = true;
        coldRunMetrics.push(pass.metrics);
        if (i === totalPasses - 1) {
          lastRequests = pass.requests;
          topLoafScripts = pass.metrics.topLoafScripts ?? [];
        }
      }

      const agg = aggregateRuns(coldRunMetrics, { discardWarmup: true });

      let warmAgg = null;
      if (opts.warmPass) {
        const warmPass = await runSingleCapturePass(browser, opts, interactions, true);
        warmAgg = aggregateRuns([warmPass.metrics], { discardWarmup: false });
      }

      const duplicateGets = detectDuplicateGets(lastRequests);
      const maxNPlusOneCount =
        budget?.network?.maxNPlusOneCount ??
        budget?.anomalies?.maxNPlusOneCount ??
        budget?.maxNPlusOneCount;
      const nPlusOnePatterns = detectNPlusOne(
        lastRequests,
        maxNPlusOneCount != null ? { maxPatternCount: maxNPlusOneCount } : {},
      );
      const failedReads = detectFailedReads(lastRequests);

      const hiddenTabPollRequests = opts.checkHiddenPoll > 0
        ? await runHiddenPollCheck(browser, opts)
        : null;

      const heapLeak = opts.leakCycles > 0
        ? await runLeakCycles(browser, opts, budget)
        : null;

      const report = {
        schemaVersion: SCHEMA_VERSION,
        tool: 'vitals-probe',
        subcommand: 'capture',
        url: opts.url,
        config: {
          runs: opts.runs,
          network: opts.network,
          cpuThrottle: opts.cpuThrottle,
          viewport: opts.viewport,
          warmPass: opts.warmPass,
        },
        devBuildDetected,
        medians: agg.medians,
        p90: agg.p90,
        min: agg.min,
        max: agg.max,
        warmMedians: warmAgg ? warmAgg.medians : null,
        anomalies: {
          duplicateGets,
          nPlusOnePatterns,
          failedReads,
          topLoafScripts,
          hiddenTabPollRequests,
          heapLeak,
        },
        budgetViolations: [],
        exitCode: 0,
      };

      const effectiveBudget = buildEffectiveCaptureBudget(budget, {
        checkHiddenPoll: opts.checkHiddenPoll,
        leakCycles: opts.leakCycles,
      });
      const evalRes = evaluateBudgets(report, effectiveBudget, { strict: opts.strict });
      report.budgetViolations = evalRes.violations;
      report.exitCode = evalRes.passed ? 0 : 1;

      if (opts.out) {
        const outPath = path.resolve(opts.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }

      if (opts.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      else process.stdout.write(formatCaptureHuman(report));

      return report.exitCode;
    } finally {
      await browser.close();
    }
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`vitals-probe: ${err.message}\n`);
      return 2;
    }
    process.stderr.write(`vitals-probe: unexpected error: ${err.message}\n`);
    return 2;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
