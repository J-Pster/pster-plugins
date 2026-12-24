#!/usr/bin/env node
/**
 * triage-queue.mjs: read-only. Turns one or more frozen ratchet baselines into a risk-tiered review queue, so the
 * deepest review goes to the frozen entries most likely to be vulnerabilities or runtime bugs, not to the biggest
 * counts.
 *
 * Baseline shapes accepted:
 *   { violations: { "<file>": { "<rule>": <count> } } }       (lint-kit / trust-kit ratchet)
 *   { violations: [ { file, rule, count? } ] }                  (flat list)
 *
 * Usage: node triage-queue.mjs --baseline=<file> [--baseline=<file> ...] [--tiers=<rule-tiers.json>]
 *                              [--module-depth=2] [--max-slice=80] [--json]
 * Exit: 0 printed, 2 setup error (missing file, bad JSON, bad option).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TIERS = path.join(HERE, '..', 'references', 'rule-tiers.json');

export class QueueError extends Error {
  constructor(message) {
    super(message);
    this.exitCode = 2;
  }
}

const HELP = `Usage: node triage-queue.mjs --baseline=<file> [--baseline=<file> ...] [--tiers=<rule-tiers.json>]
                             [--module-depth=2] [--max-slice=80] [--json]

Read-only. Groups frozen baseline entries into risk tiers (default tiers: ../references/rule-tiers.json) and cuts
review slices per tier and module, highest-risk tier first. --json prints the queue for an orchestrator.
Exit: 0 printed, 2 setup error.`;

export function parseArgs(argv) {
  const opts = { baselines: [], tiers: DEFAULT_TIERS, moduleDepth: 2, maxSlice: 80, json: false };
  for (const arg of argv) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new QueueError(`triage-queue: unexpected argument "${arg}"`);
    const [, name, value] = match;
    if (name === 'help') opts.help = true;
    else if (name === 'json' && value === undefined) opts.json = true;
    else if (name === 'baseline' && value) opts.baselines.push(value);
    else if (name === 'tiers' && value) opts.tiers = value;
    else if ((name === 'module-depth' || name === 'max-slice') && /^[1-9][0-9]*$/.test(value ?? '')) {
      opts[name === 'module-depth' ? 'moduleDepth' : 'maxSlice'] = Number(value);
    } else throw new QueueError(`triage-queue: bad option "${arg}"`);
  }
  if (opts.help) return opts;
  if (opts.baselines.length === 0) throw new QueueError('triage-queue: at least one --baseline=<file> is required');
  return opts;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new QueueError(`triage-queue: cannot read ${file}: ${error.message}`);
  }
}

export function entriesOf(baseline, source) {
  const violations = baseline?.violations;
  if (Array.isArray(violations)) {
    return violations.map((v) => ({ source, file: v.file, rule: v.rule ?? v.ruleId, count: v.count ?? 1 }));
  }
  if (violations && typeof violations === 'object') {
    return Object.entries(violations).flatMap(([file, rules]) =>
      Object.entries(rules).map(([rule, count]) => ({ source, file, rule, count: Number(count) || 1 })),
    );
  }
  throw new QueueError(`triage-queue: ${source} has no "violations" object or array`);
}

export function compileTiers(config) {
  if (!Array.isArray(config?.tiers) || config.tiers.length === 0) {
    throw new QueueError('triage-queue: tiers file needs a non-empty "tiers" array');
  }
  const tiers = config.tiers.map((tier, order) => ({
    ...tier,
    order: Number.isInteger(tier.priority) ? tier.priority : order,
    patterns: (tier.match ?? []).map((source) => new RegExp(source)),
  }));
  const fallback = tiers.find((tier) => tier.id === config.default) ?? tiers.at(-1);
  return (rule) => tiers.find((tier) => tier.patterns.some((re) => re.test(rule))) ?? fallback;
}

export function moduleOf(file, depth) {
  const parts = file.split('/');
  return parts.length <= depth ? parts.slice(0, -1).join('/') || parts[0] : parts.slice(0, depth).join('/');
}

export function buildQueue(entries, tierOf, { moduleDepth, maxSlice }) {
  const byTier = new Map();
  for (const entry of entries) {
    const tier = tierOf(entry.rule);
    if (!byTier.has(tier.id)) byTier.set(tier.id, { tier, total: 0, rules: {}, modules: new Map() });
    const bucket = byTier.get(tier.id);
    bucket.total += entry.count;
    bucket.rules[entry.rule] = (bucket.rules[entry.rule] ?? 0) + entry.count;
    const mod = moduleOf(entry.file, moduleDepth);
    if (!bucket.modules.has(mod)) bucket.modules.set(mod, new Map());
    const files = bucket.modules.get(mod);
    if (!files.has(entry.file)) files.set(entry.file, {});
    const rules = files.get(entry.file);
    rules[entry.rule] = (rules[entry.rule] ?? 0) + entry.count;
  }

  const tiers = [...byTier.values()].sort((a, b) => a.tier.order - b.tier.order);
  const slices = [];
  for (const bucket of tiers) {
    const modules = [...bucket.modules.entries()]
      .map(([mod, files]) => ({ mod, files: [...files.entries()].sort(([a], [b]) => a.localeCompare(b)) }))
      .map((m) => ({ ...m, total: m.files.reduce((sum, [, rules]) => sum + sum0(rules), 0) }))
      .sort((a, b) => b.total - a.total || a.mod.localeCompare(b.mod));
    for (const m of modules) {
      let chunk = [];
      let size = 0;
      let part = 1;
      const flush = () => {
        if (chunk.length === 0) return;
        slices.push({
          id: `${bucket.tier.id}:${m.mod}${part > 1 || size > maxSlice ? `#${part}` : ''}`,
          tier: bucket.tier.id,
          action: bucket.tier.action ?? 'review',
          module: m.mod,
          total: size,
          files: chunk.map(([file, rules]) => ({ file, rules })),
        });
        part += 1;
        chunk = [];
        size = 0;
      };
      for (const file of m.files) {
        const n = sum0(file[1]);
        if (size > 0 && size + n > maxSlice) flush();
        chunk.push(file);
        size += n;
      }
      flush();
    }
  }
  return {
    total: tiers.reduce((sum, b) => sum + b.total, 0),
    tiers: tiers.map((b) => ({
      id: b.tier.id,
      label: b.tier.label ?? b.tier.id,
      action: b.tier.action ?? 'review',
      total: b.total,
      rules: Object.fromEntries(Object.entries(b.rules).sort((x, y) => y[1] - x[1])),
    })),
    slices,
  };
}

function sum0(rules) {
  return Object.values(rules).reduce((a, b) => a + b, 0);
}

export function renderText(queue) {
  const lines = [`Frozen entries: ${queue.total}`, ''];
  for (const tier of queue.tiers) {
    lines.push(`${tier.id}  ${tier.total}  (${tier.action})  ${tier.label}`);
    for (const [rule, count] of Object.entries(tier.rules)) lines.push(`  ${String(count).padStart(5)}  ${rule}`);
  }
  lines.push('', `Slices (${queue.slices.length}), highest tier first:`);
  for (const slice of queue.slices) lines.push(`  ${String(slice.total).padStart(5)}  ${slice.id}  (${slice.files.length} files)`);
  return lines.join('\n');
}

export function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) return HELP;
  const tierOf = compileTiers(readJson(opts.tiers));
  const entries = opts.baselines.flatMap((file) => entriesOf(readJson(file), file));
  const queue = buildQueue(entries, tierOf, opts);
  return opts.json ? JSON.stringify(queue, null, 2) : renderText(queue);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${main(process.argv.slice(2))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.exitCode ?? 2);
  }
}
