#!/usr/bin/env node
/**
 * break-probe: does THIS test fail, for the RIGHT reason, when THIS code breaks; does a new test fail
 * on the code before the change; does a test stay green on a behavior-preserving refactor.
 * Zero dependencies (Node >= 20); TypeScript is loaded from the target repo (or --ts / TS_MODULE).
 * Mutates files IN PLACE: run it only in a task workspace worktree, never in a main checkout, and never
 * while a dev server, watcher or another agent edits the same worktree.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ARID_DEFAULT, NOT_ARID_DEFAULT, applyEdits, createPicker, generateMutants, normalizeOp, selectMutants } from './lib/mutants.mjs';
import { killActiveGroups } from './lib/process-group.mjs';
import { generateRefactors, normalizeTransform, overlaps } from './lib/refactors.mjs';
import { defaultMax, detectRunner, ioFlake, runTests, supportsCoverage } from './lib/runners.mjs';
import { aridFrom, loadRepoConfig } from './lib/repo-config.mjs';
import { MARKER, Slot, Stop, acquireLock, assertDbIsolated, assertNotMainCheckout, diffPatch, recover, sha } from './lib/safety.mjs';
import { CODE_RE, SPEC_RE, TEST_DIR_RE, diffTargets, functionTargets, parseLines, pointHit, statementCoverage } from './lib/targets.mjs';
import { FileChecker, isTsFile, loadTypescript } from './lib/typecheck.mjs';
import { credited, isGreen, verdictOf } from './lib/verdicts.mjs';

export const EXIT = { OK: 0, SURVIVORS: 1, SETUP: 2, BASELINE_RED: 3, LOCKED: 4 };

const USAGE = `break-probe.mjs <command> [options]

Commands
  probe          mutate target lines, run the selected tests, classify each mutant
  fail-to-pass   swap changed source files for their --base version: the test must go red on an assertion
  refactor       apply behavior-preserving transforms: the test must stay green (red = change detector)
  recover        restore files a killed probe left mutated (and kill its leftover runner)

Common
  --root <dir>             repo or workspace root (default: cwd); the runner runs here
  --test <spec>...         spec file(s) to run (relative to --root)
  --name <regex>           only these tests (matched against the full name, also re-applied to the report)
  --runner <r>             jest | vitest | ng | node-test | cmd (default: guessed from the repo)
  --config <file|name>     jest/vitest config file; Angular configuration name for ng
  --cmd "<template>"       generic runner: {test} {tests} {report} {name} {root}; with --report file|stdout
  --jest-bin --vitest-bin --ng-bin <path>   runner entry points (default: found in node_modules)
  --node-arg <arg>...      extra node flags for the node-test adapter
  --ts <path>              typescript package folder (default: TS_MODULE, then the repo's own)
  --tsconfig <file>        tsconfig for the per-mutant type check (default: nearest to the file)
  --timeout <s>            per-run timeout (default: max(30, 3 x baseline + 10) seconds)
  --json <file>            write the full result as JSON (also on exit 2, 3 and 4, with the error)
  --strict                 KILLED_RUNTIME is not credited (counts like a survivor); KILLED_SNAPSHOT never is

probe targets (one is required)
  --file <src> with --lines a-b[,c-d] | --function <name|Class.member> | --covered-by <spec> | --whole-file
                           (--function name: any function by its own name, nested ones included;
                            Class.member: a direct member of that class only)
  --diff <base>            changed lines against a commit, branch or tree (all changed source files, or --file)
probe options
  --ops <OP,...>           operators (default: all); --all disables the per-statement selection
  --max <n>                run budget (default 20, ng 6); INVALID and NO_COVERAGE rows do not use it
  --no-coverage            do not gate on coverage (jest, node-test)
  --no-typecheck           run mutants without the type check (debugging only)
  --arid <regex>           statements never mutated (default: logging/metrics); --not-arid <regex> (default: audit)
                           plus the repo's .test-quality/break-probe.json {"arid": [...]} (owner-edited only)

fail-to-pass
  --base <ref|tree>        the code before the change; --sources <file>... overrides the changed-file list
refactor
  --file <src> [--lines | --function | --diff] [--transforms RENAME_LOCAL,RENAME_PRIVATE,REORDER_KEYS,GUARD_FORM,LOG_TEXT]

Exit codes
  0 no survivors / fail-to-pass proven / no change detector
  1 survivors, KILLED_SNAPSHOT (or KILLED_RUNTIME with --strict), or an explicit target no selected test
    executes (targetNotCovered) / not proven / change detector found
  2 setup or usage error   3 baseline red (the selected tests fail on the unchanged code)
  4 lock held or safety stop (main checkout, integration config without an isolated database)

Safety
  Refuses a root or file whose nearest .git is a directory (a main checkout; a worktree has a .git file).
  An integration or e2e config needs BREAK_PROBE_DB_OK=1 and DB_NAME (env, else <root>/.env) set and not "bidchex".`;

const SPEC = {
  root: 'string', test: 'list', name: 'string', runner: 'string', config: 'string', cmd: 'string', report: 'string',
  'jest-bin': 'string', 'vitest-bin': 'string', 'ng-bin': 'string', 'node-arg': 'list', ts: 'string', tsconfig: 'string',
  timeout: 'string', json: 'string', strict: 'boolean', 'no-coverage': 'boolean', 'no-typecheck': 'boolean', max: 'string',
  all: 'boolean', ops: 'list', operators: 'list', arid: 'string', 'not-arid': 'string', file: 'string', lines: 'string',
  function: 'string', 'covered-by': 'string', 'whole-file': 'boolean', diff: 'string', base: 'string', sources: 'list',
  transforms: 'list', quiet: 'boolean', help: 'boolean',
};

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const o = { command };
  for (const [name, type] of Object.entries(SPEC)) o[camel(name)] = type === 'list' ? [] : type === 'boolean' ? false : undefined;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith('--')) throw new Stop(2, `unexpected argument ${arg}`);
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    const name = eq < 0 ? body : body.slice(0, eq);
    const inline = eq < 0 ? undefined : body.slice(eq + 1);
    const type = SPEC[name];
    if (!type) throw new Stop(2, `unknown option --${name}`);
    const key = camel(name);
    if (type === 'boolean') o[key] = true;
    else if (type === 'string') {
      const value = inline ?? rest[++i];
      if (value === undefined) throw new Stop(2, `--${name} needs a value`);
      o[key] = value;
    } else {
      if (inline !== undefined) o[key].push(inline);
      while (i + 1 < rest.length && !rest[i + 1].startsWith('--')) o[key].push(rest[++i]);
      if (o[key].length === 0) throw new Stop(2, `--${name} needs a value`);
    }
  }
  o.root = resolve(o.root ?? process.cwd());
  const split = (list) => list.flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
  try {
    o.ops = [...split(o.ops), ...split(o.operators)].map(normalizeOp);
    o.transforms = split(o.transforms).map(normalizeTransform);
  } catch (error) {
    throw new Stop(2, error.message);
  }
  if (o.ops.length === 0) o.ops = null;
  if (o.transforms.length === 0) o.transforms = null;
  return o;
}

// ---------------------------------------------------------------- session: lock, journal, signals

class Session {
  constructor(root, { files = [], o = null } = {}) {
    this.root = root;
    assertNotMainCheckout(root, files);
    this.release = acquireLock(root);
    // One Jest cache per probe: a shared cache another run is writing to gives spurious I/O failures.
    this.cacheDir = o?.runnerName === 'jest' ? mkdtempSync(join(tmpdir(), 'break-probe-jest-cache-')) : null;
    if (this.cacheDir) o.jestCacheDir = this.cacheDir;
    this.recovered = recover(root);
    if (this.recovered.restored.length) process.stderr.write(`break-probe: restored files a killed run left mutated: ${this.recovered.restored.join(', ')}\n`);
    this.slot = new Slot(root);
    this.handlers = [];
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
      const handler = () => {
        killActiveGroups();
        try {
          this.slot.restore();
        } catch (error) {
          process.stderr.write(`break-probe: ${error.message}\n`);
        }
        this.release();
        process.exit(code);
      };
      process.on(signal, handler);
      this.handlers.push([signal, handler]);
    }
    this.onExit = () => {
      if (this.slot.active) {
        killActiveGroups();
        try {
          this.slot.restore();
        } catch {
          // the journal stays for `recover`
        }
      }
      this.dropCache();
      this.release();
    };
    process.on('exit', this.onExit);
  }

  dropCache() {
    if (this.cacheDir) rmSync(this.cacheDir, { recursive: true, force: true });
    this.cacheDir = null;
  }

  close() {
    try {
      this.slot.restore();
    } finally {
      this.dropCache();
      this.release();
      for (const [signal, handler] of this.handlers) process.off(signal, handler);
      process.off('exit', this.onExit);
    }
  }
}

// ---------------------------------------------------------------- shared helpers

function nameRegex(o) {
  if (!o.name) return null;
  try {
    return new RegExp(o.name);
  } catch (error) {
    throw new Stop(2, `--name is not a valid regex: ${error.message}`);
  }
}

function prepare(o) {
  if (o.coveredBy && o.test.length === 0) o.test = [o.coveredBy];
  if (o.test.length === 0) throw new Stop(2, '--test <spec> is required');
  for (const t of o.test) if (!existsSync(resolve(o.root, t))) throw new Stop(2, `test file not found: ${t}`);
  o.runnerName = detectRunner(o);
  assertDbIsolated({ root: o.root, config: o.config, cmd: o.cmd });
  return nameRegex(o);
}

const perRunTimeout = (o, baselineMs) => (Number(o.timeout) > 0 ? Number(o.timeout) * 1000 : Math.max(30_000, baselineMs * 3 + 10_000));
const baselineTimeout = (o) => (Number(o.timeout) > 0 ? Math.max(Number(o.timeout) * 1000, 600_000) : 600_000);
const withMarker = (text) => `${text}\n${MARKER}\n`;
const realOrSame = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

function coverageFor(map, abs) {
  if (!map) return null;
  const want = realOrSame(abs);
  for (const [file, cov] of map) if (realOrSame(file) === want) return cov;
  return { kind: 'lines', covered: new Set(), uncovered: new Set() }; // never loaded by the selected tests
}

/**
 * Runs the selected tests on the unchanged files (plus the marker) through the same apparatus as a mutant.
 * A red run whose output shows an I/O or cache write error is retried once: that is the disk, not the test.
 */
