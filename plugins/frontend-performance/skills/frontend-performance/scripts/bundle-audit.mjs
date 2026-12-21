#!/usr/bin/env node
/**
 * Zero-dependency esbuild / Angular bundle analyzer (Node 22+ ESM).
 *
 * Analyzes esbuild `stats.json` metafiles alongside optional emitted `dist/`
 * artifacts and `angular.json` / `src/` sources to compute:
 *   - Initial vs lazy static-edge closures (raw, gzip, brotli bytes)
 *   - Initial JS module fan-out vs `index.html` `<link rel="modulepreload">`
 *   - Shortest static BFS retain-chains to forbidden/traced/top packages
 *   - CommonJS (`format === 'cjs'`) bailouts in initial closure
 *   - Duplicate package copies across `node_modules/`
 *   - Non-lazy vendor CSS in `angular.json` (`inject !== false`)
 *   - Broken `@defer` splits (deferred component leaked into initial outputs)
 *   - Shrink-only per-entry chunk baseline ratchets and `--before`/`--after` diffs
 *
 * Exit codes:
 *   0 - Clean pass (within budgets / thresholds)
 *   1 - Budget or policy finding failure
 *   2 - Usage error, invalid config/JSON, or missing metafile
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;
export const DEFAULT_MAX_INITIAL_GZ = 250_000;
export const DEFAULT_MAX_INITIAL_FILES = 20;
export const DEFAULT_LISTED_MIN_GZ = 20 * 1024;
export const DEFAULT_HEADROOM_PCT = 10;

export const DEFAULT_FORBIDDEN_INITIAL_DEPS = [
  'aws-amplify',
  'socket.io-client',
  'pdfjs-dist',
  'jspdf',
  'html2canvas',
  'cytoscape',
  '@sentry/*',
  'posthog-js',
  'mediabunny',
  'driver.js',
  'angular-calendar',
  'jssip',
  'monaco-editor',
  'quill',
  '@tiptap/*',
  '@tiptap',
  'xlsx',
  'leaflet',
  'mapbox-gl',
  'chart.js',
  'echarts',
  'lodash',
  'moment',
];

export const DEFAULT_ALLOWED_GLOBAL_CSS = [
  '@fontsource/',
  'normalize.css',
  'modern-normalize',
  'sanitize.css',
];

const SEVERITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
const FAIL_ON_LEVELS = new Set(['p0', 'p1', 'p2', 'p3', 'any', 'never']);

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function toPosix(filePath) {
  return String(filePath ?? '').replace(/\\/g, '/');
}

function stripLeadingDotSlash(p) {
  return toPosix(p).replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function stripBrowserPrefix(p) {
  return stripLeadingDotSlash(p).replace(/^browser\//, '');
}

function formatKb(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return 'n/a';
  return `${(bytes / 1024).toFixed(1)} kB`;
}

function formatSignedKb(delta) {
  if (delta == null || !Number.isFinite(delta)) return 'n/a';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${(delta / 1024).toFixed(1)} kB`;
}

function pctChange(before, after) {
  if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after)) {
    return null;
  }
  if (before === 0) return after === 0 ? 0 : null;
  return Number((((after - before) / before) * 100).toFixed(2));
}

export function extractPackageName(inputPath) {
  const norm = toPosix(inputPath);
  const marker = 'node_modules/';
  const idx = norm.lastIndexOf(marker);
  if (idx === -1) return null;
  const rest = norm.slice(idx + marker.length);
  if (!rest) return null;
  const parts = rest.split('/');
  if (parts[0].startsWith('@') && parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] || null;
}

export function extractPackageInstallRoot(inputPath) {
  const norm = stripLeadingDotSlash(inputPath);
  const marker = 'node_modules/';
  const idx = norm.lastIndexOf(marker);
  if (idx === -1) return null;
  const rest = norm.slice(idx + marker.length);
  const parts = rest.split('/');
  const pkg = parts[0].startsWith('@') && parts.length >= 2
    ? `${parts[0]}/${parts[1]}`
    : parts[0];
  if (!pkg) return null;
  return `${norm.slice(0, idx + marker.length)}${pkg}`;
}

export function matchesPackagePattern(pkgName, pattern) {
  if (!pkgName || !pattern) return false;
  if (pattern.endsWith('/*')) {
    const prefix = pattern.slice(0, -1); // keep trailing '/'
    return pkgName.startsWith(prefix);
  }
  if (pattern.endsWith('*')) {
    return pkgName.startsWith(pattern.slice(0, -1));
  }
  return pkgName === pattern;
}

export function parseArgs(argv) {
  const opts = {
    stats: null,
    dist: null,
    root: process.cwd(),
    config: null,
    tracePkgs: [],
    before: null,
    after: null,
    baseline: null,
    writeBaseline: false,
    headroom: DEFAULT_HEADROOM_PCT,
    forceRaise: false,
    maxInitialGz: null,
    maxInitialFiles: null,
    failOn: null,
    strict: false,
    json: false,
    help: false,
  };

  const valueFlags = new Set([
    '--stats',
    '--dist',
    '--root',
    '--config',
    '--trace-pkg',
    '--before',
    '--after',
    '--baseline',
    '--headroom',
    '--max-initial-gz',
    '--max-initial-files',
    '--fail-on',
  ]);

  const boolFlags = new Set([
    '--write-baseline',
    '--force-raise',
    '--strict',
    '--json',
    '--help',
    '-h',
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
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
      if (flag === '--write-baseline') opts.writeBaseline = true;
      else if (flag === '--force-raise') opts.forceRaise = true;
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

    if (flag === '--stats') opts.stats = val;
    else if (flag === '--dist') opts.dist = val;
    else if (flag === '--root') opts.root = val;
    else if (flag === '--config') opts.config = val;
    else if (flag === '--trace-pkg') opts.tracePkgs.push(val);
    else if (flag === '--before') opts.before = val;
    else if (flag === '--after') opts.after = val;
    else if (flag === '--baseline') opts.baseline = val;
    else if (flag === '--headroom') {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) {
        throw new UsageError(`Invalid --headroom value: ${val}`);
      }
      opts.headroom = n;
    } else if (flag === '--max-initial-gz') {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) {
        throw new UsageError(`Invalid --max-initial-gz value: ${val}`);
      }
      opts.maxInitialGz = Math.floor(n);
    } else if (flag === '--max-initial-files') {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0) {
        throw new UsageError(`Invalid --max-initial-files value: ${val}`);
      }
      opts.maxInitialFiles = Math.floor(n);
    } else if (flag === '--fail-on') {
      const lower = String(val).toLowerCase();
      if (!FAIL_ON_LEVELS.has(lower)) {
        throw new UsageError(`Invalid --fail-on level: ${val} (expected p0|p1|p2|p3|any|never)`);
      }
      opts.failOn = lower;
    }
  }

  return opts;
}

export function getHelpText() {
  return `Usage: node bundle-audit.mjs [options]

Analyze esbuild / Angular stats.json metafiles, module fan-out, retain-chains,
CJS bailouts, duplicate packages, global CSS, broken @defer splits, and budgets.

Options:
  --stats <file>            Path to esbuild metafile / stats.json (auto-discovers dist/)
  --dist <dir>              Path to built browser dist/ directory (gzip/brotli + index.html)
  --root <dir>              Repo root for angular.json and @defer source cross-checks
  --config <file>           Budget and forbidden-initial-deps JSON config
  --trace-pkg <name>        Print shortest static BFS retain-chain to <name> (repeatable)
  --before <file>           Previous bundle-audit --json report or stats.json for diff
  --after <file>            Current bundle-audit --json report or stats.json (optional with --stats)
  --baseline <file>         Shrink-only per-entry chunk budget baseline JSON
  --write-baseline          Update baseline JSON (shrink-only unless --force-raise)
  --headroom <pct>          Headroom percentage when writing baseline caps (default: 10)
  --force-raise             Allow --write-baseline to raise existing caps
  --max-initial-gz <bytes>  Hard cap on total initial JS gzip closure (default: 250000)
  --max-initial-files <n>   Threshold for initial JS module fan-out count (default: 20)
  --fail-on <level>         p0 | p1 | p2 | p3 | any | never (default: p1)
  --strict                  Fail on any budget/warning finding (same as --fail-on any)
  --json                    Emit structured JSON (schemaVersion: 1)
  --help                    Show this help message

Exit codes:
  0  Clean pass (within budgets and fail-on threshold)
  1  Budget breach, finding violation, or baseline raise refused
  2  Usage error, invalid JSON/config, or missing stats.json
`;
}

export function discoverStatsFile(rootDir, distDir = null) {
  const candidates = [];

  if (distDir) {
    const absDist = path.resolve(distDir);
    candidates.push(
      path.join(absDist, 'stats.json'),
      path.join(absDist, '..', 'stats.json'),
      path.join(absDist, 'browser', 'stats.json'),
    );
  }

  const distRoot = path.join(path.resolve(rootDir), 'dist');
  if (fs.existsSync(distRoot) && isDir(distRoot)) {
    candidates.push(path.join(distRoot, 'stats.json'));
    const level1 = safeReadDir(distRoot);
    for (const d1 of level1) {
      const p1 = path.join(distRoot, d1);
      if (!isDir(p1)) continue;
      candidates.push(path.join(p1, 'stats.json'));
      const level2 = safeReadDir(p1);
      for (const d2 of level2) {
        const p2 = path.join(p1, d2);
        if (!isDir(p2)) continue;
        candidates.push(path.join(p2, 'stats.json'));
      }
    }
  }

  for (const c of candidates) {
    if (fs.existsSync(c) && isFile(c)) {
      return c;
    }
  }
  return null;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function safeReadDir(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function resolveDistDir(distOpt, statsPath) {
  if (distOpt) {
    const abs = path.resolve(distOpt);
    if (isDir(path.join(abs, 'browser'))) return path.join(abs, 'browser');
    return abs;
  }
  if (statsPath) {
    const statsDir = path.dirname(path.resolve(statsPath));
    if (isDir(path.join(statsDir, 'browser'))) return path.join(statsDir, 'browser');
    return statsDir;
  }
  return null;
}

function readJsonFile(filePath, label) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    throw new UsageError(`Failed to read ${label} (${filePath}): ${err.message}`);
  }
}

function buildOutputIndex(outputs) {
  const byExact = new Map();
  const byStripped = new Map();
  const byNoBrowser = new Map();
  const byBase = new Map();

  for (const key of Object.keys(outputs)) {
    const posix = toPosix(key);
    const stripped = stripLeadingDotSlash(posix);
    const noBrowser = stripBrowserPrefix(posix);
    const base = path.posix.basename(posix);
    byExact.set(key, key);
    byExact.set(posix, key);
    if (!byStripped.has(stripped)) byStripped.set(stripped, key);
    if (!byNoBrowser.has(noBrowser)) byNoBrowser.set(noBrowser, key);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(key);
  }

  return function resolveOutputKey(targetPath, fromKey = null) {
    if (!targetPath) return null;
    const posix = toPosix(targetPath);
    if (byExact.has(posix)) return byExact.get(posix);
    const stripped = stripLeadingDotSlash(posix);
    if (byStripped.has(stripped)) return byStripped.get(stripped);
    const noBrowser = stripBrowserPrefix(posix);
    if (byNoBrowser.has(noBrowser)) return byNoBrowser.get(noBrowser);
    if (fromKey) {
      const joined = stripLeadingDotSlash(
        path.posix.normalize(path.posix.join(path.posix.dirname(toPosix(fromKey)), posix)),
      );
      if (byStripped.has(joined)) return byStripped.get(joined);
      const joinedNoBrowser = stripBrowserPrefix(joined);
      if (byNoBrowser.has(joinedNoBrowser)) return byNoBrowser.get(joinedNoBrowser);
    }
    const base = path.posix.basename(posix);
    const matches = byBase.get(base);
    if (matches && matches.length === 1) return matches[0];
    return null;
  };
}

export function parseModulepreloadLinks(html) {
  const preloads = [];
  const scripts = [];
  const stylesheets = [];
  if (!html || typeof html !== 'string') {
    return { preloads, scripts, stylesheets };
  }

  const cleanHref = (href) => {
    if (!href || /^(?:https?:|data:|\/\/)/i.test(href)) return null;
    return stripLeadingDotSlash(href.split(/[?#]/)[0]);
  };

  const linkRe = /<link\b([^>]*)>/gi;
  let match;
  while ((match = linkRe.exec(html)) !== null) {
    const attrs = match[1];
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase();
    const href = cleanHref(hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '');
    if (!href) continue;
    const relTokens = rel.split(/\s+/).filter(Boolean);
    if (relTokens.includes('modulepreload')) preloads.push(href);
    if (relTokens.includes('stylesheet')) stylesheets.push(href);
  }

  const scriptRe = /<script\b([^>]*)>/gi;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = match[1];
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const src = cleanHref(srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '');
    if (src) scripts.push(src);
  }

  return { preloads, scripts, stylesheets };
}

function readIndexHtmlInfo(distDir) {
  if (!distDir) return null;
  const candidates = [
    path.join(distDir, 'index.html'),
    path.join(distDir, 'browser', 'index.html'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file) && isFile(file)) {
      return parseModulepreloadLinks(fs.readFileSync(file, 'utf8'));
    }
  }
  return null;
}

function measureOutputFile(outKey, outMeta, distDir, cache) {
  if (cache.has(outKey)) return cache.get(outKey);

  let filePath = null;
  if (distDir) {
    const noBrowser = stripBrowserPrefix(outKey);
    const stripped = stripLeadingDotSlash(outKey);
    const candidates = [
      path.join(distDir, noBrowser),
      path.join(distDir, stripped),
      path.join(distDir, 'browser', noBrowser),
      path.join(distDir, path.posix.basename(noBrowser)),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && isFile(c)) {
        filePath = c;
        break;
      }
    }
  }

  let measured;
  if (filePath) {
    const buf = fs.readFileSync(filePath);
    const gzipBytes = zlib.gzipSync(buf, { level: 9 }).length;
    const brotliBytes = zlib.brotliCompressSync(buf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 },
    }).length;
    measured = {
      rawBytes: buf.length,
      gzipBytes,
      brotliBytes,
      exact: true,
    };
  } else {
    measured = {
      rawBytes: Number(outMeta?.bytes ?? 0),
      gzipBytes: null,
      brotliBytes: null,
      exact: false,
    };
  }

  cache.set(outKey, measured);
  return measured;
}

function buildStaticInputGraph(metafile) {
  const inputs = metafile?.inputs ?? {};
  const keyLookup = new Map();
  for (const k of Object.keys(inputs)) {
    const norm = stripLeadingDotSlash(k);
    keyLookup.set(k, k);
    keyLookup.set(toPosix(k), k);
    if (!keyLookup.has(norm)) keyLookup.set(norm, k);
  }

  const resolveInput = (p) => {
    if (!p) return null;
    const posix = toPosix(p);
    if (keyLookup.has(posix)) return keyLookup.get(posix);
    const norm = stripLeadingDotSlash(posix);
    if (keyLookup.has(norm)) return keyLookup.get(norm);
    return null;
  };

  const adj = new Map();
  for (const [u, info] of Object.entries(inputs)) {
    const edges = [];
    for (const imp of info?.imports ?? []) {
      if (imp.kind === 'dynamic-import' || imp.external === true) continue;
      const v = resolveInput(imp.path);
      if (v) edges.push(v);
    }
    adj.set(u, edges);
  }

  return { inputs, adj, resolveInput };
}

function defaultTargetPredicate(targetSpec) {
  if (typeof targetSpec === 'function') return targetSpec;
  const spec = toPosix(String(targetSpec ?? '')).trim();
  if (!spec) return () => false;

  return (inputPath) => {
    const norm = stripLeadingDotSlash(inputPath);
    const pkg = extractPackageName(norm);
    if (pkg && matchesPackagePattern(pkg, spec)) return true;
    const strippedSpec = stripLeadingDotSlash(spec);
    if (norm === strippedSpec) return true;
    if (strippedSpec.includes('/') && !strippedSpec.endsWith('/*')) {
      if (norm.endsWith(`/${strippedSpec}`) || norm.includes(strippedSpec)) return true;
    }
    return false;
  };
}

/**
 * Find the shortest static import path from initial entrypoints to a target package or module.
 * Stops at `dynamic-import` edges.
 */
