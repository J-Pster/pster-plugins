#!/usr/bin/env node
/**
 * burn-down.mjs: retire frozen baseline entries with an allowlisted auto-fix inside a rollback transaction.
 *
 * Pipeline (every step can fail; ANY failure, an unexpected exception included, restores every touched file,
 * deletes created files and puts the baseline and config snapshot back to their original bytes):
 *   1. refuse when the path, the baseline or the snapshot has uncommitted edits (the rollback needs a clean base)
 *   2. snapshot the WHOLE target directory (not only linted files), the baseline and the snapshot file
 *   3. lint the target, record the typecheck errors that exist before any change
 *   4. adapter `fix()` of ONLY the rules in the config's `safeFixRules` (`--rules` can only narrow that list)
 *   5. files the fix rewrote that are not linted are restored, created files deleted
 *   6. repair pass (built in `lib/autofix-repair.mjs`, or `--repair-module`); a repair may refuse a whole file
 *   7. optional formatter on the touched files (`--format-command "<cmd with {files}>"`)
 *   8. re-lint the touched files: a file where ANY rule's count rose is restored
 *   9. config `typecheckCommands`: pre-existing errors are tolerated only when the post-fix errors, ignoring
 *      line and column, are a subset of the originals
 *  10. config `relatedTestCommand` (`{files}` placeholder, batched)
 *  11. `ratchet.mjs --mode=update`, then the per-rule before/after is printed
 * `--dry-run` runs the same pipeline in a throwaway copy of the repo (git file list, node_modules linked) and
 * leaves the real tree untouched.
 *
 * Known limits: Ctrl-C restores after the running child returns; files a spec writes outside the target path are
 * not restored; a file the fixer touches that is not linted is restored but not re-linted.
 *
 * Usage: node burn-down.mjs <path> [--rules=a,b] [--dry-run] [--config=<file>] [--kit-dir=<dir>]
 *                           [--repair-module=<file>] [--format-command="<cmd {files}>"] [--json]
 * Exit: 0 applied (or nothing to do), 1 policy failure (rolled back), 2 setup or tool error (rolled back).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BurnError, DEFAULT_REPAIR_MODULE, RULES_DOC_FILE, asBurnError, delegateToLintKit, loadKit, locateKit, perRuleDelta, sumByRule } from './lib/burn-report-data.mjs';

const TOOL = 'burn-down';
const HELP = `Usage: node burn-down.mjs <path> [--rules=a,b] [--dry-run] [--config=trust-kit.config.json] [--kit-dir=<dir>]
                          [--repair-module=<file>] [--format-command="<cmd with {files}>"] [--json]

Applies the config's "safeFixRules" (allowlist, vetted once) to <path> inside a rollback transaction:
fix, repair, format, re-lint, typecheck, related tests, ratchet update. Any failure restores everything.
--rules can only narrow the allowlist; there is no flag to fix a rule that is not on it.
--dry-run does all of it in a temporary copy and leaves the working tree untouched.
Exit: 0 applied or nothing to do, 1 policy failure (rolled back), 2 setup or tool error (rolled back).
On a lint-kit repo (lint-kit.config.json, tools/lint-kit/) the vendored tools/lint-kit/src/burn-down.mjs runs instead, with its own options.`;

const VALUE_OPTIONS = ['rules', 'config', 'kit-dir', 'repair-module', 'format-command'];
const FLAG_OPTIONS = ['dry-run', 'json', 'help'];
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules']);
const BATCH_CHARS = 6000;

/** A policy failure: the transaction is rolled back and the exit code is 1. */
class PolicyFailure extends BurnError {
  constructor(message) {
    super(message, 1);
    this.name = 'PolicyFailure';
  }
}

export function parseArgs(argv) {
  const values = {};
  const flags = {};
  const rest = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (FLAG_OPTIONS.includes(name)) {
      if (equals !== -1) throw new BurnError(`${TOOL}: "--${name}" takes no value`, 2);
      flags[name] = true;
    } else if (VALUE_OPTIONS.includes(name)) {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++index];
      if (value === undefined || value === '') throw new BurnError(`${TOOL}: "--${name}" needs a value`, 2);
      values[name] = value;
    } else {
      throw new BurnError(`${TOOL}: unknown option "--${name}" (try --help). There is no flag that bypasses the safe-fix allowlist.`, 2);
    }
  }
  return { values, flags, rest };
}

