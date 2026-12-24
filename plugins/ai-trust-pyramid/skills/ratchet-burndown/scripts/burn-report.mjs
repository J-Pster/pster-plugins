#!/usr/bin/env node
/**
 * burn-report.mjs: read-only report that tells a human or an orchestrator where the frozen debt is and which slice
 * to burn next. It never writes a file and never runs the linter: it reads the committed baseline.
 *
 * Output: per-rule totals, the biggest files, the safe-fix pool (files whose ONLY violations are rules in the
 * config's `safeFixRules`), a per-module table ranked by safe-fix yield, then frozen total (90-day churn is shown and
 * breaks ties), and with --since=<rev> a like-for-like trend against the baseline at that revision.
 *
 * Usage: node burn-report.mjs [--config=trust-kit.config.json] [--kit-dir=<dir>] [--top=10] [--churn-days=90]
 *                             [--since=<rev>] [--json]
 * Exit: 0 report printed, 2 setup or tool error (no kit, bad config, missing baseline, unknown revision).
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { BurnError, asBurnError, buildReport, churnFromGitLog, delegateToLintKit, likeForLike, loadKit, locateKit } from './lib/burn-report-data.mjs';

const TOOL = 'burn-report';
const HELP = `Usage: node burn-report.mjs [--config=trust-kit.config.json] [--kit-dir=<dir>] [--top=10] [--churn-days=90] [--since=<rev>] [--json]

Read-only. Ranks modules by safe-fix yield (violations of config "safeFixRules"), then frozen total; shows 90-day
churn. --since=<rev> adds a like-for-like trend against the baseline at that revision (intersection of enabled rules).
Exit: 0 printed, 2 setup or tool error.
On a lint-kit repo (lint-kit.config.json, tools/lint-kit/) the vendored tools/lint-kit/src/burn-report.mjs runs instead, with its own options.`;

const VALUE_OPTIONS = ['config', 'kit-dir', 'top', 'churn-days', 'since'];
const FLAG_OPTIONS = ['json', 'help'];

function parseArgs(argv) {
  const values = {};
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new BurnError(`${TOOL}: unexpected argument "${arg}" (try --help)`, 2);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (FLAG_OPTIONS.includes(name)) {
      if (equals !== -1) throw new BurnError(`${TOOL}: "--${name}" takes no value`, 2);
      flags[name] = true;
    } else if (VALUE_OPTIONS.includes(name)) {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++index];
      if (value === undefined || value === '' || value.startsWith('--')) throw new BurnError(`${TOOL}: "--${name}" needs a value`, 2);
      values[name] = value;
    } else {
      throw new BurnError(`${TOOL}: unknown option "--${name}" (try --help)`, 2);
    }
  }
  return { values, flags };
}

function positiveInteger(text, name, fallback) {
  if (text === undefined) return fallback;
  if (!/^[1-9][0-9]*$/.test(text)) throw new BurnError(`${TOOL}: "--${name}" must be a positive integer, got "${text}"`, 2);
  return Number(text);
}

function baselineAt(kit, config, revision) {
  let text;
  try {
    text = execFileSync('git', ['show', `${revision}:${config.baselineFile.replaceAll('\\', '/')}`], { cwd: config.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  } catch (error) {
    throw new BurnError(`${TOOL}: cannot read ${config.baselineFile} at revision "${revision}": ${String(error.stderr || error.message).trim()}. A revision without a baseline is not "zero debt"; pick a revision that has the gate.`, 2);
  }
  return kit.baseline.parseBaseline(text, `${config.baselineFile}@${revision}`);
}

const pad = (value, width) => String(value).padEnd(width);
const padLeft = (value, width) => String(value).padStart(width);

function formatText(report, { config, trend, topN, churnDays }) {
  const lines = [`Burn report for ${config.configFile} (baseline ${config.baselineFile})`, ''];
  lines.push(`Frozen debt: ${report.total} violations across ${report.ruleCount} rules in ${report.modules.reduce((sum, row) => sum + row.files, 0)} files.`);
  if (config.safeFixRules.length === 0) lines.push('No "safeFixRules" in the config: the safe-fix pool is empty. Vet a rule first (references/safe-fix-allowlist.md).');
  lines.push(`Safe-fix pool: ${report.safeFixPool.violations} violations in ${report.safeFixPool.files.length} files that only have allowlisted rules.`, '');
  if (trend) {
    lines.push(`Trend since ${trend.revision} (like-for-like over ${trend.commonRules} rules enabled at both ends):`);
    lines.push(`  ${trend.before} -> ${trend.after} (${trend.delta >= 0 ? '+' : ''}${trend.delta})`);
    if (trend.widening.rules.length > 0) lines.push(`  widening, not regression: ${trend.widening.rules.length} newly enabled rule(s) froze ${trend.widening.violations} violations (${trend.widening.rules.join(', ')})`);
    if (trend.removedRules.length > 0) lines.push(`  WARN rules that left enabledRules: ${trend.removedRules.join(', ')} (guard-baseline should have blocked this)`);
    lines.push(`  raw totals for reference: ${trend.rawBefore} -> ${trend.rawAfter} (misleading when rules widen)`, '');
  }
  lines.push('Rules (frozen violations, files, safe-fix):');
  for (const row of report.rules) lines.push(`  ${padLeft(row.total, 7)}  ${padLeft(row.files, 5)} files  ${row.safeFix ? 'safe-fix  ' : '          '}${row.rule}`);
  lines.push('', `Top ${Math.min(topN, report.topFiles.length)} files:`);
  for (const row of report.topFiles) lines.push(`  ${padLeft(row.total, 7)}  ${row.file}`);
  lines.push('', `Modules, ranked by safe-fix yield, then frozen total (churn = commits touching the module's files in ${churnDays} days):`);
  lines.push(`  ${pad('module', 40)} ${padLeft('safe-fix', 9)} ${padLeft('total', 7)} ${padLeft('files', 6)} ${padLeft('churn', 6)}  top rules`);
  for (const row of report.modules) {
    lines.push(`  ${pad(row.module, 40)} ${padLeft(row.safeFixViolations, 9)} ${padLeft(row.total, 7)} ${padLeft(row.files, 6)} ${padLeft(row.churn, 6)}  ${row.topRules.map((item) => `${item.rule}:${item.count}`).join(', ')}`);
  }
  lines.push('', 'Next: pick a slice (references/slice-selection.md), then `node burn-down.mjs <path> --dry-run` for a safe-fix slice, or hand-sweep a rule at or under about 20 hits.');
  return lines.join('\n');
}

/**
 * CLI entry.
 * @param {string[]} argv arguments after the script name
 * @param {string} cwd repo root
 * @returns {Promise<number>} exit code
 */