export function findShortestRetainChain(metafile, targetSpec, options = {}) {
  if (!metafile || !metafile.inputs) return null;

  const { adj, resolveInput } = buildStaticInputGraph(metafile);
  const outputs = metafile.outputs ?? {};

  const roots = [];
  const rootSet = new Set();
  const addRoot = (candidate) => {
    const resolved = resolveInput(candidate);
    if (resolved && !rootSet.has(resolved)) {
      rootSet.add(resolved);
      roots.push(resolved);
    }
  };

  if (Array.isArray(options.initialEntryPoints) && options.initialEntryPoints.length > 0) {
    for (const ep of options.initialEntryPoints) addRoot(ep);
  } else {
    const initialOutputs = identifyInitialOutputs(metafile, null).initialJsRoots;
    for (const outKey of initialOutputs) {
      const out = outputs[outKey];
      if (out?.entryPoint) addRoot(out.entryPoint);
    }
    if (roots.length === 0) {
      for (const out of Object.values(outputs)) {
        if (out?.entryPoint && /(?:^|\/)(?:main|index|app|polyfills)\.[cm]?[jt]sx?$/i.test(toPosix(out.entryPoint))) {
          addRoot(out.entryPoint);
        }
      }
    }
  }

  if (roots.length === 0) return null;

  const predicate = defaultTargetPredicate(targetSpec);
  const restrictSet = options.restrictToInputs
    ? new Set([...options.restrictToInputs].map((p) => resolveInput(p) ?? stripLeadingDotSlash(p)))
    : null;

  const isTarget = (node) => {
    if (!predicate(node)) return false;
    if (restrictSet && !restrictSet.has(node) && !restrictSet.has(stripLeadingDotSlash(node))) {
      return false;
    }
    return true;
  };

  const visited = new Set();
  const parent = new Map();
  const queue = [];

  for (const r of roots) {
    if (isTarget(r)) return [stripLeadingDotSlash(r)];
    visited.add(r);
    queue.push(r);
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const neighbors = adj.get(curr) ?? [];
    for (const next of neighbors) {
      if (visited.has(next)) continue;
      visited.add(next);
      parent.set(next, curr);
      if (isTarget(next)) {
        const chain = [];
        let cursor = next;
        while (cursor !== undefined) {
          chain.push(stripLeadingDotSlash(cursor));
          cursor = parent.get(cursor);
        }
        chain.reverse();
        return chain;
      }
      queue.push(next);
    }
  }

  // If restricted search found nothing, retry unrestricted so callers still get a static path if present.
  if (restrictSet && options.fallbackUnrestricted !== false) {
    return findShortestRetainChain(metafile, targetSpec, {
      ...options,
      restrictToInputs: null,
    });
  }

  return null;
}