async function baseline(o, session, files, re, { coverage }) {
  const once = async () => {
    session.slot.apply(files.map((abs) => ({ file: abs, text: withMarker(readFileSync(abs, 'utf8')), patches: [{ mutant: `\n${MARKER}\n`, original: '' }] })));
    try {
      return await runTests(o, { timeoutMs: baselineTimeout(o), coverageFiles: coverage ? files : null, slot: session.slot });
    } finally {
      session.slot.restore();
    }
  };
  let run = await once();
  let verdict = verdictOf(run, re);
  if (!isGreen(verdict) && ioFlake(run)) {
    process.stderr.write('break-probe: the baseline failed on an I/O or cache error; retrying the baseline once\n');
    run = await once();
    verdict = verdictOf(run, re);
  }
  if (!isGreen(verdict)) {
    throw new Stop(3, `baseline is not green (${verdict.verdict}): ${verdict.why}${verdict.excerpt ? `\n${verdict.excerpt}` : ''}`, {
      baseline: { verdict: verdict.verdict, why: verdict.why, failing: verdict.failing ?? [], excerpt: verdict.excerpt ?? '' },
    });
  }
  return { run, verdict };
}

/** One mutant or refactor run; an I/O or cache error that is not a pass is retried once (never a verdict). */
async function runOnce(o, session, swaps, timeoutMs, re) {
  const attempt = async () => {
    session.slot.apply(swaps);
    try {
      return await runTests(o, { timeoutMs, slot: session.slot });
    } finally {
      session.slot.restore();
    }
  };
  let run = await attempt();
  let verdict = verdictOf(run, re);
  if (verdict.verdict !== 'SURVIVED' && verdict.verdict !== 'KILLED' && ioFlake(run)) {
    run = await attempt();
    verdict = verdictOf(run, re);
  }
  return { run, verdict };
}