/** Splits a command string on whitespace, honoring single and double quotes (no escape processing). */
export function tokenize(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  let started = false;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (current !== '' || started) tokens.push(current);
      current = '';
      started = false;
    } else {
      current += char;
    }
  }
  if (quote) throw new BurnError(`${TOOL}: unbalanced quote in command: ${command}`, 2);
  if (current !== '' || started) tokens.push(current);
  return tokens;
}

/** Runs a command string without blocking the event loop. `node ...` uses this process's node; anything else uses the platform shell. */
function runCommand(command, cwd) {
  return new Promise((resolve, reject) => {
    const tokens = tokenize(command);
    if (tokens.length === 0) {
      reject(new BurnError(`${TOOL}: empty command`, 2));
      return;
    }
    const child = tokens[0] === 'node'
      ? spawn(process.execPath, tokens.slice(1), { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = { out: [], err: [] };
    child.stdout.on('data', (chunk) => chunks.out.push(chunk));
    child.stderr.on('data', (chunk) => chunks.err.push(chunk));
    child.on('error', (error) => reject(new BurnError(`${TOOL}: cannot run "${command}": ${error.message}`, 2)));
    child.on('close', (status) => {
      const stdout = Buffer.concat(chunks.out).toString('utf8');
      const stderr = Buffer.concat(chunks.err).toString('utf8');
      resolve({ status: status ?? 2, stdout, stderr, out: `${stdout}\n${stderr}` });
    });
  });
}

const quoteArgument = (file) => (/\s/.test(file) ? `"${file}"` : file);

const SAFE_FILE_NAME = /^[A-Za-z0-9._/@+-]+$/;

/** File names are substituted into commands that may run through a shell, so only a conservative character set is allowed. */
export function assertShellSafe(files) {
  const unsafe = files.filter((file) => !SAFE_FILE_NAME.test(file));
  if (unsafe.length > 0) throw new PolicyFailure(`${TOOL}: refusing to pass file names with shell-special characters to a command: ${unsafe.slice(0, 5).join(', ')}. Rename them or take them out of the slice.`);
}

/** Splits files into batches whose joined length stays under the Windows command-line limit. */
export function batches(files) {
  const result = [];
  let current = [];
  let length = 0;
  for (const file of files) {
    const size = quoteArgument(file).length + 1;
    if (current.length > 0 && length + size > BATCH_CHARS) {
      result.push(current);
      current = [];
      length = 0;
    }
    current.push(file);
    length += size;
  }
  if (current.length > 0) result.push(current);
  return result;
}

/** Error lines of a typecheck output with line and column numbers removed, as a set. */
export function errorSet(output) {
  const normalize = (line) => line.replace(/\(\d+,\d+\)/g, '').replace(/:\d+:\d+/g, '').replace(/\s+/g, ' ').trim();
  return new Set(output.split(/\r?\n/).filter((line) => /error/i.test(line)).map(normalize));
}

const isSubset = (small, big) => [...small].every((item) => big.has(item));

function listFiles(root, relativePrefix = '') {
  const found = [];
  const visit = (relative) => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) visit(child);
      } else if (entry.isFile()) {
        found.push(relativePrefix === '' ? child : `${relativePrefix}/${child}`);
      }
    }
  };
  visit('');
  return found;
}

/** Reads every file of the target (a directory, or one file) as `Map<repo-relative path, Buffer>`. */
function snapshotTarget(cwd, target) {
  const full = path.resolve(cwd, target);
  const files = new Map();
  if (statSync(full).isFile()) {
    files.set(target, readFileSync(full));
    return files;
  }
  const prefix = target === '.' ? '' : target;
  for (const relative of listFiles(full, prefix)) files.set(relative, readFileSync(path.resolve(cwd, relative)));
  return files;
}

const readOrNull = (file) => (existsSync(file) ? readFileSync(file) : null);