function identifyInitialOutputs(metafile, indexHtmlInfo) {
  const outputs = metafile?.outputs ?? {};
  const resolveOutputKey = buildOutputIndex(outputs);
  const jsKeys = Object.keys(outputs).filter((k) => /\.m?js$/i.test(k));
  const cssKeys = Object.keys(outputs).filter((k) => /\.css$/i.test(k));

  const dynamicTargets = new Set();
  for (const [k, out] of Object.entries(outputs)) {
    for (const imp of out?.imports ?? []) {
      if (imp.kind === 'dynamic-import') {
        const target = resolveOutputKey(imp.path, k);
        if (target) dynamicTargets.add(target);
      }
    }
  }

  const initialJsRoots = new Set();
  for (const k of jsKeys) {
    const base = path.posix.basename(toPosix(k));
    const ep = toPosix(outputs[k]?.entryPoint ?? '');
    if (
      /^(?:main|polyfills|runtime|scripts)(?:[-.][^/]*)?\.m?js$/i.test(base) ||
      /(?:^|\/)(?:main|polyfills)\.[cm]?[jt]sx?$/i.test(ep)
    ) {
      initialJsRoots.add(k);
    }
  }

  if (indexHtmlInfo) {
    for (const src of indexHtmlInfo.scripts) {
      const k = resolveOutputKey(src);
      if (k && /\.m?js$/i.test(k)) initialJsRoots.add(k);
    }
  }

  if (initialJsRoots.size === 0) {
    for (const k of jsKeys) {
      const out = outputs[k];
      if ((out?.entryPoint || out?.isEntry === true) && !dynamicTargets.has(k)) {
        initialJsRoots.add(k);
      }
    }
  }

  const initialCssRoots = new Set();
  if (indexHtmlInfo && indexHtmlInfo.stylesheets.length > 0) {
    for (const href of indexHtmlInfo.stylesheets) {
      const k = resolveOutputKey(href);
      if (k && /\.css$/i.test(k)) initialCssRoots.add(k);
    }
  }
  for (const k of cssKeys) {
    const base = path.posix.basename(toPosix(k));
    if (/^lazy-/i.test(base)) continue;
    if (/^(?:styles|main|index|app)(?:[-.][^/]*)?\.css$/i.test(base)) {
      initialCssRoots.add(k);
    }
  }

  return {
    jsKeys,
    cssKeys,
    dynamicTargets,
    initialJsRoots: [...initialJsRoots],
    initialCssRoots: [...initialCssRoots],
    resolveOutputKey,
  };
}

function computeStaticOutputClosure(startKeys, outputs, resolveOutputKey) {
  const seen = new Set();
  const queue = [...startKeys];
  let head = 0;

  while (head < queue.length) {
    const key = queue[head++];
    if (!key || seen.has(key) || !outputs[key]) continue;
    seen.add(key);
    const out = outputs[key];
    for (const imp of out?.imports ?? []) {
      if (imp.external === true) continue;
      if (imp.kind !== 'import-statement' && imp.kind !== 'require-call') continue;
      const target = resolveOutputKey(imp.path, key);
      if (target && /\.m?js$/i.test(target) && !seen.has(target)) {
        queue.push(target);
      }
    }
  }

  return seen;
}

function sumMeasurements(keys, outputs, distDir, cache) {
  let rawBytes = 0;
  let gzipBytes = 0;
  let brotliBytes = 0;
  let allExact = keys.length > 0;
  let anyExact = false;

  for (const k of keys) {
    const m = measureOutputFile(k, outputs[k], distDir, cache);
    rawBytes += m.rawBytes;
    if (m.exact) {
      anyExact = true;
      gzipBytes += m.gzipBytes;
      brotliBytes += m.brotliBytes;
    } else {
      allExact = false;
    }
  }

  return {
    rawBytes,
    gzipBytes: allExact && anyExact ? gzipBytes : null,
    brotliBytes: allExact && anyExact ? brotliBytes : null,
    compressionMeasured: allExact && anyExact,
  };
}

/**
 * Inspect `angular.json` `styles[]` for vendor/node_modules CSS missing `"inject": false`.
 * Accepts either a root directory path (string) or a parsed angular.json object.
 */