function resolveFileTargets(o) {
  if (o.diff) {
    const list = diffTargets(o.root, o.diff, o.file ? resolve(o.root, o.file) : null);
    if (list.length === 0) throw new Stop(2, `no changed source lines against ${o.diff}`);
    return list.map(({ abs, lines }) => ({ abs, mode: 'diff', lines }));
  }
  if (!o.file) throw new Stop(2, '--file <source> (or --diff <base>) is required');
  const abs = resolve(o.root, o.file);
  if (!existsSync(abs)) throw new Stop(2, `source file not found: ${o.file}`);
  if (o.lines) return [{ abs, mode: 'lines', lines: parseLines(o.lines) }];
  if (o.function) return [{ abs, mode: 'function' }];
  if (o.coveredBy) return [{ abs, mode: 'covered' }];
  if (o.wholeFile || o.command === 'refactor') return [{ abs, mode: 'whole' }];
  throw new Stop(2, 'pick a target: --lines a-b, --function <name>, --covered-by <spec>, --diff <base> or --whole-file');
}

/** { lineSet, within }: the target lines (null = whole file) and, for --function, the target functions' ranges. */
function scopeFor(ts, sf, target, o, cov) {
  if (target.mode === 'lines' || target.mode === 'diff') return { lineSet: target.lines, within: null };
  if (target.mode === 'function') {
    const found = functionTargets(ts, sf, o.function);
    if (!found) {
      const hint = o.function.includes('.') ? ` (Class.member names a direct class member; a local function inside a method is targeted by its own name: --function ${o.function.split('.').pop()})` : '';
      throw new Stop(2, `no function named ${o.function} in ${relative(o.root, target.abs)}${hint}`);
    }
    return { lineSet: found.lines, within: found.ranges };
  }
  if (target.mode === 'covered') {
    if (!cov) throw new Stop(2, `--covered-by needs a runner with coverage (jest or node-test), not ${o.runnerName}`);
    return { lineSet: statementCoverage(ts, sf, cov).covered, within: null };
  }
  return { lineSet: null, within: null };
}