export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const delegated = argv.includes('--help') ? null : delegateToLintKit({ cwd: path.resolve(cwd), tool: TOOL, argv });
  if (delegated !== null) return delegated;
  const { values, flags } = parseArgs(argv);
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  const topN = positiveInteger(values.top, 'top', 10);
  const churnDays = positiveInteger(values['churn-days'], 'churn-days', 90);
  const kit = await loadKit(locateKit({ cwd, kitDir: values['kit-dir'] }));
  let config;
  let baseline;
  try {
    config = kit.config.loadConfig(cwd, values.config ?? kit.config.DEFAULT_CONFIG_FILE);
    baseline = kit.baseline.readBaseline(path.resolve(config.cwd, config.baselineFile));
  } catch (error) {
    throw asBurnError(error);
  }
  const churn = churnFromGitLog(config.cwd, churnDays);
  const report = buildReport({ baseline, safeFixRules: config.safeFixRules, moduleRoots: config.moduleRoots, churn, topN });
  const trend = values.since ? { revision: values.since, ...likeForLike(baselineAt(kit, config, values.since), baseline) } : null;
  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, config: config.configFile, baseline: config.baselineFile, churnDays, safeFixRules: config.safeFixRules, ...report, trend }, null, 2));
  } else {
    console.log(formatText(report, { config, trend, topN, churnDays }));
  }
  return 0;
}

const real = (file) => {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};

if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  try {
    process.exitCode = await main();
  } catch (error) {
    const known = asBurnError(error);
    if (known instanceof BurnError) {
      console.error(known.message.startsWith(TOOL) ? known.message : `${TOOL}: ${known.message}`);
      process.exitCode = known.code;
    } else {
      console.error(`${TOOL}: unexpected error: ${error?.stack ?? error}`);
      process.exitCode = 2;
    }
  }
}