export function checkAngularJsonStyles(rootOrJson, options = {}) {
  const allowedPatterns = options.allowedGlobalCss ?? DEFAULT_ALLOWED_GLOBAL_CSS;
  let angularJson = null;

  if (typeof rootOrJson === 'string') {
    const angularJsonPath = path.join(path.resolve(rootOrJson), 'angular.json');
    if (!fs.existsSync(angularJsonPath) || !isFile(angularJsonPath)) {
      return [];
    }
    try {
      angularJson = JSON.parse(fs.readFileSync(angularJsonPath, 'utf8'));
    } catch {
      return [];
    }
  } else if (rootOrJson && typeof rootOrJson === 'object') {
    angularJson = rootOrJson;
  } else {
    return [];
  }

  const findings = [];
  const projects = angularJson.projects ?? {};
  const seen = new Set();

  for (const [projectName, project] of Object.entries(projects)) {
    const buildTarget = project?.architect?.build ?? project?.targets?.build;
    if (!buildTarget) continue;

    const projectPrefixes = [];
    for (const rawBase of [project?.sourceRoot, project?.root]) {
      if (typeof rawBase === 'string') {
        const cleaned = toPosix(rawBase).replace(/^\.\//, '').replace(/\/+$/, '');
        if (cleaned) projectPrefixes.push(`${cleaned}/`);
      }
    }

    const styleLists = [];
    if (Array.isArray(buildTarget.options?.styles)) {
      styleLists.push(buildTarget.options.styles);
    }
    for (const cfg of Object.values(buildTarget.configurations ?? {})) {
      if (Array.isArray(cfg?.styles)) styleLists.push(cfg.styles);
    }

    for (const styles of styleLists) {
      for (const entry of styles) {
        const input = typeof entry === 'string' ? entry : entry?.input;
        const inject = typeof entry === 'string' ? true : entry?.inject !== false;
        if (!input || !inject) continue;
        const normInput = toPosix(input).replace(/^\.\//, '');
        const hasNodeModules = normInput.includes('node_modules/');
        const isFirstPartyWorkspacePath =
          !hasNodeModules &&
          (normInput.startsWith('src/') ||
            normInput.startsWith('projects/') ||
            normInput.startsWith('apps/') ||
            normInput.startsWith('libs/') ||
            normInput.includes('/src/') ||
            projectPrefixes.some((prefix) => normInput.startsWith(prefix)));
        const isVendor =
          hasNodeModules ||
          (!isFirstPartyWorkspacePath &&
            /^~?[a-z@][^/]*\/.+\.(?:css|scss|sass|less)$/i.test(normInput));
        if (!isVendor) continue;

        const isAllowed = allowedPatterns.some((pat) => normInput.includes(pat));
        if (isAllowed) continue;

        const dedupeKey = `${projectName}::${normInput}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        findings.push({
          rule: 'non-lazy-global-css',
          severity: 'P2',
          project: projectName,
          entry: normInput,
          message: `Vendor stylesheet "${normInput}" in angular.json is eagerly injected; set "inject": false and load lazily on demand.`,
        });
      }
    }
  }

  return findings;
}

function walkFiles(dir, predicate, out = []) {
  if (!dir || !fs.existsSync(dir) || !isDir(dir)) return out;
  const entries = safeReadDir(dir);
  for (const name of entries) {
    if (name === 'node_modules' || name === 'dist' || name === '.git' || name === '.angular') {
      continue;
    }
    const full = path.join(dir, name);
    if (isDir(full)) {
      walkFiles(full, predicate, out);
    } else if (predicate(full, name)) {
      out.push(full);
    }
  }
  return out;
}

function skipTsStringOrComment(src, idx) {
  const ch = src[idx];
  const next = src[idx + 1];
  if (ch === '/' && next === '/') {
    let i = idx + 2;
    while (i < src.length && src[i] !== '\n') i += 1;
    return i;
  }
  if (ch === '/' && next === '*') {
    const end = src.indexOf('*/', idx + 2);
    return end === -1 ? src.length : end + 2;
  }
  if (ch === "'" || ch === '"') {
    let i = idx + 1;
    while (i < src.length) {
      if (src[i] === '\\') {
        i += 2;
        continue;
      }
      if (src[i] === ch) return i + 1;
      i += 1;
    }
    return src.length;
  }
  if (ch === '`') {
    let i = idx + 1;
    while (i < src.length) {
      if (src[i] === '\\') {
        i += 2;
        continue;
      }
      if (src[i] === '$' && src[i + 1] === '{') {
        const closeBrace = findMatchingClose(src, i + 1, '{', '}');
        if (closeBrace === -1) return src.length;
        i = closeBrace + 1;
        continue;
      }
      if (src[i] === '`') return i + 1;
      i += 1;
    }
    return src.length;
  }
  return -1;
}

function findMatchingClose(src, openIdx, openCh, closeCh) {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const skipped = skipTsStringOrComment(src, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    const ch = src[i];
    if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function skipWsAndComments(src, idx) {
  let i = idx;
  while (i < src.length) {
    if (/\s/.test(src[i])) {
      i += 1;
      continue;
    }
    if ((src[i] === '/' && src[i + 1] === '/') || (src[i] === '/' && src[i + 1] === '*')) {
      i = skipTsStringOrComment(src, i);
      continue;
    }
    break;
  }
  return i;
}

function readSimpleStringLiteral(src, idx) {
  const quote = src[idx];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let out = '';
  let i = idx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      out += src[i + 1];
      i += 2;
      continue;
    }
    if (quote === '`' && ch === '$' && src[i + 1] === '{') return null;
    if (ch === quote) return out;
    out += ch;
    i += 1;
  }
  return null;
}

function extractTopLevelStringProp(objBody, propName) {
  const isIdent = (c) => Boolean(c && /[A-Za-z0-9_$]/.test(c));
  let braceDepth = 0;
  let bracketDepth = 0;
  let parenDepth = 0;
  let atPropStart = true;
  let i = 0;

  while (i < objBody.length) {
    const skipped = skipTsStringOrComment(objBody, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    const ch = objBody[i];
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }

    if (braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
      if (ch === ',') {
        atPropStart = true;
        i += 1;
        continue;
      }
      if (
        atPropStart &&
        objBody.startsWith(propName, i) &&
        !isIdent(objBody[i - 1]) &&
        !isIdent(objBody[i + propName.length])
      ) {
        const colonIdx = skipWsAndComments(objBody, i + propName.length);
        if (objBody[colonIdx] === ':' && objBody[colonIdx + 1] !== ':') {
          const valIdx = skipWsAndComments(objBody, colonIdx + 1);
          const lit = readSimpleStringLiteral(objBody, valIdx);
          if (lit !== null) return lit;
          atPropStart = false;
          i = valIdx;
          continue;
        }
      }
      if (ch === ':') {
        atPropStart = false;
      }
    }
    i += 1;
  }
  return null;
}

function extractComponentMetadataList(content) {
  const results = [];
  let i = 0;
  while (i < content.length) {
    const skipped = skipTsStringOrComment(content, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    if (
      content[i] === '@' &&
      content.startsWith('@Component', i) &&
      !/[A-Za-z0-9_$]/.test(content[i + 10] ?? '')
    ) {
      const parenOpen = skipWsAndComments(content, i + 10);
      if (content[parenOpen] !== '(') {
        i += 10;
        continue;
      }
      const parenClose = findMatchingClose(content, parenOpen, '(', ')');
      if (parenClose === -1) break;
      const objOpen = skipWsAndComments(content, parenOpen + 1);
      if (objOpen < parenClose && content[objOpen] === '{') {
        const objClose = findMatchingClose(content, objOpen, '{', '}');
        if (objClose !== -1 && objClose < parenClose) {
          const objBody = content.slice(objOpen + 1, objClose);
          const selector = extractTopLevelStringProp(objBody, 'selector');
          const templateUrl = extractTopLevelStringProp(objBody, 'templateUrl');
          const classMatch = /\bexport\s+(?:abstract\s+)?class\s+(\w+)/.exec(
            content.slice(parenClose + 1),
          );
          results.push({
            selector,
            templateUrl,
            className: classMatch ? classMatch[1] : null,
          });
        }
      }
      i = parenClose + 1;
      continue;
    }
    i += 1;
  }
  return results;
}

function extractDeferBlockBodies(html) {
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, '');
  const bodies = [];
  const ranges = [];
  const deferRe = /@defer\b/g;
  let match;
  while ((match = deferRe.exec(cleaned)) !== null) {
    let idx = match.index + match[0].length;
    // Skip optional whitespace and trigger parens `(...)`
    while (idx < cleaned.length && /\s/.test(cleaned[idx])) idx += 1;
    if (cleaned[idx] === '(') {
      let depth = 0;
      while (idx < cleaned.length) {
        const ch = cleaned[idx];
        if (ch === "'" || ch === '"') {
          idx += 1;
          while (idx < cleaned.length && cleaned[idx] !== ch) {
            if (cleaned[idx] === '\\') idx += 1;
            idx += 1;
          }
        } else if (ch === '(') {
          depth += 1;
        } else if (ch === ')') {
          depth -= 1;
          if (depth === 0) {
            idx += 1;
            break;
          }
        }
        idx += 1;
      }
      while (idx < cleaned.length && /\s/.test(cleaned[idx])) idx += 1;
    }
    if (cleaned[idx] !== '{') continue;
    let depth = 0;
    const start = idx + 1;
    while (idx < cleaned.length) {
      if (cleaned[idx] === '{') depth += 1;
      else if (cleaned[idx] === '}') {
        depth -= 1;
        if (depth === 0) {
          bodies.push(cleaned.slice(start, idx));
          ranges.push([match.index, idx + 1]);
          break;
        }
      }
      idx += 1;
    }
  }
  let outside = '';
  let cursor = 0;
  for (const [rStart, rEnd] of ranges) {
    if (rStart > cursor) outside += cleaned.slice(cursor, rStart);
    if (rEnd > cursor) cursor = rEnd;
  }
  if (cursor < cleaned.length) outside += cleaned.slice(cursor);
  return { bodies, outside };
}

export function checkBrokenDeferSplits(rootDir, metafile, initialInputPaths, initialEntryPoints) {
  if (!rootDir) return [];
  const absRoot = path.resolve(rootDir);
  const srcDir = path.join(absRoot, 'src');
  if (!fs.existsSync(srcDir) || !isDir(srcDir)) return [];

  // Map component selectors -> { className, file } and templateUrl -> host TS file
  const selectorMap = new Map();
  const templateToHost = new Map();
  const tsFiles = walkFiles(srcDir, (_, name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'));
  for (const file of tsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    if (!content.includes('@Component')) continue;
    const relFile = stripLeadingDotSlash(toPosix(path.relative(absRoot, file)));
    const components = extractComponentMetadataList(content);
    for (const meta of components) {
      if (meta.templateUrl) {
        const resolvedTpl = path.resolve(path.dirname(file), meta.templateUrl);
        const relTpl = stripLeadingDotSlash(toPosix(path.relative(absRoot, resolvedTpl)));
        templateToHost.set(relTpl, relFile);
      }
      if (!meta.selector) continue;
      const className = meta.className || path.basename(file, '.ts');
      for (const rawSel of meta.selector.split(',')) {
        const tag = rawSel.trim();
        if (/^[a-z][a-z0-9-]*$/i.test(tag)) {
          selectorMap.set(tag.toLowerCase(), { className, file: relFile, selector: tag });
        }
      }
    }
  }

  if (selectorMap.size === 0) return [];

  const normalizedInitialInputs = new Set(
    [...initialInputPaths].map((p) => stripLeadingDotSlash(toPosix(p))),
  );

  const isInInitial = (compRelFile) => {
    if (normalizedInitialInputs.has(compRelFile)) return true;
    for (const inp of normalizedInitialInputs) {
      if (inp.endsWith(`/${compRelFile}`)) return true;
    }
    return false;
  };

  const { inputs, adj, resolveInput } = buildStaticInputGraph(metafile);
  const inputKeys = Object.keys(inputs);
  const resolveRelInput = (relFile) => {
    if (!relFile) return null;
    const direct = resolveInput(relFile);
    if (direct) return direct;
    const suffix = `/${relFile}`;
    for (const k of inputKeys) {
      if (stripLeadingDotSlash(toPosix(k)).endsWith(suffix)) return k;
    }
    return null;
  };

  const dynamicallyImportedInputs = new Set();
  for (const info of Object.values(inputs)) {
    for (const imp of info?.imports ?? []) {
      if (imp.kind !== 'dynamic-import' || imp.external === true) continue;
      const target = resolveInput(imp.path);
      if (target) dynamicallyImportedInputs.add(target);
    }
  }

  const isStaticallyRetainedBy = (sourceKey, targetKey) => {
    if (!sourceKey || !targetKey) return false;
    if (sourceKey === targetKey) return true;
    const visited = new Set([sourceKey]);
    const queue = [sourceKey];
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      for (const next of adj.get(curr) ?? []) {
        if (next === targetKey) return true;
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
      }
    }
    return false;
  };

  const findings = [];
  const reported = new Set();
  const htmlFiles = walkFiles(srcDir, (_, name) => name.endsWith('.html'));

  for (const htmlFile of htmlFiles) {
    const content = fs.readFileSync(htmlFile, 'utf8');
    if (!content.includes('@defer')) continue;
    const relTemplate = stripLeadingDotSlash(toPosix(path.relative(absRoot, htmlFile)));
    const hostRelFile =
      templateToHost.get(relTemplate) ??
      (relTemplate.endsWith('.html') ? `${relTemplate.slice(0, -5)}.ts` : null);
    const hostInputKey = resolveRelInput(hostRelFile);

    const { bodies, outside } = extractDeferBlockBodies(content);
    const outsideTags = new Set();
    const outTagRe = /<([a-z][a-z0-9]*-[a-z0-9-]*)\b/gi;
    let om;
    while ((om = outTagRe.exec(outside)) !== null) {
      outsideTags.add(om[1].toLowerCase());
    }

    for (const body of bodies) {
      const tagRe = /<([a-z][a-z0-9]*-[a-z0-9-]*)\b/gi;
      let m;
      while ((m = tagRe.exec(body)) !== null) {
        const tag = m[1].toLowerCase();
        const comp = selectorMap.get(tag);
        if (!comp || reported.has(comp.file)) continue;
        if (!isInInitial(comp.file)) continue;
        if (outsideTags.has(tag)) continue;

        const compInputKey = resolveRelInput(comp.file);
        if (hostInputKey && compInputKey) {
          if (!isStaticallyRetainedBy(hostInputKey, compInputKey)) continue;
        } else if (compInputKey && dynamicallyImportedInputs.has(compInputKey)) {
          continue;
        }

        reported.add(comp.file);
        const retainChain = findShortestRetainChain(metafile, comp.file, {
          initialEntryPoints,
          restrictToInputs: initialInputPaths,
        });
        findings.push({
          rule: 'broken-defer-split',
          severity: 'P1',
          component: comp.className,
          selector: comp.selector,
          file: comp.file,
          template: relTemplate,
          retainChain: retainChain ?? [],
          message: `Component "${comp.className}" (<${comp.selector}>) is inside @defer in ${relTemplate} but still appears in initial bundle outputs (likely static TS reference).`,
        });
      }
    }
  }

  return findings;
}

/**
 * Pure core bundle analysis engine.
 */
export function analyzeBundle(metafile, options = {}) {
  if (!metafile || typeof metafile !== 'object' || !metafile.outputs) {
    throw new UsageError('Invalid esbuild metafile: missing "outputs" object');
  }

  const outputs = metafile.outputs;
  const inputsMeta = metafile.inputs ?? {};
  const distDir = options.distDir ? path.resolve(options.distDir) : null;
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : null;
  const maxInitialGz = options.maxInitialGz ?? DEFAULT_MAX_INITIAL_GZ;
  const maxInitialFiles = options.maxInitialFiles ?? DEFAULT_MAX_INITIAL_FILES;
  const forbiddenDeps = options.forbiddenInitialDeps ?? DEFAULT_FORBIDDEN_INITIAL_DEPS;
  const tracePkgs = options.tracePkgs ?? [];
  const allowedGlobalCss = options.allowedGlobalCss ?? DEFAULT_ALLOWED_GLOBAL_CSS;

  const indexHtmlInfo = options.indexHtml != null
    ? parseModulepreloadLinks(options.indexHtml)
    : readIndexHtmlInfo(distDir);

  const {
    jsKeys,
    dynamicTargets,
    initialJsRoots,
    initialCssRoots,
    resolveOutputKey,
  } = identifyInitialOutputs(metafile, indexHtmlInfo);

  const initialJsSet = computeStaticOutputClosure(initialJsRoots, outputs, resolveOutputKey);
  const measureCache = new Map();

  // Compute initial JS and CSS totals
  const initialJsKeys = [...initialJsSet];
  const initialJsTotals = sumMeasurements(initialJsKeys, outputs, distDir, measureCache);

  const initialCssTotals = sumMeasurements(initialCssRoots, outputs, distDir, measureCache);

  // Modulepreload coverage
  let modulepreloaded = null;
  let unpreloadedInitialFiles = null;
  if (indexHtmlInfo) {
    const preloadedSet = new Set();
    for (const href of indexHtmlInfo.preloads) {
      const k = resolveOutputKey(href);
      if (k && initialJsSet.has(k)) preloadedSet.add(k);
    }
    // Also count scripts loaded directly via <script src> as already discovered by HTML
    for (const src of indexHtmlInfo.scripts) {
      const k = resolveOutputKey(src);
      if (k && initialJsSet.has(k)) preloadedSet.add(k);
    }
    modulepreloaded = indexHtmlInfo.preloads.length;
    unpreloadedInitialFiles = Math.max(0, initialJsKeys.length - preloadedSet.size);
  }

  // Initial entrypoints for BFS retain-chain
  const initialEntryPoints = [];
  for (const k of initialJsRoots) {
    if (outputs[k]?.entryPoint) initialEntryPoints.push(outputs[k].entryPoint);
  }

  // Collect package & CJS attribution inside initial JS outputs
  const initialInputPaths = new Set();
  const pkgStats = new Map();
  const cjsStats = new Map();

  for (const outKey of initialJsKeys) {
    const out = outputs[outKey];
    const measured = measureOutputFile(outKey, out, distDir, measureCache);
    const chunkInputs = out?.inputs ?? {};
    const totalInputBytes = Object.values(chunkInputs).reduce(
      (sum, entry) => sum + Number(entry?.bytesInOutput ?? 0),
      0,
    );
    const gzipRatio = measured.exact && totalInputBytes > 0
      ? measured.gzipBytes / totalInputBytes
      : null;

    for (const [inPath, inInfo] of Object.entries(chunkInputs)) {
      const bytesInOutput = Number(inInfo?.bytesInOutput ?? 0);
      if (bytesInOutput <= 0) continue;
      initialInputPaths.add(inPath);

      const metaIn = inputsMeta[inPath];
      const format = metaIn?.format ?? 'esm';
      const pkgName = extractPackageName(inPath);

      if (pkgName) {
        let entry = pkgStats.get(pkgName);
        if (!entry) {
          entry = {
            package: pkgName,
            rawBytes: 0,
            gzipEstBytes: gzipRatio != null ? 0 : null,
            format: 'esm',
          };
          pkgStats.set(pkgName, entry);
        }
        entry.rawBytes += bytesInOutput;
        if (gzipRatio != null && entry.gzipEstBytes != null) {
          entry.gzipEstBytes += bytesInOutput * gzipRatio;
        } else if (gzipRatio == null) {
          entry.gzipEstBytes = null;
        }
        if (format === 'cjs') entry.format = 'cjs';
      }

      if (format === 'cjs') {
        const cjsKey = pkgName ?? stripLeadingDotSlash(toPosix(inPath));
        let cEntry = cjsStats.get(cjsKey);
        if (!cEntry) {
          cEntry = { package: cjsKey, bytesInInitial: 0, filesCount: 0, isPackage: Boolean(pkgName) };
          cjsStats.set(cjsKey, cEntry);
        }
        cEntry.bytesInInitial += bytesInOutput;
        cEntry.filesCount += 1;
      }
    }
  }

  // Top 15 heaviest packages in initial closure with shortest BFS retain-chain
  const sortedPackages = [...pkgStats.values()].sort((a, b) => b.rawBytes - a.rawBytes);
  const topPackages = sortedPackages.slice(0, 15).map((p) => {
    const retainChain = findShortestRetainChain(metafile, p.package, {
      initialEntryPoints,
      restrictToInputs: initialInputPaths,
    });
    return {
      package: p.package,
      rawBytes: p.rawBytes,
      gzipEstBytes: p.gzipEstBytes != null ? Math.round(p.gzipEstBytes) : null,
      format: p.format,
      retainChain: retainChain ?? [],
    };
  });

  // Compute lazy chunk closures
  const lazyChunks = [];
  for (const key of jsKeys) {
    if (initialJsSet.has(key)) continue;
    const out = outputs[key];
    if (!out?.entryPoint && !dynamicTargets.has(key)) continue;

    const closure = computeStaticOutputClosure([key], outputs, resolveOutputKey);
    for (const initKey of initialJsSet) closure.delete(initKey);
    const closureKeys = [...closure];
    const totals = sumMeasurements(closureKeys, outputs, distDir, measureCache);
    const own = measureOutputFile(key, out, distDir, measureCache);

    const entryLabel = out?.entryPoint
      ? stripLeadingDotSlash(toPosix(out.entryPoint))
      : stripBrowserPrefix(key);

    lazyChunks.push({
      entry: entryLabel,
      output: stripBrowserPrefix(key),
      closureFiles: closureKeys.length,
      ownRawBytes: own.rawBytes,
      ownGzipBytes: own.gzipBytes,
      rawBytes: totals.rawBytes,
      gzipBytes: totals.gzipBytes,
      brotliBytes: totals.brotliBytes,
    });
  }

  lazyChunks.sort((a, b) => (b.gzipBytes ?? b.rawBytes) - (a.gzipBytes ?? a.rawBytes));

  // Findings collection
  const findings = [];

  // 1. Initial budget cap
  const measuredInitialGz = initialJsTotals.gzipBytes;
  if (maxInitialGz != null && measuredInitialGz != null && measuredInitialGz > maxInitialGz) {
    findings.push({
      rule: 'initial-budget-exceeded',
      severity: 'P0',
      actualBytes: measuredInitialGz,
      maxBytes: maxInitialGz,
      message: `Initial JS gzip closure (${formatKb(measuredInitialGz)}) exceeds cap (${formatKb(maxInitialGz)}).`,
    });
  }

  // 2. Initial module fan-out
  if (initialJsKeys.length > maxInitialFiles) {
    findings.push({
      rule: 'initial-module-fanout',
      severity: 'P1',
      files: initialJsKeys.length,
      modulepreloaded,
      unpreloadedInitialFiles,
      threshold: maxInitialFiles,
      message: `Initial JS closure spans ${initialJsKeys.length} files (threshold: ${maxInitialFiles}${modulepreloaded != null ? `, modulepreload tags: ${modulepreloaded}` : ''}).`,
    });
  }

  // 3. Forbidden initial dependencies
  const reportedForbidden = new Set();
  for (const pkg of sortedPackages) {
    const matchedPattern = forbiddenDeps.find((pat) => matchesPackagePattern(pkg.package, pat));
    if (!matchedPattern || reportedForbidden.has(pkg.package)) continue;
    reportedForbidden.add(pkg.package);
    const retainChain = findShortestRetainChain(metafile, pkg.package, {
      initialEntryPoints,
      restrictToInputs: initialInputPaths,
    });
    findings.push({
      rule: 'forbidden-initial-dep',
      severity: 'P0',
      package: pkg.package,
      pattern: matchedPattern,
      bytesInInitial: pkg.rawBytes,
      gzipEstBytes: pkg.gzipEstBytes != null ? Math.round(pkg.gzipEstBytes) : null,
      retainChain: retainChain ?? [],
      message: `Forbidden heavy dependency "${pkg.package}" (${formatKb(pkg.rawBytes)} raw) is retained in the initial bundle.`,
    });
  }

  // 4. CommonJS bailouts in initial closure
  const sortedCjs = [...cjsStats.values()].sort((a, b) => b.bytesInInitial - a.bytesInInitial);
  for (const cjs of sortedCjs) {
    const retainChain = findShortestRetainChain(metafile, cjs.package, {
      initialEntryPoints,
      restrictToInputs: initialInputPaths,
    });
    findings.push({
      rule: 'cjs-in-initial',
      severity: 'P1',
      package: cjs.package,
      bytesInInitial: cjs.bytesInInitial,
      filesCount: cjs.filesCount,
      retainChain: retainChain ?? [],
      message: `CommonJS module "${cjs.package}" (${formatKb(cjs.bytesInInitial)} raw) disables tree-shaking in the initial bundle.`,
    });
  }

  // 5. Duplicate packages across all outputs
  const copyMap = new Map();
  for (const out of Object.values(outputs)) {
    for (const [inPath, inInfo] of Object.entries(out?.inputs ?? {})) {
      const bytesInOutput = Number(inInfo?.bytesInOutput ?? 0);
      if (bytesInOutput <= 0) continue;
      const pkgName = extractPackageName(inPath);
      const installRoot = extractPackageInstallRoot(inPath);
      if (!pkgName || !installRoot) continue;
      if (!copyMap.has(pkgName)) copyMap.set(pkgName, new Map());
      const roots = copyMap.get(pkgName);
      roots.set(installRoot, (roots.get(installRoot) ?? 0) + bytesInOutput);
    }
  }

  for (const [pkgName, rootsMap] of copyMap.entries()) {
    if (rootsMap.size < 2) continue;
    const copies = [...rootsMap.entries()]
      .map(([installRoot, bytes]) => ({ installRoot, bytes }))
      .sort((a, b) => b.bytes - a.bytes);
    const totalBytes = copies.reduce((sum, c) => sum + c.bytes, 0);
    const wastedBytes = totalBytes - copies[0].bytes;
    findings.push({
      rule: 'duplicate-package',
      severity: 'P2',
      package: pkgName,
      copyCount: copies.length,
      copies,
      totalBytes,
      wastedBytes,
      message: `Package "${pkgName}" is bundled from ${copies.length} distinct node_modules locations (${formatKb(wastedBytes)} duplicated raw bytes).`,
    });
  }

  // 6. Non-lazy global CSS in angular.json
  const cssTarget = options.angularJson ?? rootDir;
  if (cssTarget) {
    const cssFindings = checkAngularJsonStyles(cssTarget, { allowedGlobalCss });
    findings.push(...cssFindings);
  }

  // 7. Broken @defer split check
  if (rootDir) {
    const deferFindings = checkBrokenDeferSplits(
      rootDir,
      metafile,
      initialInputPaths,
      initialEntryPoints,
    );
    findings.push(...deferFindings);
  }

  // 8. Explicitly traced packages (--trace-pkg)
  const tracedPackages = tracePkgs.map((query) => {
    const matchedPkg = sortedPackages.find(
      (p) => matchesPackagePattern(p.package, query) || p.package === query,
    );
    const inInitialChain = findShortestRetainChain(metafile, query, {
      initialEntryPoints,
      restrictToInputs: initialInputPaths,
      fallbackUnrestricted: false,
    });
    const anyChain = inInitialChain ?? findShortestRetainChain(metafile, query, {
      initialEntryPoints,
    });
    return {
      query,
      foundInInitial: Boolean(matchedPkg || inInitialChain),
      bytesInInitial: matchedPkg?.rawBytes ?? 0,
      retainChain: anyChain ?? [],
    };
  });

  // Sort findings by severity (P0 -> P3) then rule
  findings.sort((a, b) => {
    const sa = SEVERITY_RANK[a.severity] ?? 9;
    const sb = SEVERITY_RANK[b.severity] ?? 9;
    if (sa !== sb) return sa - sb;
    return String(a.rule).localeCompare(String(b.rule));
  });

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: 'bundle-audit',
    statsFile: options.statsFile ? toPosix(options.statsFile) : null,
    initial: {
      js: {
        files: initialJsKeys.length,
        modulepreloaded,
        unpreloadedInitialFiles,
        rawBytes: initialJsTotals.rawBytes,
        gzipBytes: initialJsTotals.gzipBytes,
        brotliBytes: initialJsTotals.brotliBytes,
        compressionMeasured: initialJsTotals.compressionMeasured,
      },
      css: {
        files: initialCssRoots.length,
        rawBytes: initialCssTotals.rawBytes,
        gzipBytes: initialCssTotals.gzipBytes,
        brotliBytes: initialCssTotals.brotliBytes,
        compressionMeasured: initialCssTotals.compressionMeasured,
      },
      topPackages,
    },
    lazyChunks,
    tracedPackages,
    findings,
    diff: null,
  };
}

/**
 * Evaluate or write shrink-only chunk budget baselines.
 */
export function applyBaseline(report, baselineData, options = {}) {
  const writeBaseline = Boolean(options.writeBaseline);
  const forceRaise = Boolean(options.forceRaise);
  const headroomPct = options.headroom ?? DEFAULT_HEADROOM_PCT;
  const listedMinGz = options.listedMinGz ?? DEFAULT_LISTED_MIN_GZ;
  const mult = 1 + headroomPct / 100;

  const metricOf = (obj) => obj.gzipBytes ?? obj.rawBytes;
  const initialActual = metricOf(report.initial.js);
  const initialFiles = report.initial.js.files;

  if (writeBaseline) {
    const existing = baselineData ?? null;
    const refused = [];

    const resolveCap = (label, actual, oldCap) => {
      const candidate = Math.ceil(actual * mult);
      if (oldCap == null) return candidate;
      if (actual > oldCap && !forceRaise) {
        refused.push({
          entry: label,
          actualBytes: actual,
          existingCap: oldCap,
          proposedCap: candidate,
        });
        return oldCap;
      }
      if (forceRaise) return candidate;
      return Math.min(oldCap, candidate);
    };

    const nextInitialMax = resolveCap('initial', initialActual, existing?.initial?.maxGzip ?? null);
    let nextInitialFiles = existing?.initial?.maxFiles ?? null;
    if (nextInitialFiles != null) {
      if (initialFiles > nextInitialFiles && !forceRaise) {
        refused.push({
          entry: 'initial.files',
          actualFiles: initialFiles,
          existingCap: nextInitialFiles,
          proposedCap: initialFiles,
        });
      } else {
        nextInitialFiles = forceRaise ? initialFiles : Math.min(nextInitialFiles, initialFiles);
      }
    }

    const nextRoutes = {};
    const existingRoutes = existing?.routes ?? {};
    const existingUnlistedCap = existing?.unlisted?.maxGzip ?? null;
    const listedSet = new Set();
    for (const chunk of report.lazyChunks) {
      const actual = metricOf(chunk);
      const oldCap = existingRoutes[chunk.entry]?.maxGzip ?? null;
      if (actual >= listedMinGz || oldCap != null) {
        listedSet.add(chunk.entry);
        const effectiveCap = oldCap != null ? oldCap : existingUnlistedCap;
        nextRoutes[chunk.entry] = {
          maxGzip: resolveCap(chunk.entry, actual, effectiveCap),
        };
      }
    }

    const unlistedValues = report.lazyChunks
      .filter((c) => !listedSet.has(c.entry))
      .map((c) => metricOf(c));
    const nextUnlistedMax =
      unlistedValues.length > 0
        ? resolveCap('unlisted', Math.max(...unlistedValues), existing?.unlisted?.maxGzip ?? null)
        : (existing?.unlisted?.maxGzip ?? listedMinGz);

    const nextBaseline = {
      schemaVersion: SCHEMA_VERSION,
      headroomPct,
      initial: nextInitialFiles != null
        ? { maxGzip: nextInitialMax, maxFiles: nextInitialFiles }
        : { maxGzip: nextInitialMax },
      routes: nextRoutes,
      unlisted: { maxGzip: nextUnlistedMax },
    };

    return {
      mode: 'write',
      refused,
      nextBaseline,
      findings: refused.map((r) => ({
        rule: 'baseline-raise-refused',
        severity: 'P0',
        ...r,
        message: `Refusing to raise baseline cap for "${r.entry}" without --force-raise.`,
      })),
    };
  }

  // Check mode
  const findings = [];
  const staleEntries = [];
  if (!baselineData) return { mode: 'check', findings, staleEntries };

  const initCap = baselineData.initial?.maxGzip;
  if (initCap != null && initialActual > initCap) {
    findings.push({
      rule: 'baseline-initial-exceeded',
      severity: 'P0',
      actualBytes: initialActual,
      maxBytes: initCap,
      message: `Initial JS closure (${formatKb(initialActual)}) exceeds baseline cap (${formatKb(initCap)}).`,
    });
  }

  const filesCap = baselineData.initial?.maxFiles;
  if (filesCap != null && initialFiles > filesCap) {
    findings.push({
      rule: 'baseline-initial-files-exceeded',
      severity: 'P1',
      actualFiles: initialFiles,
      maxFiles: filesCap,
      message: `Initial JS file count (${initialFiles}) exceeds baseline cap (${filesCap}).`,
    });
  }

  const routeCaps = baselineData.routes ?? {};
  const unlistedCap = baselineData.unlisted?.maxGzip ?? null;
  const seenRoutes = new Set();

  for (const chunk of report.lazyChunks) {
    seenRoutes.add(chunk.entry);
    const actual = metricOf(chunk);
    const hasSpecific = Object.prototype.hasOwnProperty.call(routeCaps, chunk.entry);
    const cap = hasSpecific ? routeCaps[chunk.entry]?.maxGzip : unlistedCap;
    if (cap != null && actual > cap) {
      findings.push({
        rule: 'chunk-budget-exceeded',
        severity: 'P1',
        entry: chunk.entry,
        output: chunk.output,
        actualBytes: actual,
        maxBytes: cap,
        unlisted: !hasSpecific,
        message: `Lazy entry "${chunk.entry}" (${formatKb(actual)}) exceeds ${hasSpecific ? 'baseline' : 'unlisted'} cap (${formatKb(cap)}).`,
      });
    }
  }

  for (const listedEntry of Object.keys(routeCaps)) {
    if (!seenRoutes.has(listedEntry)) {
      staleEntries.push(listedEntry);
    }
  }

  return { mode: 'check', findings, staleEntries };
}

function coerceBundleReport(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw new UsageError('Expected a bundle-audit report or esbuild stats.json object');
  }
  if (input.initial?.js && Array.isArray(input.lazyChunks)) {
    return input;
  }
  if (input.outputs && typeof input.outputs === 'object') {
    return analyzeBundle(input, options);
  }
  throw new UsageError('Unrecognized JSON format: expected bundle-audit report or esbuild stats.json');
}

/**
 * Compare two bundle reports (or raw esbuild stats.json metafiles).
 */
export function diffBundleReports(beforeInput, afterInput, options = {}) {
  const before = coerceBundleReport(beforeInput, options.beforeOptions ?? {});
  const after = coerceBundleReport(afterInput, options.afterOptions ?? {});

  const bJs = before.initial.js;
  const aJs = after.initial.js;
  const bCss = before.initial.css;
  const aCss = after.initial.css;

  const deltaOrNull = (bVal, aVal) => (bVal != null && aVal != null ? aVal - bVal : null);

  const initialJs = {
    beforeRaw: bJs.rawBytes,
    afterRaw: aJs.rawBytes,
    deltaRaw: aJs.rawBytes - bJs.rawBytes,
    deltaRawPct: pctChange(bJs.rawBytes, aJs.rawBytes),
    beforeGzip: bJs.gzipBytes,
    afterGzip: aJs.gzipBytes,
    deltaGzip: deltaOrNull(bJs.gzipBytes, aJs.gzipBytes),
    deltaGzipPct: pctChange(bJs.gzipBytes, aJs.gzipBytes),
    beforeBrotli: bJs.brotliBytes,
    afterBrotli: aJs.brotliBytes,
    deltaBrotli: deltaOrNull(bJs.brotliBytes, aJs.brotliBytes),
    deltaBrotliPct: pctChange(bJs.brotliBytes, aJs.brotliBytes),
    beforeFiles: bJs.files,
    afterFiles: aJs.files,
    deltaFiles: aJs.files - bJs.files,
  };

  const initialCss = {
    beforeRaw: bCss.rawBytes,
    afterRaw: aCss.rawBytes,
    deltaRaw: aCss.rawBytes - bCss.rawBytes,
    beforeGzip: bCss.gzipBytes,
    afterGzip: aCss.gzipBytes,
    deltaGzip: deltaOrNull(bCss.gzipBytes, aCss.gzipBytes),
  };

  const bPkgMap = new Map((before.initial.topPackages ?? []).map((p) => [p.package, p.rawBytes]));
  const aPkgMap = new Map((after.initial.topPackages ?? []).map((p) => [p.package, p.rawBytes]));
  const allPkgs = new Set([...bPkgMap.keys(), ...aPkgMap.keys()]);
  const changedPackages = [];
  for (const pkg of allPkgs) {
    const beforeRaw = bPkgMap.get(pkg) ?? 0;
    const afterRaw = aPkgMap.get(pkg) ?? 0;
    const deltaRaw = afterRaw - beforeRaw;
    if (deltaRaw === 0) continue;
    changedPackages.push({
      package: pkg,
      beforeRaw,
      afterRaw,
      deltaRaw,
      deltaPct: pctChange(beforeRaw, afterRaw),
    });
  }
  changedPackages.sort((a, b) => Math.abs(b.deltaRaw) - Math.abs(a.deltaRaw));

  const bLazyMap = new Map((before.lazyChunks ?? []).map((c) => [c.entry, c]));
  const aLazyMap = new Map((after.lazyChunks ?? []).map((c) => [c.entry, c]));
  const addedLazyChunks = [];
  const removedLazyChunks = [];
  const changedLazyChunks = [];

  for (const [entry, aChunk] of aLazyMap.entries()) {
    if (!bLazyMap.has(entry)) {
      addedLazyChunks.push({ entry, rawBytes: aChunk.rawBytes, gzipBytes: aChunk.gzipBytes });
    } else {
      const bChunk = bLazyMap.get(entry);
      const deltaRaw = aChunk.rawBytes - bChunk.rawBytes;
      const deltaGzip = deltaOrNull(bChunk.gzipBytes, aChunk.gzipBytes);
      if (deltaRaw !== 0 || (deltaGzip != null && deltaGzip !== 0)) {
        changedLazyChunks.push({
          entry,
          beforeRaw: bChunk.rawBytes,
          afterRaw: aChunk.rawBytes,
          deltaRaw,
          beforeGzip: bChunk.gzipBytes,
          afterGzip: aChunk.gzipBytes,
          deltaGzip,
        });
      }
    }
  }
  for (const [entry, bChunk] of bLazyMap.entries()) {
    if (!aLazyMap.has(entry)) {
      removedLazyChunks.push({ entry, rawBytes: bChunk.rawBytes, gzipBytes: bChunk.gzipBytes });
    }
  }
  changedLazyChunks.sort(
    (a, b) => Math.abs(b.deltaGzip ?? b.deltaRaw) - Math.abs(a.deltaGzip ?? a.deltaRaw),
  );

  const extractRulePkgs = (rep, rule) =>
    new Set((rep.findings ?? []).filter((f) => f.rule === rule).map((f) => f.package));

  const bForb = extractRulePkgs(before, 'forbidden-initial-dep');
  const aForb = extractRulePkgs(after, 'forbidden-initial-dep');
  const addedForbiddenDeps = [...aForb].filter((p) => !bForb.has(p));
  const removedForbiddenDeps = [...bForb].filter((p) => !aForb.has(p));

  const bCjs = extractRulePkgs(before, 'cjs-in-initial');
  const aCjs = extractRulePkgs(after, 'cjs-in-initial');
  const addedCjsPackages = [...aCjs].filter((p) => !bCjs.has(p));
  const removedCjsPackages = [...bCjs].filter((p) => !aCjs.has(p));

  const primaryDelta = initialJs.deltaGzip ?? initialJs.deltaRaw;
  let status = 'neutral';
  if (primaryDelta > 0 || addedForbiddenDeps.length > 0 || addedCjsPackages.length > 0) {
    status = 'regressed';
  } else if (primaryDelta < 0 || removedForbiddenDeps.length > 0 || removedCjsPackages.length > 0) {
    status = 'improved';
  }

  return {
    initialJs,
    initialCss,
    changedPackages: changedPackages.slice(0, 20),
    addedLazyChunks,
    removedLazyChunks,
    changedLazyChunks: changedLazyChunks.slice(0, 20),
    addedForbiddenDeps,
    removedForbiddenDeps,
    addedCjsPackages,
    removedCjsPackages,
    status,
  };
}

function shouldFailForFindings(findings, failOn, strict) {
  const effective = String(strict ? 'any' : failOn).toLowerCase();
  if (effective === 'never') return false;
  if (effective === 'any') return findings.length > 0;
  const maxRank = SEVERITY_RANK[effective.toUpperCase()];
  if (maxRank === undefined) return false;
  return findings.some((f) => (SEVERITY_RANK[f.severity] ?? 9) <= maxRank);
}

function formatHumanOutput(report) {
  const lines = [];
  const js = report.initial.js;
  const css = report.initial.css;

  lines.push(`bundle-audit (${report.statsFile ?? 'metafile'})`);
  lines.push(
    `  Initial JS : ${js.files} file(s), raw ${formatKb(js.rawBytes)}, gzip ${formatKb(js.gzipBytes)}, brotli ${formatKb(js.brotliBytes)}${js.modulepreloaded != null ? `, modulepreload ${js.modulepreloaded}` : ''}`,
  );
  lines.push(
    `  Initial CSS: ${css.files} file(s), raw ${formatKb(css.rawBytes)}, gzip ${formatKb(css.gzipBytes)}, brotli ${formatKb(css.brotliBytes)}`,
  );

  if (report.initial.topPackages.length > 0) {
    lines.push('  Top initial packages:');
    for (const p of report.initial.topPackages.slice(0, 10)) {
      const chain = p.retainChain.length > 0 ? ` | chain: ${p.retainChain.join(' -> ')}` : '';
      lines.push(`    - ${p.package} (${p.format}): raw ${formatKb(p.rawBytes)}${chain}`);
    }
  }

  if (report.tracedPackages && report.tracedPackages.length > 0) {
    lines.push('  Traced packages:');
    for (const t of report.tracedPackages) {
      const chain = t.retainChain.length > 0 ? t.retainChain.join(' -> ') : 'not statically reachable from initial entrypoints';
      lines.push(`    - ${t.query} (inInitial=${t.foundInInitial}): ${chain}`);
    }
  }

  if (report.diff) {
    const d = report.diff.initialJs;
    lines.push(`  Diff (${report.diff.status}):`);
    lines.push(
      `    Initial JS raw: ${formatSignedKb(d.deltaRaw)} (${d.deltaRawPct ?? 'n/a'}%), gzip: ${formatSignedKb(d.deltaGzip)} (${d.deltaGzipPct ?? 'n/a'}%), files: ${d.deltaFiles >= 0 ? '+' : ''}${d.deltaFiles}`,
    );
    if (report.diff.addedForbiddenDeps.length > 0) {
      lines.push(`    Added forbidden deps: ${report.diff.addedForbiddenDeps.join(', ')}`);
    }
    if (report.diff.addedCjsPackages.length > 0) {
      lines.push(`    Added CJS packages: ${report.diff.addedCjsPackages.join(', ')}`);
    }
  }

  if (report.findings.length === 0) {
    lines.push('  Findings: 0 (PASS)');
  } else {
    lines.push(`  Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      const chain = Array.isArray(f.retainChain) && f.retainChain.length > 0
        ? ` [chain: ${f.retainChain.join(' -> ')}]`
        : '';
      lines.push(`    [${f.severity}] ${f.rule}: ${f.message}${chain}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

export function runCli(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`bundle-audit: ${err.message}\nRun with --help for usage.\n`);
    return 2;
  }

  if (opts.help) {
    process.stdout.write(getHelpText());
    return 0;
  }

  const rootDir = path.resolve(opts.root);
  let config = {};
  if (opts.config) {
    try {
      config = readJsonFile(path.resolve(opts.config), 'config');
    } catch (err) {
      process.stderr.write(`bundle-audit: ${err.message}\n`);
      return 2;
    }
  }

  const forbiddenInitialDeps = Array.isArray(config.forbiddenInitialDeps)
    ? config.forbiddenInitialDeps
    : [
        ...DEFAULT_FORBIDDEN_INITIAL_DEPS,
        ...(Array.isArray(config.extraForbiddenInitialDeps) ? config.extraForbiddenInitialDeps : []),
      ];

  const maxInitialGz = opts.maxInitialGz ?? config.maxInitialGz ?? DEFAULT_MAX_INITIAL_GZ;
  const maxInitialFiles = opts.maxInitialFiles ?? config.maxInitialFiles ?? DEFAULT_MAX_INITIAL_FILES;
  const listedMinGz = config.listedMinGz ?? DEFAULT_LISTED_MIN_GZ;
  const allowedGlobalCss = config.allowedGlobalCss ?? DEFAULT_ALLOWED_GLOBAL_CSS;
  const failOn = opts.failOn ?? config.failOn ?? 'p1';

  try {
    let report = null;

    // Pure diff mode when both --before and --after are provided (and --stats omitted)
    if (opts.before && opts.after && !opts.stats) {
      const beforeJson = readJsonFile(path.resolve(opts.before), '--before');
      const afterJson = readJsonFile(path.resolve(opts.after), '--after');
      const afterReport = coerceBundleReport(afterJson, {
        distDir: opts.dist ? resolveDistDir(opts.dist, null) : null,
        rootDir,
        maxInitialGz,
        maxInitialFiles,
        forbiddenInitialDeps,
        tracePkgs: opts.tracePkgs,
        allowedGlobalCss,
        statsFile: toPosix(path.relative(rootDir, path.resolve(opts.after))),
      });
      const beforeReport = coerceBundleReport(beforeJson, {
        maxInitialGz,
        maxInitialFiles,
        forbiddenInitialDeps,
        allowedGlobalCss,
      });
      report = { ...afterReport, diff: diffBundleReports(beforeReport, afterReport) };
    } else {
      // Standard stats analysis mode
      let statsPath = opts.stats ? path.resolve(opts.stats) : null;
      if (statsPath && (!fs.existsSync(statsPath) || !isFile(statsPath))) {
        throw new UsageError(`Metafile not found: ${statsPath}`);
      }
      if (!statsPath) {
        statsPath = discoverStatsFile(rootDir, opts.dist);
      }
      if (!statsPath) {
        throw new UsageError(
          'No esbuild stats.json found under dist/. Build with "ng build --stats-json" or pass --stats <file>.',
        );
      }

      const metafile = readJsonFile(statsPath, 'stats.json');
      const distDir = resolveDistDir(opts.dist, statsPath);
      const relStats = toPosix(path.relative(rootDir, statsPath));

      report = analyzeBundle(metafile, {
        distDir,
        rootDir,
        statsFile: relStats,
        maxInitialGz,
        maxInitialFiles,
        forbiddenInitialDeps,
        tracePkgs: opts.tracePkgs,
        allowedGlobalCss,
      });

      if (opts.before) {
        const beforeJson = readJsonFile(path.resolve(opts.before), '--before');
        const beforeReport = coerceBundleReport(beforeJson, {
          maxInitialGz,
          maxInitialFiles,
          forbiddenInitialDeps,
          allowedGlobalCss,
        });
        report.diff = diffBundleReports(beforeReport, report);
      }
    }

    // Baseline check or shrink-only write
    if (opts.writeBaseline && !opts.baseline) {
      throw new UsageError('--write-baseline requires --baseline <file>');
    }

    if (opts.baseline) {
      const baselinePath = path.resolve(opts.baseline);
      const baselineData = fs.existsSync(baselinePath)
        ? readJsonFile(baselinePath, 'baseline')
        : null;

      if (!opts.writeBaseline && !baselineData) {
        throw new UsageError(`Baseline file not found: ${baselinePath}. Run with --write-baseline to create it.`);
      }

      const bResult = applyBaseline(report, baselineData, {
        writeBaseline: opts.writeBaseline,
        forceRaise: opts.forceRaise,
        headroom: opts.headroom,
        listedMinGz,
      });

      if (opts.writeBaseline) {
        if (bResult.refused.length > 0) {
          report.findings = [...report.findings, ...bResult.findings];
          report.exitCode = 1;
          if (opts.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          else process.stderr.write(formatHumanOutput(report));
          return 1;
        }
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(bResult.nextBaseline, null, 2)}\n`, 'utf8');
        report.baselineWritten = toPosix(path.relative(rootDir, baselinePath));
      } else {
        report.findings = [...report.findings, ...bResult.findings];
        report.staleBaselineEntries = bResult.staleEntries;
      }
    }

    const failed = shouldFailForFindings(report.findings, failOn, opts.strict);
    report.exitCode = failed ? 1 : 0;

    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(formatHumanOutput(report));
    }

    return report.exitCode;
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`bundle-audit: ${err.message}\n`);
      return 2;
    }
    process.stderr.write(`bundle-audit: unexpected error: ${err.message}\n`);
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
  process.exitCode = runCli();
}