function regexOption(value, fallback, flag) {
  if (!value) return fallback;
  try {
    return new RegExp(value);
  } catch (error) {
    throw new Stop(2, `${flag} is not a valid regex: ${error.message}`);
  }
}

function assertNoMarker(files) {
  for (const abs of files) {
    if (readFileSync(abs, 'utf8').includes(MARKER)) throw new Stop(4, `${abs} holds the probe marker: run "break-probe.mjs recover" first`);
  }
}

function assertRestored(originals) {
  for (const [abs, text] of originals) {
    if (sha(readFileSync(abs, 'utf8')) !== sha(text)) throw new Stop(4, `${abs} is not byte-identical after the probe`);
  }
}

// ---------------------------------------------------------------- probe

export async function probe(o) {
  const re = prepare(o);
  const ts = loadTypescript(o.root, o.ts);
  const targets = resolveFileTargets(o);
  const repoConfig = loadRepoConfig(o.root);
  const session = new Session(o.root, { files: targets.map((t) => t.abs), o });
  try {
    const files = targets.map((t) => t.abs);
    assertNoMarker(files);
    const originals = new Map(files.map((abs) => [abs, readFileSync(abs, 'utf8')]));
    const gate = supportsCoverage(o.runnerName) && !o.noCoverage;
    const base = await baseline(o, session, files, re, { coverage: gate || Boolean(o.coveredBy) });
    if ((gate || o.coveredBy) && !base.run.coverage) process.stderr.write('break-probe: the runner wrote no coverage; mutants are not gated\n');
    const timeoutMs = perRunTimeout(o, base.run.ms);
    const arid = aridFrom(regexOption(o.arid, ARID_DEFAULT, '--arid'), repoConfig.arid);
    const notArid = regexOption(o.notArid, NOT_ARID_DEFAULT, '--not-arid');
    const max = Number(o.max ?? defaultMax(o.runnerName));
    const rows = [];
    const fileReports = [];
    let counter = 0;
    for (const target of targets) {
      const rel = relative(o.root, target.abs).split('\\').join('/');
      const checker = new FileChecker(ts, o.root, target.abs, o.tsconfig);
      const { sf, checker: typeChecker } = checker.originalProgram();
      const cov = base.run.coverage ? coverageFor(base.run.coverage, target.abs) : null;
      const { lineSet, within } = scopeFor(ts, sf, target, o, cov);
      const original = originals.get(target.abs);
      const all = generateMutants(ts, typeChecker, sf, { lineSet, within, arid, notArid, ops: o.ops, isTs: isTsFile(target.abs) });
      const executed = (m) => !cov || !gate || m.points.some((p) => pointHit(cov, p));
      const statements = cov ? statementCoverage(ts, sf, cov) : null;
      fileReports.push({
        file: rel,
        mode: target.mode,
        targetLines: lineSet ? [...lineSet].sort((a, b) => a - b) : 'all',
        candidates: all.length,
        uncoveredLines: statements ? [...statements.uncovered].filter((l) => !lineSet || lineSet.has(l)).sort((a, b) => a - b) : null,
      });
      const rowOf = (m) => {
        counter += 1;
        const row = { id: `M${counter}`, operator: m.op, file: rel, line: m.line, function: m.fn ?? null, description: m.description };
        const primary = diffPatch(original, applyEdits(original, m.edits));
        return Object.assign(row, { original: primary.original, replacement: primary.mutant });
      };
      // The budget counts RUNS: an INVALID mutant (the compiler already guards that line) is free and its
      // statement draws a replacement; selection spreads over statements, at most 2 runs per statement.
      const ranAll = all.filter(executed);
      const picker = o.all ? null : createPicker(ranAll, { max });
      const pending = o.all ? [...ranAll] : null;
      const nextMutant = () => (o.all ? pending.shift() ?? null : picker.next());
      for (let m = nextMutant(); m; m = nextMutant()) {
        const row = rowOf(m);
        let text = null;
        let diagnostics = [];
        const forms = [m.edits, ...m.alternatives];
        for (let k = 0; k < forms.length && text === null; k += 1) {
          const candidate = applyEdits(original, forms[k]);
          diagnostics = o.noTypecheck ? [] : checker.newDiagnostics(candidate);
          if (diagnostics.length === 0) {
            text = candidate;
            row.form = k;
          }
        }
        if (text === null) {
          rows.push({ ...row, verdict: 'INVALID', why: diagnostics.slice(0, 2).join(' | '), diagnostics, failing: [], killers: [], excerpt: '' });
          picker?.invalid(m);
          continue;
        }
        picker?.ran(m);
        const patch = diffPatch(original, text);
        Object.assign(row, { original: patch.original, replacement: patch.mutant });
        const { run, verdict: v } = await runOnce(o, session, [{ file: target.abs, text: withMarker(text), patches: [patch, { mutant: `\n${MARKER}\n`, original: '' }] }], timeoutMs, re);
        rows.push({ ...row, verdict: v.verdict, why: v.why, failing: v.failing, killers: v.killers, excerpt: v.excerpt, ms: run.ms });
        if (!o.quiet) process.stderr.write(`  ${row.id} ${row.operator} ${rel}:${row.line} ${v.verdict}\n`);
      }
      // Code the selected tests never execute: listed (up to the budget, or all with --all), never run.
      const unexecuted = all.filter((m) => !executed(m));
      for (const m of o.all ? unexecuted : selectMutants(unexecuted, { max })) {
        rows.push({ ...rowOf(m), verdict: 'NO_COVERAGE', why: 'the selected tests never execute this code', failing: [], killers: [], excerpt: '' });
      }
    }
    assertRestored(originals);
    const count = (v) => rows.filter((r) => r.verdict === v).length;
    const creditedRows = rows.filter((r) => credited(r.verdict, o.strict));
    const unproven = rows.filter((r) => r.verdict === 'SURVIVED' || r.verdict === 'KILLED_SNAPSHOT' || (o.strict && r.verdict === 'KILLED_RUNTIME'));
    const scored = creditedRows.length + unproven.length;
    // An explicit target (--function, --lines) that no selected test executes: the test proves nothing about it.
    const explicit = targets.every((t) => t.mode === 'function' || t.mode === 'lines');
    const targetNotCovered = Boolean(gate && base.run.coverage && explicit && rows.length > 0 && rows.every((r) => r.verdict === 'NO_COVERAGE'));
    const summary = {
      mutants: rows.length,
      counts: Object.fromEntries(['KILLED', 'KILLED_RUNTIME', 'KILLED_SNAPSHOT', 'KILLED_WRONG_REASON', 'TIMEOUT', 'SURVIVED', 'NO_COVERAGE', 'INVALID'].map((v) => [v, count(v)])),
      credited: creditedRows.length,
      unproven: unproven.length,
      score: scored ? Number((creditedRows.length / scored).toFixed(2)) : null,
      pseudoTested: rows.filter((r) => r.operator === 'EMPTY_BODY' && r.verdict === 'SURVIVED').map((r) => `${r.file}:${r.function}`),
      strict: Boolean(o.strict),
      targetNotCovered,
      ...(targetNotCovered ? { why: 'no selected test executes the target: a test that never runs its target proves nothing about it' } : {}),
    };
    return {
      tool: 'break-probe', command: 'probe', runner: o.runnerName, root: o.root, tests: o.test, name: o.name ?? null,
      baseline: { ms: base.run.ms, tests: base.verdict.selected ?? [] },
      gate: Boolean(base.run.coverage) && gate,
      aridConfig: repoConfig.path,
      files: fileReports, summary, mutants: rows,
      exitCode: unproven.length > 0 || targetNotCovered ? EXIT.SURVIVORS : EXIT.OK,
    };
  } finally {
    session.close();
  }
}