function restoreBytes(file, bytes) {
  if (bytes === null) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/** Puts everything back to the snapshot. Returns what it restored and deleted. */
function rollback(state) {
  const restored = [];
  const deleted = [];
  for (const [relative, bytes] of state.files) {
    const full = path.resolve(state.cwd, relative);
    const current = readOrNull(full);
    if (current === null || !current.equals(bytes)) {
      restoreBytes(full, bytes);
      restored.push(relative);
    }
  }
  if (!state.targetIsFile) {
    const root = path.resolve(state.cwd, state.target);
    const prefix = state.target === '.' ? '' : state.target;
    for (const relative of listFiles(root, prefix)) {
      if (!state.files.has(relative)) {
        rmSync(path.resolve(state.cwd, relative), { force: true });
        deleted.push(relative);
      }
    }
  }
  for (const [file, bytes] of state.sidecars) restoreBytes(file, bytes);
  return { restored: restored.sort(), deleted: deleted.sort() };
}

function restoreOne(state, relative) {
  restoreBytes(path.resolve(state.cwd, relative), state.files.get(relative));
}

function gitText(cwd, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Repo-relative, forward-slash target that exists inside the repo. */
function normalizeTarget(cwd, argument) {
  const full = path.resolve(cwd, argument);
  const relative = path.relative(cwd, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new BurnError(`${TOOL}: "${argument}" is outside the repo (${cwd})`, 2);
  if (!existsSync(full)) throw new BurnError(`${TOOL}: "${argument}" does not exist in ${cwd}`, 2);
  return relative === '' ? '.' : relative.replaceAll('\\', '/');
}

const inTarget = (file, target) => target === '.' || file === target || file.startsWith(`${target}/`);

function assertClean(cwd, paths) {
  let status;
  try {
    status = gitText(cwd, ['status', '--porcelain', '--untracked-files=all', '--', ...paths]);
  } catch (error) {
    throw new BurnError(`${TOOL}: git status failed in ${cwd}: ${String(error.stderr || error.message).trim()}`, 2);
  }
  const dirty = status.split('\n').filter(Boolean);
  if (dirty.length > 0) {
    throw new PolicyFailure(`${TOOL}: uncommitted edits under the target or the gate files, refusing to start (the rollback needs a clean base):\n${dirty.slice(0, 20).map((line) => `  ${line}`).join('\n')}\nCommit or stash them first, then re-run.`);
  }
}

/** Copies the repo's tracked and untracked-not-ignored files to a temp dir, with node_modules linked. */
function makeCopy(cwd) {
  const copy = mkdtempSync(path.join(tmpdir(), 'burn-down-copy-'));
  const listed = gitText(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  for (const relative of new Set(listed)) {
    const from = path.resolve(cwd, relative);
    if (!existsSync(from) || !statSync(from).isFile()) continue;
    const to = path.resolve(copy, relative);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  execFileSync('git', ['init', '-q'], { cwd: copy, stdio: 'ignore' });
  const modules = path.join(cwd, 'node_modules');
  if (existsSync(modules)) {
    try {
      symlinkSync(modules, path.join(copy, 'node_modules'), 'junction');
    } catch {
      // linking is best effort: a copy without node_modules fails loudly in the typecheck or test step
    }
  }
  return copy;
}

function removeCopy(copy) {
  const link = path.join(copy, 'node_modules');
  try {
    rmSync(link, { force: true });
  } catch {
    // an unremovable link is left for the OS temp cleaner; recursive removal below never follows it
  }
  rmSync(copy, { recursive: true, force: true, maxRetries: 3 });
}

async function loadRepair(modulePath) {
  const file = modulePath ? path.resolve(modulePath) : DEFAULT_REPAIR_MODULE;
  let module;
  try {
    module = await import(pathToFileURL(file).href);
  } catch (error) {
    throw new BurnError(`${TOOL}: cannot load repair module ${file}: ${error.message}`, 2);
  }
  if (typeof module.repair !== 'function') throw new BurnError(`${TOOL}: repair module ${file} must export repair({file, before, after, rules}) -> {after, notes}`, 2);
  return module.repair;
}

function groupCounts(diagnostics) {
  const groups = {};
  for (const diagnostic of diagnostics) {
    const rules = (groups[diagnostic.file] ??= {});
    rules[diagnostic.rule] = (rules[diagnostic.rule] ?? 0) + 1;
  }
  return groups;
}

const countOf = (groups, rules) => Object.values(groups).reduce((sum, perFile) => sum + rules.reduce((inner, rule) => inner + (perFile[rule] ?? 0), 0), 0);

async function typecheckSnapshot(commands, cwd) {
  const results = [];
  for (const command of commands) {
    const result = await runCommand(command, cwd);
    results.push({ command, status: result.status, errors: errorSet(result.out) });
  }
  return results;
}

async function execute(options) {
  const { cwd, kit, target, requested, configFile, formatCommand, dryRun } = options;
  let config;
  let adapter;
  try {
    config = kit.config.loadConfig(cwd, configFile);
    kit.git.assertGitRepo(config.cwd);
    adapter = await kit.adapter.loadAdapter(config);
  } catch (error) {
    throw asBurnError(error);
  }
  if (typeof adapter.fix !== 'function') throw new BurnError(`${TOOL}: adapter "${config.adapter}" has no fix(); burn-down needs an adapter that can apply fixes for a rule list (see the ratchet-gate adapters reference)`, 2);
  if (config.safeFixRules.length === 0) throw new BurnError(`${TOOL}: "safeFixRules" is empty in ${config.configFile}. Vet a rule first (references/safe-fix-allowlist.md), add it there, commit, re-run.`, 2);
  const rules = requested ?? config.safeFixRules;
  const outside = rules.filter((rule) => !config.safeFixRules.includes(rule));
  if (outside.length > 0) throw new BurnError(`${TOOL}: --rules ${outside.join(', ')} is not in "safeFixRules" of ${config.configFile} (${config.safeFixRules.join(', ')}). The allowlist is vetted in the config and there is no bypass flag; hand-fix other rules.`, 2);

  const baselineFile = path.resolve(config.cwd, config.baselineFile);
  const snapshotFile = path.resolve(config.cwd, kit.config.snapshotFileOf(config));
  // The ratchet update at the end regenerates the rules doc (Frozen column), so a rollback must restore it too.
  const rulesDocFile = path.resolve(config.cwd, RULES_DOC_FILE);
  let baselineBefore;
  try {
    baselineBefore = kit.baseline.readBaseline(baselineFile);
  } catch (error) {
    throw asBurnError(error);
  }
  let linted;
  try {
    linted = kit.linted.lintedFiles(config, TOOL).filter((file) => inTarget(file, target));
  } catch (error) {
    throw asBurnError(error);
  }
  if (linted.length === 0) throw new BurnError(`${TOOL}: no linted files under "${target}" (roots ${JSON.stringify(config.roots)}, extensions ${JSON.stringify(config.extensions)}). A target that lints nothing is a setup error, not a clean result.`, 2);
  const lintedSet = new Set(linted);

  const beforeAnalysis = await adapter.analyze({ files: linted, whole: false });
  const beforeGroups = groupCounts(beforeAnalysis.diagnostics);
  const fixable = countOf(beforeGroups, rules);
  const log = (text) => (options.json ? console.error(text) : console.log(text));
  if (fixable === 0) {
    log(`${TOOL}: no violations of ${rules.join(', ')} under ${target}; nothing to fix.`);
    return { exitCode: 0, outcome: 'nothing-to-fix', touched: [], delta: [], notes: [] };
  }
  const typecheckBefore = await typecheckSnapshot(config.typecheckCommands, config.cwd);

  const targetIsFile = statSync(path.resolve(config.cwd, target)).isFile();
  const state = {
    cwd: config.cwd,
    target,
    targetIsFile,
    files: snapshotTarget(config.cwd, target),
    sidecars: new Map([[baselineFile, readOrNull(baselineFile)], [snapshotFile, readOrNull(snapshotFile)], [rulesDocFile, readOrNull(rulesDocFile)]]),
  };
  const notes = [];
  let interrupted = false;
  const onSigint = () => {
    interrupted = true;
  };
  if (!dryRun) process.on('SIGINT', onSigint);
  const checkpoint = () => {
    if (interrupted) throw new BurnError(`${TOOL}: interrupted, restoring`, 2);
  };

  try {
    const repair = await loadRepair(options.repairModule);
    checkpoint();
    await adapter.fix({ target, rules });
    checkpoint();

    const now = snapshotTarget(config.cwd, target);
    const touched = new Set();
    for (const [relative, bytes] of now) {
      const original = state.files.get(relative);
      if (original === undefined) {
        rmSync(path.resolve(config.cwd, relative), { force: true });
        notes.push(`${relative}: created by the fixer, deleted`);
      } else if (!original.equals(bytes)) {
        if (lintedSet.has(relative)) touched.add(relative);
        else {
          restoreOne(state, relative);
          notes.push(`${relative}: not a linted file, restored`);
        }
      }
    }
    for (const relative of state.files.keys()) {
      if (!now.has(relative)) {
        restoreOne(state, relative);
        notes.push(`${relative}: deleted by the fixer, restored`);
      }
    }

    for (const relative of [...touched]) {
      const full = path.resolve(config.cwd, relative);
      const before = state.files.get(relative).toString('utf8');
      const after = readFileSync(full, 'utf8');
      const repaired = await repair({ file: relative, before, after, rules });
      if (!repaired || typeof repaired.after !== 'string') throw new BurnError(`${TOOL}: the repair module returned no { after, notes } for ${relative}`, 2);
      notes.push(...(repaired.notes ?? []));
      if (repaired.after !== after) writeFileSync(full, repaired.after);
      if (repaired.after === before) {
        touched.delete(relative);
        restoreOne(state, relative);
      }
    }
    checkpoint();

    if (formatCommand && touched.size > 0) {
      assertShellSafe([...touched]);
      for (const group of batches([...touched])) {
        const result = await runCommand(formatCommand.replace('{files}', group.map(quoteArgument).join(' ')), config.cwd);
        if (result.status !== 0) throw new BurnError(`${TOOL}: formatter failed (exit ${result.status}):\n${result.out.trim().slice(0, 2000)}`, 2);
      }
      for (const relative of [...touched]) {
        if (readFileSync(path.resolve(config.cwd, relative)).equals(state.files.get(relative))) touched.delete(relative);
      }
    }
    checkpoint();

    if (touched.size > 0) {
      const afterAnalysis = await adapter.analyze({ files: [...touched].sort(), whole: false });
      const afterGroups = groupCounts(afterAnalysis.diagnostics);
      for (const relative of [...touched]) {
        const was = beforeGroups[relative] ?? {};
        const is = afterGroups[relative] ?? {};
        const rose = Object.keys(is).filter((rule) => is[rule] > (was[rule] ?? 0));
        if (rose.length > 0) {
          restoreOne(state, relative);
          touched.delete(relative);
          notes.push(`${relative}: restored, ${rose.map((rule) => `${rule} rose ${was[rule] ?? 0} -> ${is[rule]}`).join(', ')}`);
        }
      }
    }
    checkpoint();

    if (touched.size === 0) {
      const undone = rollback(state);
      log(`${TOOL}: no safe change survived the checks under ${target}; nothing applied.${notes.length > 0 ? `\n${notes.map((note) => `  ${note}`).join('\n')}` : ''}`);
      return { exitCode: 0, outcome: 'nothing-applied', touched: [], delta: [], notes, restored: undone.restored };
    }

    const typecheckAfter = await typecheckSnapshot(config.typecheckCommands, config.cwd);
    typecheckAfter.forEach((result, index) => {
      if (result.status === 0) return;
      const original = typecheckBefore[index];
      if (original.status === 0 || result.errors.size === 0 || !isSubset(result.errors, original.errors)) {
        const fresh = [...result.errors].filter((line) => !original.errors.has(line));
        throw new PolicyFailure(`${TOOL}: typecheck got worse after the fix (${result.command}, exit ${result.status}). ${fresh.length > 0 ? `New errors:\n${fresh.slice(0, 20).map((line) => `  ${line}`).join('\n')}` : 'It failed without a parsable error line.'}\nFix the rule's repair or take this file out of the slice.`);
      }
      notes.push(`typecheck "${result.command}" still fails with ${result.errors.size} error(s) that existed before the fix (tolerated)`);
    });
    checkpoint();

    if (config.relatedTestCommand) {
      assertShellSafe([...touched]);
      for (const group of batches([...touched].sort())) {
        const result = await runCommand(config.relatedTestCommand.replace('{files}', group.map(quoteArgument).join(' ')), config.cwd);
        if (result.status !== 0) throw new PolicyFailure(`${TOOL}: related tests failed (exit ${result.status}) for ${group.length} touched file(s):\n${result.out.trim().slice(-2000)}\nThe fix changed behavior or the repair missed a case; nothing was kept.`);
      }
    }
    checkpoint();

    const ratchetArgs = [kit.ratchet, '--mode=update', ...(configFile === kit.config.DEFAULT_CONFIG_FILE ? [] : [`--config=${configFile}`])];
    const ratchet = await runCommand(['node', ...ratchetArgs.map(quoteArgument)].join(' '), config.cwd);
    if (ratchet.status === 1) throw new PolicyFailure(`${TOOL}: ratchet update refused (exit 1), usually a regression on an enforced rule elsewhere:\n${ratchet.out.trim().slice(-2000)}`);
    if (ratchet.status !== 0) throw new BurnError(`${TOOL}: ratchet update failed (exit ${ratchet.status}):\n${ratchet.out.trim().slice(-2000)}`, 2);
    const baselineAfter = kit.baseline.readBaseline(baselineFile);
    const totalBefore = kit.baseline.totalViolations(baselineBefore.violations);
    const totalAfter = kit.baseline.totalViolations(baselineAfter.violations);
    if (totalAfter > totalBefore) throw new PolicyFailure(`${TOOL}: the baseline total would grow (${totalBefore} -> ${totalAfter}); a burn-down never raises it. Nothing was kept.`);

    const delta = perRuleDelta(baselineBefore.violations, baselineAfter.violations).filter((row) => row.delta !== 0);
    const sorted = [...touched].sort();
    log(`${TOOL}: ${dryRun ? 'DRY RUN (temporary copy, working tree untouched), ' : ''}applied to ${sorted.length} file(s) under ${target}`);
    for (const note of notes) log(`  note: ${note}`);
    for (const row of delta) log(`  ${row.rule}: ${row.before} -> ${row.after} (${row.delta})`);
    log(`  total: ${totalBefore} -> ${totalAfter} (${totalAfter - totalBefore})`);
    log(dryRun ? 'Re-run without --dry-run to apply, then commit the touched files together with the baseline.' : 'Next: review the diff, commit the touched files together with the baseline, then run the slice review.');
    return { exitCode: 0, outcome: dryRun ? 'dry-run' : 'applied', touched: sorted, delta, totalBefore, totalAfter, notes };
  } catch (error) {
    let undone = { restored: [], deleted: [] };
    try {
      undone = rollback(state);
    } catch (rollbackError) {
      throw new BurnError(`${TOOL}: FAILED (${error.message}) and the rollback also failed: ${rollbackError.message}. Run \`git status\` and \`git checkout -- ${target}\` by hand.`, 2);
    }
    const known = asBurnError(error);
    const wrapped = known instanceof BurnError ? known : new BurnError(`${TOOL}: unexpected error: ${error?.stack ?? error}`, 2);
    wrapped.rollback = undone;
    throw wrapped;
  } finally {
    if (!dryRun) process.off('SIGINT', onSigint);
  }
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
  const { values, flags, rest } = parseArgs(argv);
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  if (rest.length !== 1) throw new BurnError(`${TOOL}: pass exactly one path (a folder or file under the repo), got ${rest.length}. Try --help.`, 2);
  if (values['format-command'] && !values['format-command'].includes('{files}')) throw new BurnError(`${TOOL}: --format-command must contain the {files} placeholder`, 2);
  const requested = values.rules ? values.rules.split(',').map((rule) => rule.trim()).filter(Boolean) : null;
  if (requested && requested.length === 0) throw new BurnError(`${TOOL}: --rules is empty`, 2);
  const root = path.resolve(cwd);
  const target = normalizeTarget(root, rest[0]);
  const kitDir = locateKit({ cwd: root, kitDir: values['kit-dir'] });
  const kit = await loadKit(kitDir);
  const configFile = values.config ?? kit.config.DEFAULT_CONFIG_FILE;

  let preview;
  try {
    preview = kit.config.loadConfig(root, configFile);
  } catch (error) {
    throw asBurnError(error);
  }
  assertClean(root, [target, preview.baselineFile, kit.config.snapshotFileOf(preview), RULES_DOC_FILE]);

  const options = { cwd: root, kit, target, requested, configFile, formatCommand: values['format-command'], repairModule: values['repair-module'], dryRun: flags['dry-run'] === true, json: flags.json === true };
  let result;
  let workdir = root;
  try {
    if (options.dryRun) {
      workdir = makeCopy(root);
      options.cwd = workdir;
    }
    try {
      result = await execute(options);
    } catch (error) {
      const known = asBurnError(error);
      if (known instanceof BurnError) {
        const undone = known.rollback ?? { restored: [], deleted: [] };
        const text = known.message.startsWith(TOOL) ? known.message : `${TOOL}: ${known.message}`;
        console.error(text);
        console.error(`${TOOL}: rolled back (${undone.restored.length} file(s) restored, ${undone.deleted.length} created file(s) deleted, baseline and snapshot restored).`);
        if (flags.json) console.log(JSON.stringify({ tool: TOOL, ok: false, exitCode: known.code, error: text, rollback: undone }));
        return known.code;
      }
      throw error;
    }
  } finally {
    if (workdir !== root) removeCopy(workdir);
  }
  if (flags.json) console.log(JSON.stringify({ tool: TOOL, ok: true, target, rules: requested, dryRun: options.dryRun, ...result }));
  return result.exitCode;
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
