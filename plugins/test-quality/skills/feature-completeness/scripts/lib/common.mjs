// Shared helpers for behavior-inventory.mjs and map-tests.mjs. Zero dependencies; TypeScript is
// loaded from the target repo (or TS_MODULE), never bundled.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

export class SetupError extends Error {}

/** Parses `--name value [value...]` and `--flag` style arguments. Repeated flags accumulate. */
export function parseArgs(argv, { booleans = [] } = {}) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('=');
    const name = (eq === -1 ? a.slice(2) : a.slice(2, eq));
    if (booleans.includes(name)) { out[name] = true; continue; }
    const values = [];
    if (eq !== -1) values.push(a.slice(eq + 1));
    else for (let j = i + 1; j < argv.length && !argv[j].startsWith('--'); j++, i++) values.push(argv[j]);
    out[name] = [...(out[name] ?? []), ...values];
  }
  return out;
}

export const one = (args, name) => (args[name] ? args[name][0] : undefined);

/**
 * Loads TypeScript: $TS_MODULE (path to the package dir or its entry), else <repo>/node_modules/typescript,
 * else the nearest node_modules/typescript above the current directory.
 */
export function loadTypescript(repo) {
  const req = createRequire(import.meta.url);
  const candidates = [];
  if (process.env.TS_MODULE) candidates.push(process.env.TS_MODULE);
  if (repo) candidates.push(path.join(repo, 'node_modules/typescript'));
  for (let d = process.cwd(); ; d = path.dirname(d)) {
    candidates.push(path.join(d, 'node_modules/typescript'));
    if (path.dirname(d) === d) break;
  }
  for (const c of candidates) {
    try { return req(c); } catch { /* try next */ }
  }
  throw new SetupError('TypeScript not found: set TS_MODULE=<path to node_modules/typescript> or run inside the target repo');
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.angular', 'build', 'www']);

export function walkFiles(p, out = []) {
  if (!fs.existsSync(p)) throw new SetupError(`path not found: ${p}`);
  const st = fs.statSync(p);
  if (st.isFile()) { out.push(p); return out; }
  for (const e of fs.readdirSync(p).sort()) {
    if (SKIP_DIRS.has(e)) continue;
    walkFiles(path.join(p, e), out);
  }
  return out;
}

export const toPosix = (p) => p.split(path.sep).join('/');
export const relTo = (root, f) => toPosix(path.relative(root, f));

export const clip = (s, n = 140) => {
  s = String(s).replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

export const sha8 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);

/**
 * Makes a fragment safe inside an id: ids travel in test titles as `[claim:<id>]` (behavior-contract
 * reads `[claim:([^\]\s]+)]`) and inside JS string literals, so no whitespace, brackets, quotes, `$`
 * or backslash. Long fragments keep a readable head plus a hash of the full text, so the id stays
 * unique and stable.
 */
export function idPart(s, max = 72) {
  const normalized = String(s).replace(/\s+/g, '');
  let t = normalized
    .replace(/\[/g, '(').replace(/\]/g, ')')
    .replace(/[`'"\\$;{}]/g, '')
    .replace(/[^A-Za-z0-9_.:/#@=<>!&|?,()+*%~^-]/g, '_');
  if (t.length > max) t = `${t.slice(0, max - 9)}~${sha8(normalized)}`;
  return t || '_';
}

/**
 * Tier names, the meaning used in every report. The single tier table is
 * test-protection-map/references/tiers.md; the extractors assign tiers by it:
 *   0 authn/authz (guards, route matrix, permission checks, 401/403 throws), tenant isolation,
 *     payment rails (configured railPattern), secrets and encrypted fields, webhook signatures
 *   1 money math (money fields and conditions, refusals in money files), state machines,
 *     idempotent handlers, transactions, writes and other side effects
 *   2 validation, business rules (other refusals and branches), list filters, routes' happy paths
 *   3 trivial (type rejections)
 */
export const TIER_LABEL = {
  0: 'T0 authn/authz, tenant, payment rails, secrets',
  1: 'T1 money math, state, idempotency, side effects',
  2: 'T2 validation, business rules, filters',
  3: 'T3 trivial (type rejections)',
};

/** Polarity of an item, as behavior-contract uses it. */
export function polarityOf(item) {
  if (['idempotency', 'transaction'].includes(item.kind)) return 'resilience';
  if (/(^|[:#])(deny|reject|unauthenticated|out-of-scope|object-org-binding|unscoped|presence-only|reject-unsigned|step-up|other-user|non-admin|missing)/.test(item.detail ?? '')) return 'negative';
  if (['throw', 'secret'].includes(item.kind)) return 'negative';
  return 'positive';
}

export function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new SetupError(`cannot read JSON ${file}: ${e.message}`); }
}

export function writeOut(file, data) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : `${JSON.stringify(data, null, 1)}\n`);
}

/** Runs `main` and maps errors to exit codes: 2 for setup errors, 1 for policy results set by main. */
export async function runMain(main) {
  try {
    const code = await main(process.argv.slice(2));
    process.exitCode = code ?? 0;
  } catch (e) {
    if (e instanceof SetupError) { console.error(`setup error: ${e.message}`); process.exitCode = 2; return; }
    throw e;
  }
}