// ---------------------------------------------------------------- refactor (rule A2: change detectors)

export async function refactor(o) {
  const re = prepare(o);
  const ts = loadTypescript(o.root, o.ts);
  const targets = resolveFileTargets(o);
  const repoConfig = loadRepoConfig(o.root);
  const session = new Session(o.root, { files: targets.map((t) => t.abs), o });
  try {
    const files = targets.map((t) => t.abs);
    assertNoMarker(files);
    const originals = new Map(files.map((abs) => [abs, readFileSync(abs, 'utf8')]));
    const base = await baseline(o, session, files, re, { coverage: false });
    const timeoutMs = perRunTimeout(o, base.run.ms);
    const arid = aridFrom(regexOption(o.arid, ARID_DEFAULT, '--arid'), repoConfig.arid);
    const notArid = regexOption(o.notArid, NOT_ARID_DEFAULT, '--not-arid');
    let budget = Number(o.max ?? defaultMax(o.runnerName));
    const rows = [];
    let counter = 0;
    for (const target of targets) {
      const rel = relative(o.root, target.abs).split('\\').join('/');
      const checker = new FileChecker(ts, o.root, target.abs, o.tsconfig);
      const { sf, checker: typeChecker } = checker.originalProgram();
      const { lineSet } = scopeFor(ts, sf, target, o, null);
      const original = originals.get(target.abs);
      const candidates = generateRefactors(ts, typeChecker, sf, { lineSet, arid, notArid, transforms: o.transforms });
      const valid = [];
      for (const c of candidates) {
        counter += 1;
        const text = applyEdits(original, c.edits);
        const patch = diffPatch(original, text);
        const row = { id: `R${counter}`, transform: c.transform, file: rel, line: c.line, description: c.description, original: patch.original, replacement: patch.mutant };
        const diagnostics = checker.newDiagnostics(text);
        if (diagnostics.length) rows.push({ ...row, verdict: 'INVALID', why: diagnostics.slice(0, 2).join(' | '), failing: [], excerpt: '' });
        else valid.push({ ...c, row });
      }
      const runOne = async (edits) => {
        const text = applyEdits(original, edits);
        const patch = diffPatch(original, text);
        return (await runOnce(o, session, [{ file: target.abs, text: withMarker(text), patches: [patch, { mutant: `\n${MARKER}\n`, original: '' }] }], timeoutMs, re)).verdict;
      };
      const record = (c, v) => {
        const green = v.verdict === 'SURVIVED';
        const verdict = green ? 'STAYED_GREEN' : v.verdict === 'TIMEOUT' ? 'TIMEOUT' : 'CHANGE_DETECTOR';
        const reason = { KILLED: 'assertion', KILLED_RUNTIME: 'runtime', KILLED_SNAPSHOT: 'snapshot', KILLED_WRONG_REASON: 'wrong-reason' }[v.verdict] ?? null;
        rows.push({ ...c.row, verdict, reason, why: v.why, failing: v.failing ?? [], excerpt: v.excerpt ?? '' });
        if (!o.quiet) process.stderr.write(`  ${c.row.id} ${c.transform} ${rel}:${c.line} ${verdict}\n`);
      };
      // One run per transform kind (non-overlapping edits together); a red group is split to name the culprit.
      for (const kind of [...new Set(valid.map((c) => c.transform))]) {
        let pending = valid.filter((c) => c.transform === kind);
        while (pending.length) {
          const group = [];
          const rest = [];
          for (const c of pending) (group.some((g) => overlaps(g.edits, c.edits)) ? rest : group).push(c);
          pending = rest;
          const edits = group.flatMap((c) => c.edits);
          const groupValid = group.length === 1 || checker.newDiagnostics(applyEdits(original, edits)).length === 0;
          if (budget <= 0) {
            for (const c of group) rows.push({ ...c.row, verdict: 'NOT_RUN', why: 'run budget (--max) exhausted', failing: [], excerpt: '' });
            continue;
          }
          let v = null;
          if (groupValid) {
            budget -= 1;
            v = await runOne(edits);
            if (v.verdict === 'SURVIVED' || group.length === 1) {
              for (const c of group) record(c, v);
              continue;
            }
          }
          for (const c of group) {
            if (budget <= 0) {
              rows.push({ ...c.row, verdict: 'NOT_RUN', why: 'group red; run budget (--max) exhausted before this one ran alone', failing: [], excerpt: '' });
              continue;
            }
            budget -= 1;
            record(c, await runOne(c.edits));
          }
        }
      }
    }
    assertRestored(originals);
    rows.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    const count = (v) => rows.filter((r) => r.verdict === v).length;
    const summary = {
      refactors: rows.length,
      counts: Object.fromEntries(['STAYED_GREEN', 'CHANGE_DETECTOR', 'TIMEOUT', 'INVALID', 'NOT_RUN'].map((v) => [v, count(v)])),
      changeDetectorTests: [...new Set(rows.filter((r) => r.verdict === 'CHANGE_DETECTOR').flatMap((r) => r.failing))],
    };
    return {
      tool: 'break-probe', command: 'refactor', runner: o.runnerName, root: o.root, tests: o.test, name: o.name ?? null,
      baseline: { ms: base.run.ms, tests: base.verdict.selected ?? [] }, summary, refactors: rows,
      exitCode: summary.counts.CHANGE_DETECTOR > 0 ? EXIT.SURVIVORS : EXIT.OK,
    };
  } finally {
    session.close();
  }
}

