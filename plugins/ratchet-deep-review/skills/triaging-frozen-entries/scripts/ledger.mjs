#!/usr/bin/env node
/**
 * ledger.mjs: the durable triage ledger for frozen baseline entries (JSONL, one record per line, latest record per
 * fingerprint wins). The model proposes records; this script decides whether a record is well-formed, so rigor rules
 * live in code, not in a prompt.
 *
 * Commands:
 *   append   --ledger=<file> --record=<file.json|->  [--human]   validate, fill fingerprint and date, append
 *   validate --ledger=<file>                                      re-check every line
 *   stats    --ledger=<file> [--json]                             counts per verdict, tier, rule, fix state
 *   sample   --ledger=<file> [--verdict=HARMLESS] [--pct=10] [--seed=s]   reproducible spot-check sample
 *   coverage --ledger=<file> --baseline=<file> [--baseline=...] [--json]  baseline (file, rule) pairs with no record
 * Exit: 0 ok, 1 invalid record or ledger, 2 usage or I/O error.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HELP = `Usage: node ledger.mjs <append|validate|stats|sample|coverage> --ledger=<file> [options]
  append   --record=<file.json|->  [--human]  one record or an array; agents may only write status "underReview"
  validate                                   re-check every line of the ledger
  stats    [--json]                          counts per verdict, tier, rule and fix state
  sample   [--verdict=HARMLESS] [--pct=10] [--seed=s]   reproducible spot-check sample
  coverage --baseline=<file> [...] [--json]  baseline (file, rule) pairs that have no ledger record yet
Exit: 0 ok, 1 invalid, 2 usage or I/O error.`;

export const VERDICTS = ['TRUE_BUG', 'LATENT_RISK', 'HARMLESS', 'UNDETERMINED', 'DUPLICATE'];
export const STATUSES = ['underReview', 'accepted', 'rejected'];
export const JUSTIFICATIONS = [
  'component_not_present',
  'vulnerable_code_not_in_execute_path',
  'cannot_be_controlled_by_adversary',
  'inline_mitigations_already_exist',
  'not_a_security_issue',
];
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
export const EVIDENCE_CLASSES = ['executed_test', 'traced_path', 'pattern_only'];
export const FIX_STATES = ['fixed', 'no_change', 'blocked', 'open'];

export class LedgerError extends Error {
  constructor(message, exitCode = 2) {
    super(message);
    this.exitCode = exitCode;
  }
}

const normalizeExcerpt = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

export function fingerprintOf(record) {
  const key = [record.rule, record.file, record.symbol ?? '', normalizeExcerpt(record.excerpt)].join('|');
  return createHash('sha1').update(key).digest('hex').slice(0, 16);
}

const isCite = (e) => e && typeof e.file === 'string' && e.file && Number.isInteger(e.line) && e.line > 0;

export function validateRecord(record, { human = false } = {}) {
  const errors = [];
  const need = (cond, message) => {
    if (!cond) errors.push(message);
  };
  if (!record || typeof record !== 'object' || Array.isArray(record)) return ['record must be a JSON object'];
  need(typeof record.rule === 'string' && record.rule, 'rule is required');
  need(typeof record.file === 'string' && record.file, 'file is required');
  need(VERDICTS.includes(record.verdict), `verdict must be one of ${VERDICTS.join(', ')}`);
  need(STATUSES.includes(record.status), `status must be one of ${STATUSES.join(', ')}`);
  need(human || record.status === 'underReview', 'an agent may only write status "underReview" (a human accepts with --human)');
  need(typeof record.claim === 'string' && record.claim.trim().length >= 10, 'claim must state the bug in one sentence');
  need(/^\d{4}-\d{2}-\d{2}$/.test(record.date ?? ''), 'date must be YYYY-MM-DD');
  need(
    record.scope === 'file-rule' || normalizeExcerpt(record.excerpt) || (typeof record.symbol === 'string' && record.symbol),
    'identify the entry with excerpt (the flagged line) or symbol, or set scope "file-rule" for a verdict that covers every entry of the rule in the file',
  );
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  need(evidence.every(isCite), 'every evidence item needs file and a positive integer line');

  if (record.verdict === 'HARMLESS') {
    need(JUSTIFICATIONS.includes(record.justification), `HARMLESS needs justification, one of ${JUSTIFICATIONS.join(', ')}`);
    need(evidence.length > 0, 'HARMLESS needs at least one evidence citation of the control (file:line)');
    need(typeof record.invalidation === 'string' && record.invalidation.trim(), 'HARMLESS needs "invalidation": the change that would void the verdict');
  }
  if (record.verdict === 'TRUE_BUG' || record.verdict === 'LATENT_RISK') {
    need(evidence.length > 0, `${record.verdict} needs evidence citations (file:line) of the path`);
    need(SEVERITIES.includes(record.severity), `${record.verdict} needs severity, one of ${SEVERITIES.join(', ')}`);
    need(EVIDENCE_CLASSES.includes(record.evidence_class), `${record.verdict} needs evidence_class, one of ${EVIDENCE_CLASSES.join(', ')}`);
  }
  if (record.verdict === 'TRUE_BUG' && ['critical', 'high'].includes(record.severity)) {
    need(record.evidence_class !== 'pattern_only', 'a critical or high TRUE_BUG cannot rest on pattern_only evidence');
  }
  if (record.verdict === 'UNDETERMINED') {
    need(typeof record.deciding_fact === 'string' && record.deciding_fact.trim(), 'UNDETERMINED needs deciding_fact: the smallest fact that would decide it');
  }
  if (record.verdict === 'DUPLICATE') {
    need(typeof record.duplicate_of === 'string' && record.duplicate_of, 'DUPLICATE needs duplicate_of (a fingerprint or root_cause_group)');
  }
  if (record.fix !== undefined) {
    need(FIX_STATES.includes(record.fix?.state), `fix.state must be one of ${FIX_STATES.join(', ')}`);
    if (record.fix?.state === 'fixed' && record.verdict === 'TRUE_BUG') {
      need(typeof record.fix.test === 'string' && record.fix.test, 'a fixed TRUE_BUG needs fix.test (the regression test that failed on the base)');
    }
    if (record.fix?.state === 'blocked') need(typeof record.fix.reason === 'string' && record.fix.reason, 'fix.state blocked needs fix.reason');
  }
  if (record.fingerprint !== undefined) need(/^[0-9a-f]{8,40}$/.test(record.fingerprint), 'fingerprint must be hex');
  return errors;
}

export function readLedger(file) {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').split('\n');
  const records = [];
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    try {
      records.push({ line: index + 1, record: JSON.parse(line) });
    } catch (error) {
      throw new LedgerError(`${file}:${index + 1}: not valid JSON (${error.message})`, 1);
    }
  });
  return records;
}

export function latestByFingerprint(entries) {
  const map = new Map();
  for (const { record } of entries) map.set(record.fingerprint ?? fingerprintOf(record), record);
  return [...map.values()];
}

export function prepare(record, today) {
  const out = { ...record };
  out.date ??= today;
  out.fingerprint ??= fingerprintOf(out);
  return out;
}

export function stats(records) {
  const count = (key) =>
    records.reduce((acc, r) => {
      const k = typeof key === 'function' ? key(r) : r[key] ?? 'unset';
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
  return {
    records: records.length,
    verdict: count('verdict'),
    tier: count('tier'),
    rule: count('rule'),
    fix: count((r) => r.fix?.state ?? 'open'),
    verified: records.filter((r) => Array.isArray(r.verifiers) && r.verifiers.length >= 2).length,
  };
}

export function sample(records, { verdict = 'HARMLESS', pct = 10, seed = 'seed' }) {
  const pool = records.filter((r) => r.verdict === verdict);
  const rank = (r) => createHash('sha1').update(`${seed}|${r.fingerprint ?? fingerprintOf(r)}`).digest('hex');
  const size = pool.length === 0 ? 0 : Math.max(1, Math.ceil((pool.length * pct) / 100));
  return pool.sort((a, b) => rank(a).localeCompare(rank(b))).slice(0, size);
}

export function coverage(records, baselines) {
  const reviewed = new Set(records.map((r) => `${r.file}|${r.rule}`));
  const missing = [];
  let pairs = 0;
  for (const baseline of baselines) {
    const violations = baseline?.violations;
    if (!violations || typeof violations !== 'object') throw new LedgerError('baseline has no "violations" object');
    const list = Array.isArray(violations)
      ? violations.map((v) => [v.file, v.rule ?? v.ruleId, v.count ?? 1])
      : Object.entries(violations).flatMap(([file, rules]) => Object.entries(rules).map(([rule, n]) => [file, rule, n]));
    for (const [file, rule, n] of list) {
      pairs += 1;
      if (!reviewed.has(`${file}|${rule}`)) missing.push({ file, rule, count: n });
    }
  }
  if (pairs === 0) throw new LedgerError('coverage: the baselines hold zero entries; refusing to report full coverage', 1);
  return { pairs, reviewed: pairs - missing.length, missing };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, baselines: [] };
  for (const arg of rest) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw new LedgerError(`ledger: unexpected argument "${arg}"`);
    const [, name, value] = match;
    if (name === 'baseline') opts.baselines.push(value);
    else opts[name] = value ?? true;
  }
  return opts;
}

function readJsonFile(file) {
  try {
    return JSON.parse(file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8'));
  } catch (error) {
    throw new LedgerError(`ledger: cannot read JSON from ${file}: ${error.message}`);
  }
}

export function main(argv, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const opts = parseArgs(argv);
  if (!opts.command || opts.command === '--help' || opts.help) return { out: HELP, code: 0 };
  if (typeof opts.ledger !== 'string') throw new LedgerError('ledger: --ledger=<file> is required');

  if (opts.command === 'append') {
    if (typeof opts.record !== 'string') throw new LedgerError('ledger: append needs --record=<file.json|->');
    const input = readJsonFile(opts.record);
    const records = (Array.isArray(input) ? input : [input]).map((r) => prepare(r, today));
    if (records.length === 0) throw new LedgerError('ledger: append received zero records', 1);
    const problems = records.flatMap((r, i) => validateRecord(r, { human: opts.human === true }).map((e) => `record ${i + 1} (${r.rule} ${r.file}): ${e}`));
    if (problems.length) return { out: problems.join('\n'), code: 1 };
    mkdirSync(path.dirname(path.resolve(opts.ledger)), { recursive: true });
    appendFileSync(opts.ledger, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
    return { out: records.map((r) => `appended ${r.fingerprint} ${r.verdict} ${r.rule} ${r.file}`).join('\n'), code: 0 };
  }

  const entries = readLedger(opts.ledger);
  if (opts.command === 'validate') {
    if (entries.length === 0) return { out: `${opts.ledger}: zero records; nothing was validated`, code: 1 };
    const problems = entries.flatMap(({ line, record }) => validateRecord(record, { human: true }).map((e) => `${opts.ledger}:${line}: ${e}`));
    return problems.length ? { out: problems.join('\n'), code: 1 } : { out: `${entries.length} record(s) valid`, code: 0 };
  }
  const records = latestByFingerprint(entries);
  if (opts.command === 'stats') {
    const s = stats(records);
    return { out: opts.json ? JSON.stringify(s, null, 2) : Object.entries(s).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n'), code: 0 };
  }
  if (opts.command === 'sample') {
    const picked = sample(records, { verdict: opts.verdict ?? 'HARMLESS', pct: Number(opts.pct ?? 10), seed: opts.seed ?? 'seed' });
    return { out: picked.map((r) => JSON.stringify(r)).join('\n') || '(no records with that verdict)', code: 0 };
  }
  if (opts.command === 'coverage') {
    if (opts.baselines.length === 0) throw new LedgerError('ledger: coverage needs --baseline=<file>');
    const c = coverage(records, opts.baselines.map(readJsonFile));
    const text = [`${c.reviewed}/${c.pairs} baseline (file, rule) pairs have a ledger record`, ...c.missing.map((m) => `  missing ${m.count}  ${m.rule}  ${m.file}`)].join('\n');
    return { out: opts.json ? JSON.stringify(c, null, 2) : text, code: 0 };
  }
  throw new LedgerError(`ledger: unknown command "${opts.command}" (try --help)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { out, code } = main(process.argv.slice(2));
    (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
    process.exit(code);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.exitCode ?? 2);
  }
}