// ---------------------------------------------------------------- fail-to-pass (rule A11)

function changedSources(o) {
  const git = (...args) => spawnSync('git', args, { cwd: o.root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (o.sources.length) return o.sources.map((s) => relative(o.root, resolve(o.root, s)).split('\\').join('/'));
  const diff = git('diff', '--name-only', '--relative', o.base, '--', '.');
  if (diff.error) throw new Stop(2, `git is not available: ${diff.error.message}`);
  if (diff.status !== 0) throw new Stop(2, `git diff ${o.base} failed: ${diff.stderr.trim()}`);
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', '.').stdout;
  const list = [...diff.stdout.split('\n'), ...untracked.split('\n')].filter(Boolean);
  return [...new Set(list)].filter((f) => CODE_RE.test(f) && !SPEC_RE.test(f) && !TEST_DIR_RE.test(f) && !f.endsWith('.d.ts'));
}

export async function failToPass(o) {
  const re = prepare(o);
  if (!o.base) throw new Stop(2, '--base <ref|tree> is required');
  const session = new Session(o.root, { o });
  try {
    const changed = changedSources(o);
    if (changed.length === 0) throw new Stop(2, `no changed source files against ${o.base}`);
    assertNotMainCheckout(o.root, changed.map((rel) => resolve(o.root, rel)));
    const swaps = [];
    const added = [];
    const deleted = [];
    for (const rel of changed) {
      const shown = spawnSync('git', ['show', `${o.base}:./${rel}`], { cwd: o.root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      const abs = resolve(o.root, rel);
      if (shown.status !== 0) added.push(rel); // new file: reverting it means a module-not-found red
      else if (!existsSync(abs)) deleted.push(rel);
      else swaps.push({ file: abs, text: withMarker(shown.stdout), patches: [] });
    }
    assertNoMarker(swaps.map((s) => s.file));
    const originals = new Map(swaps.map((s) => [s.file, readFileSync(s.file, 'utf8')]));
    const green = await runTests(o, { timeoutMs: baselineTimeout(o), slot: session.slot });
    const greenVerdict = verdictOf(green, re);
    if (!isGreen(greenVerdict)) throw new Stop(3, `the test is not green on the current source (${greenVerdict.verdict}): ${greenVerdict.why}`);
    const result = { tool: 'break-probe', command: 'fail-to-pass', runner: o.runnerName, root: o.root, tests: o.test, name: o.name ?? null, base: o.base, keptNew: added, keptDeleted: deleted };
    if (swaps.length === 0) {
      return {
        ...result, verdict: 'UNPROVABLE_BY_REVERT', reverted: [],
        why: 'every changed source file is new; run "probe" on the new functions instead (EMPTY_BODY and per-line mutants)', exitCode: EXIT.SURVIVORS,
      };
    }
    const timeoutMs = perRunTimeout(o, green.ms);
    session.slot.apply(swaps);
    let red;
    try {
      red = await runTests(o, { timeoutMs, slot: session.slot });
    } finally {
      session.slot.restore();
    }
    assertRestored(originals);
    const redVerdict = verdictOf(red, re);
    const after = verdictOf(await runTests(o, { timeoutMs, slot: session.slot }), re);
    const proven = redVerdict.verdict === 'KILLED' && isGreen(after);
    const verdict = proven ? 'FAIL_TO_PASS_PROVEN' : redVerdict.verdict === 'SURVIVED' ? 'PASSES_WITHOUT_CHANGE' : !isGreen(after) ? 'NOT_GREEN_AFTER' : `RED_FOR_WRONG_REASON:${redVerdict.verdict}`;
    return {
      ...result, verdict, reverted: swaps.map((s) => relative(o.root, s.file).split('\\').join('/')),
      red: { verdict: redVerdict.verdict, why: redVerdict.why, failing: redVerdict.failing, excerpt: redVerdict.excerpt },
      greenAgain: isGreen(after), exitCode: proven ? EXIT.OK : EXIT.SURVIVORS,
    };
  } finally {
    session.close();
  }
}

// ---------------------------------------------------------------- output

const pad = (s, n) => String(s ?? '').padEnd(n).slice(0, n);

function printProbe(out) {
  const lines = [`${pad('id', 5)} ${pad('operator', 14)} ${pad('where', 34)} ${pad('verdict', 19)} detail`];
  for (const r of out.mutants) {
    lines.push(`${pad(r.id, 5)} ${pad(r.operator, 14)} ${pad(`${r.file}:${r.line}`, 34)} ${pad(r.verdict, 19)} ${r.description}${r.why ? ` :: ${String(r.why).slice(0, 100)}` : ''}`);
  }
  const s = out.summary;
  lines.push('');
  lines.push(`${s.mutants} mutants: ${Object.entries(s.counts).filter(([, n]) => n).map(([v, n]) => `${v} ${n}`).join(', ') || 'none'}`);
  lines.push(`unproven (survivors${s.strict ? ' + KILLED_RUNTIME' : ''}): ${s.unproven}; score ${s.score ?? 'n/a'}${s.pseudoTested.length ? `; pseudo-tested: ${s.pseudoTested.join(', ')}` : ''}`);
  if (s.targetNotCovered) lines.push(`targetNotCovered: ${s.why}`);
  if (!out.gate) lines.push('no coverage gate: a SURVIVED mutant may be code the tests never execute');
  return lines.join('\n');
}

function printRefactor(out) {
  const lines = [`${pad('id', 5)} ${pad('transform', 15)} ${pad('where', 34)} ${pad('verdict', 16)} detail`];
  for (const r of out.refactors) {
    lines.push(`${pad(r.id, 5)} ${pad(r.transform, 15)} ${pad(`${r.file}:${r.line}`, 34)} ${pad(r.verdict, 16)} ${r.description}${r.verdict !== 'STAYED_GREEN' && r.why ? ` :: ${String(r.why).slice(0, 100)}` : ''}`);
  }
  const s = out.summary;
  lines.push('');
  lines.push(`${s.refactors} refactors: ${Object.entries(s.counts).filter(([, n]) => n).map(([v, n]) => `${v} ${n}`).join(', ') || 'none'}`);
  if (s.changeDetectorTests.length) lines.push(`change detectors (red on a behavior-preserving refactor): ${s.changeDetectorTests.join(' | ')}`);
  return lines.join('\n');
}

function printFailToPass(out) {
  const lines = [`fail-to-pass against ${out.base}: ${out.verdict}`];
  if (out.reverted?.length) lines.push(`reverted to base: ${out.reverted.join(', ')}`);
  if (out.keptNew?.length) lines.push(`new files kept (cannot be reverted): ${out.keptNew.join(', ')}`);
  if (out.red) lines.push(`on the base code: ${out.red.verdict} ${out.red.why ?? ''}`);
  if (out.why) lines.push(out.why);
  return lines.join('\n');
}

function writeJson(path, value) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(resolve(path), `${JSON.stringify(value, null, 2)}\n`);
}

/** The --json path from raw argv, for the error report when the arguments themselves do not parse. */
function jsonPathFrom(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json' && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
    if (argv[i].startsWith('--json=')) return argv[i].slice('--json='.length);
  }
  return null;
}

/** Every exit, error ones included, leaves the --json file: callers never read a stale or missing result. */
export async function main(argv) {
  try {
    return await mainInner(argv);
  } catch (error) {
    const path = jsonPathFrom(argv);
    if (path) {
      const code = error instanceof Stop ? error.code : EXIT.SETUP;
      try {
        writeJson(path, { tool: 'break-probe', command: argv[0] ?? null, exitCode: code, error: error instanceof Stop ? error.message : String(error?.stack ?? error), ...(error?.details ?? {}) });
      } catch (writeError) {
        process.stderr.write(`break-probe: could not write ${path}: ${writeError.message}\n`);
      }
    }
    throw error;
  }
}

async function mainInner(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv[0] === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return EXIT.OK;
  }
  const o = parseArgs(argv);
  if (o.command === 'recover') {
    const release = acquireLock(o.root);
    try {
      const result = recover(o.root);
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } finally {
      release();
    }
    return EXIT.OK;
  }
  const commands = { probe: [probe, printProbe], 'fail-to-pass': [failToPass, printFailToPass], f2p: [failToPass, printFailToPass], refactor: [refactor, printRefactor] };
  const entry = commands[o.command];
  if (!entry) throw new Stop(2, `unknown command ${o.command} (probe, fail-to-pass, refactor, recover)`);
  const out = await entry[0](o);
  if (o.json) writeJson(o.json, out);
  process.stdout.write(`${entry[1](out)}\n`);
  return out.exitCode;
}

const invokedDirectly = (() => {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`break-probe: ${error instanceof Stop ? error.message : error.stack ?? error}\n`);
      process.exitCode = error instanceof Stop ? error.code : EXIT.SETUP;
    },
  );
}
