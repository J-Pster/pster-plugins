#!/usr/bin/env node
/**
 * Behavior contract gate. Zero dependencies (the `ts-throw-sites` extractor loads the target
 * repo's own `typescript`).
 *
 *   Gap = Expected \ ProvenClaims \ Exclusions \ KnownGaps = 0
 *
 * Expected is extracted from the code (rejection sites, routes, entry points). A claim covers
 * extracted items and is bound to a proof (the tests whose title carries `[claim:<id>]`) and a
 * control (a named mutation that must make that proof fail). Exit codes: 0 clean, 1 policy
 * failure, 2 setup error.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MUTANT_MARKER = '/* behavior-contract-mutant */';
const POLARITIES = ['positive', 'negative', 'resilience'];
const REGISTRIES = ['exclusions', 'knownGaps'];
const CEILINGS = ['knownGaps', 'waivedControls', 'pendingClaims'];
const REPORT_SOURCES = ['file', 'stdout'];

export class SetupError extends Error {}

function fail(message) {
  throw new SetupError(message);
}

function readSource(root, rel) {
  const abs = resolve(root, rel);
  if (!existsSync(abs)) fail(`file not found: ${rel}`);
  return readFileSync(abs, 'utf8');
}

function requireArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${label} must be a non-empty string`);
  }
  return value;
}

export function loadContract(contractPath) {
  const abs = resolve(contractPath);
  if (!existsSync(abs)) fail(`contract not found: ${contractPath}`);
  let contract;
  try {
    contract = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    fail(`contract is not valid JSON: ${error.message}`);
  }
  requireText(contract.feature, 'feature');
  requireArray(contract.dimensions, 'dimensions');
  requireArray(contract.claims, 'claims');
  for (const name of [...REGISTRIES, 'pendingClaims', 'rules']) {
    contract[name] = requireArray(contract[name] ?? [], name);
  }
  contract.ceilings = contract.ceilings ?? {};
  contract.runners = contract.runners ?? {};
  for (const dimension of contract.dimensions) {
    requireText(dimension.id, 'dimension.id');
    requireArray(dimension.files, `dimension ${dimension.id}.files`);
    if (!Number.isInteger(dimension.minCount) || dimension.minCount < 1) {
      fail(`dimension ${dimension.id}.minCount must be a positive integer`);
    }
    requireText(dimension.canary, `dimension ${dimension.id}.canary`);
  }
  for (const claim of contract.claims) {
    requireText(claim.id, 'claim.id');
    requireText(claim.statement, `claim ${claim.id}.statement`);
    if (!POLARITIES.includes(claim.polarity)) {
      fail(`claim ${claim.id}.polarity must be one of ${POLARITIES.join(', ')}`);
    }
    claim.covers = requireArray(claim.covers ?? [], `claim ${claim.id}.covers`);
    const proof = claim.proof ?? {};
    requireText(proof.runner, `claim ${claim.id}.proof.runner`);
    requireText(proof.file, `claim ${claim.id}.proof.file`);
    if (!contract.runners[proof.runner]) {
      fail(`claim ${claim.id} uses unknown runner "${proof.runner}"`);
    }
    const control = claim.control ?? {};
    if (control.waived === undefined) {
      requireText(control.file, `claim ${claim.id}.control.file`);
      requireText(control.find, `claim ${claim.id}.control.find`);
      if (typeof control.replace !== 'string') {
        fail(`claim ${claim.id}.control.replace must be a string`);
      }
      if (control.find === control.replace) {
        fail(`claim ${claim.id}.control changes nothing`);
      }
    } else {
      requireText(control.waived, `claim ${claim.id}.control.waived`);
    }
  }
  for (const name of REGISTRIES) {
    for (const entry of contract[name]) {
      requireText(entry.item, `${name}[].item`);
      requireText(entry.reason, `${name} ${entry.item}.reason`);
    }
  }
  for (const pending of contract.pendingClaims) {
    requireText(pending.id, 'pendingClaims[].id');
    requireText(pending.statement, `pendingClaims ${pending.id}.statement`);
    requireText(pending.reason, `pendingClaims ${pending.id}.reason`);
  }
  for (const [name, runner] of Object.entries(contract.runners)) {
    requireArray(runner.run, `runner ${name}.run`);
    requireArray(runner.filter ?? [], `runner ${name}.filter`);
    if (!REPORT_SOURCES.includes(runner.report ?? 'file')) {
      fail(`runner ${name}.report must be one of ${REPORT_SOURCES.join(', ')}`);
    }
    if (runner.report !== 'stdout' && !runner.run.some((arg) => arg.includes('{report}'))) {
      fail(`runner ${name}.run needs a {report} placeholder (or "report": "stdout")`);
    }
    if (!runner.run.includes('{files}') && !runner.run.some((arg) => arg.includes('{file}'))) {
      fail(`runner ${name}.run needs a {files} argument or an argument with {file}`);
    }
    for (const [key, value] of Object.entries(runner.env ?? {})) {
      if (typeof value !== 'string') fail(`runner ${name}.env.${key} must be a string`);
    }
    if (runner.watch !== undefined) {
      requireArray(runner.watch.run, `runner ${name}.watch.run`);
      requireText(runner.watch.buildFailed, `runner ${name}.watch.buildFailed`);
      if (runner.watch.runStarted !== undefined) requireText(runner.watch.runStarted, `runner ${name}.watch.runStarted`);
      if (!runner.watch.run.includes('{files}') && !runner.watch.run.some((arg) => arg.includes('{file}'))) {
        fail(`runner ${name}.watch.run needs a {files} argument or an argument with {file}`);
      }
    }
    if (runner.suiteName !== undefined) {
      requireText(runner.suiteName.pattern, `runner ${name}.suiteName.pattern`);
      requireText(runner.suiteName.template, `runner ${name}.suiteName.template`);
    }
  }
  return { contract, root: resolve(dirname(abs), contract.root ?? '.') };
}

function loadTypescript(root) {
  const candidates = [join(root, 'package.json'), join(process.cwd(), 'package.json')];
  for (const from of candidates) {
    try {
      return createRequire(from)('typescript');
    } catch {
      // try the next resolution root
    }
  }
  if (process.env.BEHAVIOR_CONTRACT_TYPESCRIPT) {
    return createRequire(import.meta.url)(process.env.BEHAVIOR_CONTRACT_TYPESCRIPT);
  }
  return fail('extractor ts-throw-sites needs the "typescript" package in the target repo');
}

function enclosingName(ts, sourceFile, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isConstructorDeclaration(current)) return 'constructor';
    const isNamedFunction =
      ts.isMethodDeclaration(current) ||
      ts.isFunctionDeclaration(current) ||
      ts.isGetAccessorDeclaration(current) ||
      ts.isSetAccessorDeclaration(current);
    if (isNamedFunction && current.name) return current.name.getText(sourceFile);
    const isAnonymous = ts.isArrowFunction(current) || ts.isFunctionExpression(current);
    const owner = current.parent;
    const ownerIsNamed =
      owner &&
      (ts.isVariableDeclaration(owner) ||
        ts.isPropertyDeclaration(owner) ||
        ts.isPropertyAssignment(owner));
    if (isAnonymous && ownerIsNamed) return owner.name.getText(sourceFile);
  }
  return '<module>';
}

function describeThrown(ts, sourceFile, expression, ignoreRethrow) {
  let thrown = expression;
  while (ts.isAwaitExpression(thrown) || ts.isParenthesizedExpression(thrown)) {
    thrown = thrown.expression;
  }
  if (ts.isIdentifier(thrown)) return ignoreRethrow ? null : `rethrow:${thrown.text}`;
  if (ts.isNewExpression(thrown)) {
    return thrown.expression.getText(sourceFile).split('.').pop();
  }
  if (ts.isCallExpression(thrown)) {
    const callee = thrown.expression.getText(sourceFile).split('.').pop();
    const literals = thrown.arguments
      .filter((argument) => ts.isStringLiteralLike(argument))
      .map((argument) => argument.text);
    return [callee, ...literals].join(':');
  }
  return 'expression';
}

function extractThrowSites(ts, rel, text, dimension) {
  const sourceFile = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
  const ordinals = new Map();
  const items = [];
  const visit = (node) => {
    if (ts.isThrowStatement(node)) {
      const thrown = describeThrown(
        ts,
        sourceFile,
        node.expression,
        dimension.ignoreRethrow === true,
      );
      if (thrown !== null) {
        const stem = `${rel}#${enclosingName(ts, sourceFile, node)}#${thrown}`;
        const ordinal = (ordinals.get(stem) ?? 0) + 1;
        ordinals.set(stem, ordinal);
        items.push(`${stem}#${ordinal}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return items;
}

function extractRegex(rel, text, dimension) {
  requireText(dimension.pattern, `dimension ${dimension.id}.pattern`);
  const template = dimension.template ?? '$1';
  const items = [];
  for (const match of text.matchAll(new RegExp(dimension.pattern, 'gm'))) {
    const rendered = template.replace(/\$(\d)/g, (_, index) => match[Number(index)] ?? '');
    items.push(dimension.perFile === true ? `${rel}#${rendered}` : rendered);
  }
  return items;
}

export function extractItems(contract, root) {
  let ts = null;
  const items = new Map();
  for (const dimension of contract.dimensions) {
    const found = [];
    for (const rel of dimension.files) {
      const text = readSource(root, rel);
      if (dimension.extractor === 'ts-throw-sites') {
        ts = ts ?? loadTypescript(root);
        found.push(...extractThrowSites(ts, rel, text, dimension));
      } else if (dimension.extractor === 'regex') {
        found.push(...extractRegex(rel, text, dimension));
      } else {
        fail(`dimension ${dimension.id} has unknown extractor "${dimension.extractor}"`);
      }
    }
    const unique = [...new Set(found)];
    if (unique.length < dimension.minCount) {
      fail(
        `dimension ${dimension.id} found ${unique.length} items, below minCount ${dimension.minCount}: the extractor or its file list is broken`,
      );
    }
    if (!unique.includes(dimension.canary)) {
      fail(`dimension ${dimension.id} did not find its canary "${dimension.canary}"`);
    }
    for (const item of unique) items.set(`${dimension.id}:${item}`, dimension.id);
  }
  return items;
}

function countOccurrences(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    count += 1;
  }
  return count;
}

export function claimTag(claimId) {
  return `[claim:${claimId}]`;
}

/**
 * Claim ids of the other contracts in the same folder, keyed by id with the defining feature. A
 * proof file may serve several contracts, so a tag one of them defines is not stale for the others.
 */
export function siblingClaimIds(contractPath) {
  const own = resolve(contractPath);
  const ids = new Map();
  for (const name of readdirSync(dirname(own)).sort()) {
    const file = join(dirname(own), name);
    if (!name.endsWith('.contract.json') || file === own) continue;
    const { contract } = loadContract(file);
    for (const claim of contract.claims) ids.set(claim.id, contract.feature);
  }
  return ids;
}

/**
 * Static lane: no test is run. Returns the extracted items and every policy problem.
 * `options.siblingClaimIds` (see `siblingClaimIds`) names the claims other contracts define.
 */
export function evaluate(contract, root, options = {}) {
  const siblings = options.siblingClaimIds ?? new Map();
  const problems = [];
  const report = (kind, id, detail) => problems.push({ kind, id, detail });
  const items = extractItems(contract, root);

  const coveredBy = new Map();
  const claimIds = new Set();
  for (const claim of contract.claims) {
    if (claimIds.has(claim.id)) report('DUPLICATE_CLAIM', claim.id, 'claim id is used twice');
    if (siblings.has(claim.id)) {
      report('DUPLICATE_CLAIM', claim.id, `claim id is also defined by contract ${siblings.get(claim.id)}`);
    }
    claimIds.add(claim.id);
    for (const item of claim.covers) {
      if (!items.has(item)) {
        report('STALE_COVER', claim.id, `covers "${item}", which is no longer extracted`);
        continue;
      }
      coveredBy.set(item, [...(coveredBy.get(item) ?? []), claim]);
    }

    if (!existsSync(resolve(root, claim.proof.file))) {
      report('PROOF_FILE_MISSING', claim.id, claim.proof.file);
    } else if (!readSource(root, claim.proof.file).includes(claimTag(claim.id))) {
      report(
        'PROOF_TAG_MISSING',
        claim.id,
        `no test title in ${claim.proof.file} carries ${claimTag(claim.id)}`,
      );
    }

    if (claim.control.waived === undefined) {
      const occurrences = countOccurrences(readSource(root, claim.control.file), claim.control.find);
      if (occurrences !== 1) {
        report(
          'CONTROL_STALE',
          claim.id,
          `control.find occurs ${occurrences} times in ${claim.control.file} (must be exactly 1)`,
        );
      }
    }
  }

  for (const rel of new Set(contract.claims.map((claim) => claim.proof.file))) {
    if (!existsSync(resolve(root, rel))) continue;
    for (const match of readSource(root, rel).matchAll(/\[claim:([^\]\s]+)\]/g)) {
      if (!claimIds.has(match[1]) && !siblings.has(match[1])) {
        report('STALE_TAG', match[1], `${rel} tags a claim no contract in this folder defines`);
      }
    }
  }

  const registered = new Map();
  for (const name of REGISTRIES) {
    for (const entry of contract[name]) {
      if (!items.has(entry.item)) {
        report('STALE_REGISTRY', entry.item, `${name} entry matches no extracted item`);
      } else if (coveredBy.has(entry.item)) {
        report('REDUNDANT_REGISTRY', entry.item, `${name} entry is already covered by a claim`);
      } else if (registered.has(entry.item)) {
        report('REDUNDANT_REGISTRY', entry.item, `listed in ${registered.get(entry.item)} and ${name}`);
      }
      registered.set(entry.item, name);
    }
  }
  for (const item of items.keys()) {
    if (!coveredBy.has(item) && !registered.has(item)) {
      report('UNCOVERED', item, 'no claim, exclusion or known gap');
    }
  }

  for (const rule of contract.rules) {
    for (const [item, dimension] of items) {
      if (dimension !== rule.dimension || registered.has(item)) continue;
      const polarities = new Set((coveredBy.get(item) ?? []).map((claim) => claim.polarity));
      for (const polarity of rule.requirePolarities ?? []) {
        if (!polarities.has(polarity)) {
          report('POLARITY_MISSING', item, `no ${polarity} claim covers it`);
        }
      }
    }
  }

  const sizes = {
    knownGaps: contract.knownGaps.length,
    waivedControls: contract.claims.filter((claim) => claim.control.waived !== undefined).length,
    pendingClaims: contract.pendingClaims.length,
  };
  for (const name of CEILINGS) {
    const ceiling = contract.ceilings[name] ?? 0;
    if (sizes[name] > ceiling) {
      report('CEILING_EXCEEDED', name, `${sizes[name]} entries, ceiling is ${ceiling}`);
    } else if (sizes[name] < ceiling) {
      report('CEILING_NOT_LOWERED', name, `${sizes[name]} entries, lower the ceiling from ${ceiling}`);
    }
  }

  const watched = new Set(contract.dimensions.flatMap((dimension) => dimension.files));
  for (const claim of contract.claims) {
    if (claim.control.waived === undefined) watched.add(claim.control.file);
  }
  for (const rel of watched) {
    if (readSource(root, rel).includes(MUTANT_MARKER)) {
      report('MUTANT_LEFT_BEHIND', rel, 'a control mutation is still applied to this file');
    }
  }

  return { items, coveredBy, registered, problems, sizes };
}

function journalPath(root) {
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16);
  return join(tmpdir(), `behavior-contract-${key}.journal.json`);
}

/** Restores a source file a previous run left mutated (crash or kill). */
export function recoverJournal(root) {
  const path = journalPath(root);
  if (!existsSync(path)) return null;
  const journal = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(journal.file, journal.original);
  rmSync(path);
  return journal.file;
}

function withMutation(root, control, run) {
  const slot = new MutationSlot(root);
  try {
    slot.apply(control);
    return run();
  } finally {
    slot.restore();
  }
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The Jest-shaped report a runner printed to stdout, possibly after build output. Scans from the
 * last line that opens an object, so earlier log lines that look like JSON do not win. Null when
 * stdout holds no report (the build failed before any test ran).
 */
export function reportFromStdout(stdout) {
  const starts = [];
  for (let at = stdout.indexOf('{'); at !== -1; at = stdout.indexOf('{', at + 1)) {
    if (at === 0 || stdout[at - 1] === '\n') starts.push(at);
  }
  for (const start of starts.reverse()) {
    const rest = stdout.slice(start);
    for (const candidate of [rest, rest.slice(0, rest.indexOf('\n') + 1 || rest.length)]) {
      try {
        const parsed = JSON.parse(candidate);
        if (Array.isArray(parsed?.testResults)) return parsed;
      } catch {
        // not the report: try the next candidate
      }
    }
  }
  return null;
}

/**
 * True when a reported suite is the proof file `rel`. By default the suite name is the absolute
 * path of the file. A runner that bundles each test file before running it (Angular's unit-test
 * builder) reports the bundle instead: `suiteName` rewrites the proof path into the bundle's base
 * name (`pattern` -> `template`, then every `/` becomes `pathSeparator`).
 */
export function suiteMatchesFile(root, runner, suiteName, rel) {
  if (runner.suiteName === undefined) return resolve(root, rel) === resolve(suiteName);
  const { pattern, template, pathSeparator } = runner.suiteName;
  const rewritten = rel.replace(new RegExp(pattern), template);
  const expected = pathSeparator === undefined ? rewritten : rewritten.split('/').join(pathSeparator);
  return basename(suiteName) === expected;
}

/** Runs one runner over `files` and returns, per file, the status of every executed test. */
function runRunner(root, runner, files, tag) {
  const workdir = mkdtempSync(join(tmpdir(), 'behavior-contract-'));
  const reportPath = join(workdir, 'report.json');
  try {
    const args = runnerArgs(runner.run, files, reportPath);
    if (tag !== null) {
      const pattern = escapeRegex(tag);
      args.push(...(runner.filter ?? []).map((arg) => arg.replace('{pattern}', pattern)));
    }
    const [command, ...rest] = args;
    const spawned = spawnSync(command, rest, {
      cwd: resolve(root, runner.cwd ?? '.'),
      env: { ...process.env, ...runner.env },
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: (runner.timeoutSeconds ?? 600) * 1000,
    });
    if (spawned.error) fail(`runner could not start: ${spawned.error.message}`);
    let report;
    if (runner.report === 'stdout') {
      // No report means nothing ran (a mutant that does not compile): every claim reads 'not-run'.
      report = reportFromStdout(spawned.stdout ?? '') ?? { testResults: [] };
    } else {
      if (!existsSync(reportPath)) {
        fail(`runner wrote no report (exit ${spawned.status}): ${(spawned.stderr ?? '').slice(-2000)}`);
      }
      report = JSON.parse(readFileSync(reportPath, 'utf8'));
    }
    return assertionsByFile(root, runner, files, report);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}

/**
 * One long-lived runner in watch mode (`runner.watch`), for a runner whose start costs far more
 * than a rerun (a bundling builder: one build, then incremental rebuilds). It starts once over
 * every proof file, prints one Jest-shaped JSON report per line after each run, and reruns on its
 * own when a source file changes. `next()` blocks until the next report or build failure.
 */
class WatchSession {
  constructor(root, runner, files) {
    this.root = root;
    this.runner = runner;
    this.files = files;
    this.workdir = mkdtempSync(join(tmpdir(), 'behavior-contract-watch-'));
    this.logPath = join(this.workdir, 'output.log');
    this.offset = 0;
    this.buildFailed = new RegExp(runner.watch.buildFailed);
    this.runStarted = runner.watch.runStarted === undefined ? null : new RegExp(runner.watch.runStarted);
    this.inFlight = false;
    const [command, ...rest] = runnerArgs(runner.watch.run, files, '');
    const fd = openSync(this.logPath, 'w');
    try {
      this.child = spawn(command, rest, {
        cwd: resolve(root, runner.cwd ?? '.'),
        env: { ...process.env, ...runner.env },
        detached: process.platform !== 'win32',
        stdio: ['ignore', fd, fd],
        windowsHide: true,
      });
    } finally {
      closeSync(fd);
    }
    this.child.on('error', () => {});
    this.child.unref();
    this.onExit = () => this.kill();
    // Stops the runner on Ctrl+C or a kill; exits unless a mutation handler still has a file to restore.
    this.onSignal = () => {
      this.kill();
      if (process.listenerCount('SIGINT') + process.listenerCount('SIGTERM') === 0) process.exit(130);
    };
    process.once('exit', this.onExit);
    process.once('SIGINT', this.onSignal);
    process.once('SIGTERM', this.onSignal);
  }

  /** The next event the runner printed: a report, a build failure, or a timeout. */
  next(timeoutSeconds) {
    const deadline = Date.now() + timeoutSeconds * 1000;
    for (;;) {
      const event = this.poll();
      if (event !== null) return event;
      if (Date.now() > deadline) return { kind: 'timeout' };
      sleepMilliseconds(40);
    }
  }

  poll() {
    const buffer = readFileSync(this.logPath);
    for (;;) {
      const end = buffer.indexOf(0x0a, this.offset);
      if (end === -1) return null;
      const line = buffer.toString('utf8', this.offset, end);
      this.offset = end + 1;
      if (line.startsWith('{')) {
        try {
          const report = JSON.parse(line);
          if (Array.isArray(report?.testResults)) {
            this.inFlight = false;
            return { kind: 'report', assertions: assertionsByFile(this.root, this.runner, this.files, report) };
          }
        } catch {
          // a log line that opens with a brace: not the report
        }
      }
      if (this.buildFailed.test(line)) {
        this.inFlight = false;
        return { kind: 'build-failed' };
      }
      if (this.runStarted?.test(line)) this.inFlight = true;
    }
  }

  /**
   * Waits until the runner is idle, and drops what it printed meanwhile: nothing new for
   * `settleMilliseconds` and no run in flight (`runStarted` seen without its report). A watcher
   * may see one write as two changes and run twice: the second report must never be read as the
   * verdict of the next write. False when the runner does not go idle.
   */
  settle() {
    const quiet = this.runner.watch.settleMilliseconds ?? 300;
    let since = Date.now();
    const deadline = since + (this.runner.watch.cycleTimeoutSeconds ?? 120) * 1000;
    for (;;) {
      const before = this.offset;
      while (this.poll() !== null);
      const size = statSync(this.logPath).size;
      if (this.offset !== before || size !== this.seenSize) since = Date.now();
      this.seenSize = size;
      if (!this.inFlight && Date.now() - since >= quiet) return true;
      if (Date.now() > deadline) return false;
      sleepMilliseconds(40);
    }
  }

  kill() {
    if (this.child === null) return;
    const pid = this.child.pid;
    this.child = null;
    process.off('exit', this.onExit);
    process.off('SIGINT', this.onSignal);
    process.off('SIGTERM', this.onSignal);
    if (pid !== undefined) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F']);
        else process.kill(-pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    rmSync(this.workdir, { recursive: true, force: true });
  }
}

function sleepMilliseconds(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function runnerArgs(template, files, reportPath) {
  const args = [];
  for (const arg of template) {
    if (arg === '{files}') args.push(...files);
    else if (arg.includes('{file}')) args.push(...files.map((file) => arg.replace('{file}', file)));
    else args.push(arg.replace('{report}', reportPath));
  }
  return args;
}

function assertionsByFile(root, runner, files, report) {
  const assertions = new Map();
  for (const suite of report.testResults ?? []) {
    const file = files.find((rel) => suiteMatchesFile(root, runner, suite.name, rel));
    if (file !== undefined) assertions.set(file, suite.assertionResults ?? []);
  }
  return assertions;
}

/**
 * Holds one source file mutated at a time, with the journal and signal handlers that restore it.
 * `apply` on the file that is already mutated swaps the mutant in a single write, so a watching
 * runner sees one change.
 */
class MutationSlot {
  constructor(root) {
    this.root = root;
    this.journal = journalPath(root);
    this.abs = null;
    this.original = null;
    this.onSignal = () => {
      this.restore();
      process.exit(130);
    };
  }

  holds(control) {
    return this.abs !== null && this.abs === resolve(this.root, control.file);
  }

  apply(control) {
    if (!this.holds(control)) {
      this.restore();
      this.abs = resolve(this.root, control.file);
      this.original = readFileSync(this.abs, 'utf8');
      writeFileSync(this.journal, JSON.stringify({ file: this.abs, original: this.original }));
      process.once('SIGINT', this.onSignal);
      process.once('SIGTERM', this.onSignal);
    }
    writeFileSync(this.abs, this.original.replace(control.find, () => `${control.replace} ${MUTANT_MARKER}`));
  }

  /** True when a file was restored. */
  restore() {
    if (this.abs === null) return false;
    writeFileSync(this.abs, this.original);
    rmSync(this.journal, { force: true });
    process.off('SIGINT', this.onSignal);
    process.off('SIGTERM', this.onSignal);
    this.abs = null;
    this.original = null;
    return true;
  }
}

/** 'passed' when every test tagged for the claim passed, 'failed' when one failed, else 'not-run'. */
function claimStatus(assertions, claim) {
  const tagged = (assertions.get(claim.proof.file) ?? []).filter(
    (assertion) =>
      assertion.fullName.includes(claimTag(claim.id)) &&
      ['passed', 'failed'].includes(assertion.status),
  );
  if (tagged.length === 0) return 'not-run';
  return tagged.every((assertion) => assertion.status === 'passed') ? 'passed' : 'failed';
}

/** Slow lane: runs every proof, then every control. Returns per-claim outcomes. */
/**
 * Parses `<index>/<count>` (1-based). Shards split the claims of a contract by position, so the
 * shards of one count are disjoint and together cover every claim: a CI matrix can run them in
 * separate checkouts when one process would take too long.
 */
export function parseShard(text) {
  const match = /^(\d+)\/(\d+)$/.exec(text);
  const index = match ? Number(match[1]) : 0;
  const count = match ? Number(match[2]) : 0;
  if (index < 1 || index > count) fail(`--shard must be <index>/<count> with 1 <= index <= count, got "${text}"`);
  return { index, count };
}

export function prove(contract, root, options = {}) {
  const selected = contract.claims.filter(
    (claim, position) =>
      (options.only === undefined || options.only.includes(claim.id)) &&
      (options.shard === undefined || position % options.shard.count === options.shard.index - 1),
  );
  const log = options.log ?? (() => {});
  const outcomes = new Map(selected.map((claim) => [claim.id, { id: claim.id, proof: 'not-run', control: 'skipped' }]));

  for (const [name, runner] of Object.entries(contract.runners)) {
    const claims = selected.filter((claim) => claim.proof.runner === name);
    const files = [...new Set(claims.map((claim) => claim.proof.file))];
    if (files.length === 0) continue;
    const useWatch = runner.watch !== undefined && options.watch !== false && options.skipControls !== true;
    const watch = { session: null, restarts: 0 };
    const startTimeout = runner.watch?.startTimeoutSeconds ?? 600;
    const cycleTimeout = runner.watch?.cycleTimeoutSeconds ?? 120;
    /** Starts the watching runner and returns its first report, or null when it gave none. */
    const openWatch = () => {
      watch.session = new WatchSession(root, runner, files);
      const first = watch.session.next(startTimeout);
      if (first.kind === 'report') return first.assertions;
      closeWatch();
      return null;
    };
    const closeWatch = () => {
      watch.session?.kill();
      watch.session = null;
    };
    const slot = new MutationSlot(root);
    try {
      log(`proofs: running ${files.length} file(s) with ${name}${useWatch ? ' (watch)' : ''}`);
      let baseline = useWatch ? openWatch() : null;
      if (baseline === null) {
        if (useWatch) log(`watch: ${name} gave no first report, running each control in its own process`);
        watch.restarts = 2;
        baseline = runRunner(root, runner, files, null);
      }

      const todo = [];
      for (const claim of claims) {
        const outcome = outcomes.get(claim.id);
        outcome.proof = claimStatus(baseline, claim);
        if (outcome.proof !== 'passed') continue;
        if (claim.control.waived !== undefined) outcome.control = 'waived';
        else if (options.skipControls !== true) todo.push(claim);
      }
      // Controls of one source file run back to back: each swap is then a single write.
      if (watch.session !== null) {
        const firstAt = new Map();
        todo.forEach((claim, at) => firstAt.has(claim.control.file) || firstAt.set(claim.control.file, at));
        todo.sort((a, b) => firstAt.get(a.control.file) - firstAt.get(b.control.file));
      }

      for (const claim of todo) {
        const outcome = outcomes.get(claim.id);
        const startedAt = Date.now();
        let status = null;
        if (watch.session === null && useWatch && watch.restarts < 2) {
          // The watching runner was dropped after a control it could not decide: start it again.
          slot.restore();
          watch.restarts += 1;
          if (openWatch() === null) watch.restarts = 2;
        }
        if (watch.session !== null) {
          // Another file is mutated: restore it and let the runner finish that run first.
          if (!slot.holds(claim.control) && slot.abs !== null) {
            const idle = watch.session.settle();
            slot.restore();
            if (!idle || watch.session.next(cycleTimeout).kind !== 'report') closeWatch();
          }
        }
        if (watch.session !== null && !watch.session.settle()) closeWatch();
        if (watch.session !== null) {
          slot.apply(claim.control);
          const event = watch.session.next(cycleTimeout);
          if (event.kind === 'build-failed') status = 'not-run';
          else if (event.kind === 'report') {
            const seen = claimStatus(event.assertions, claim);
            if (seen !== 'not-run') status = seen;
          }
          if (status === null) {
            // No verdict from the watching runner (no rerun, or the proof was not in it): decide
            // this control the slow way, with the mutant still in place.
            closeWatch();
            log(`watch: no verdict for ${claim.id}, running it in its own process`);
          }
        }
        if (status === null) {
          slot.apply(claim.control);
          status = claimStatus(runRunner(root, runner, [claim.proof.file], claimTag(claim.id)), claim);
          slot.restore();
        }
        if (status === 'failed') outcome.control = 'killed';
        else outcome.control = status === 'passed' ? 'survived' : 'invalid';
        log(`control: ${claim.id} -> ${outcome.control} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
      }

      // The watching runner must end where it started: every proof passing on the restored source.
      if (watch.session !== null && slot.abs !== null) {
        const idle = watch.session.settle();
        slot.restore();
        const last = idle ? watch.session.next(cycleTimeout) : { kind: 'timeout' };
        const broken =
          last.kind !== 'report'
            ? claims.filter((claim) => outcomes.get(claim.id).proof === 'passed').slice(0, 1)
            : claims.filter(
                (claim) =>
                  outcomes.get(claim.id).proof === 'passed' &&
                  last.assertions.has(claim.proof.file) &&
                  claimStatus(last.assertions, claim) !== 'passed',
              );
        if (broken.length > 0) {
          fail(
            `watch runner ${name} did not return to passing proofs after the last control ` +
              `(${broken[0].id}): its verdicts are not trusted, rerun with --no-watch`,
          );
        }
      }
    } finally {
      slot.restore();
      closeWatch();
    }
  }
  return selected.map((claim) => outcomes.get(claim.id));
}

export function proveProblems(outcomes) {
  const problems = [];
  for (const outcome of outcomes) {
    if (outcome.proof !== 'passed') {
      problems.push({ kind: 'PROOF_NOT_PASSING', id: outcome.id, detail: `proof status: ${outcome.proof}` });
    } else if (outcome.control === 'survived') {
      problems.push({
        kind: 'CONTROL_SURVIVED',
        id: outcome.id,
        detail: 'the proof still passes with the behavior removed: the test is vacuous for this claim',
      });
    } else if (outcome.control === 'invalid') {
      problems.push({
        kind: 'CONTROL_INVALID',
        id: outcome.id,
        detail: 'the mutated source did not run the proof (compile error or renamed test)',
      });
    }
  }
  return problems;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { command, json: false, skipControls: false };
  for (const arg of rest) {
    if (arg === '--json') options.json = true;
    else if (arg === '--skip-controls') options.skipControls = true;
    else if (arg === '--no-watch') options.watch = false;
    else if (arg.startsWith('--contract=')) options.contract = arg.slice('--contract='.length);
    else if (arg.startsWith('--only=')) options.only = arg.slice('--only='.length).split(',');
    else if (arg.startsWith('--shard=')) options.shard = parseShard(arg.slice('--shard='.length));
    else fail(`unknown argument: ${arg}`);
  }
  return options;
}

const HELP = `behavior-contract <command> --contract=<file or directory of *.contract.json> [--json]

  check       static lane: extraction, coverage, registries, ceilings, proof tags, control anchors
  prove       check, then run every proof and every control mutation [--only=id,id] [--shard=i/n] [--skip-controls] [--no-watch]
  inventory   print every extracted item and what covers it

Exit codes: 0 clean, 1 policy failure, 2 setup error.`;

function printProblems(feature, problems) {
  for (const problem of problems) {
    console.error(`[${problem.kind}] ${problem.id}: ${problem.detail}`);
  }
  console.error(`behavior-contract ${feature}: ${problems.length} problem(s)`);
}

function contractFiles(target) {
  if (!existsSync(target)) fail(`contract not found: ${target}`);
  if (!statSync(target).isDirectory()) return [target];
  const files = readdirSync(target)
    .filter((name) => name.endsWith('.contract.json'))
    .sort()
    .map((name) => join(target, name));
  if (files.length === 0) fail(`no *.contract.json file in ${target}`);
  return files;
}

function main(argv) {
  const options = parseArgs(argv);
  if (!['check', 'prove', 'inventory'].includes(options.command)) {
    console.log(HELP);
    return options.command === '--help' || options.command === 'help' ? 0 : 2;
  }
  if (!options.contract) fail('--contract=<file or directory> is required');
  const files = contractFiles(options.contract);
  const summaries = [];
  let exitCode = 0;
  for (const file of files) {
    exitCode = Math.max(exitCode, runContract(options, file, summaries));
  }
  if (options.json) {
    console.log(JSON.stringify(summaries.length === 1 ? summaries[0] : summaries, null, 2));
  }
  return exitCode;
}

function runContract(options, contractPath, summaries) {
  const { contract, root } = loadContract(contractPath);
  const recovered = recoverJournal(root);
  if (recovered !== null) console.error(`restored a mutated file left by an earlier run: ${recovered}`);

  const evaluation = evaluate(contract, root, { siblingClaimIds: siblingClaimIds(contractPath) });
  if (options.command === 'inventory') {
    for (const [item] of evaluation.items) {
      const claims = (evaluation.coveredBy.get(item) ?? []).map((claim) => claim.id);
      const state = claims.length > 0 ? claims.join(', ') : (evaluation.registered.get(item) ?? 'UNCOVERED');
      console.log(`${item}\t${state}`);
    }
    return 0;
  }

  const problems = [...evaluation.problems];
  let outcomes = [];
  if (options.command === 'prove' && problems.length === 0) {
    outcomes = prove(contract, root, {
      only: options.only,
      shard: options.shard,
      skipControls: options.skipControls,
      watch: options.watch,
      log: options.json ? undefined : (line) => console.error(line),
    });
    problems.push(...proveProblems(outcomes));
  }

  const summary = {
    feature: contract.feature,
    items: evaluation.items.size,
    claims: contract.claims.length,
    ...evaluation.sizes,
    exclusions: contract.exclusions.length,
    killed: outcomes.filter((outcome) => outcome.control === 'killed').length,
    problems,
  };
  summaries.push({ ...summary, outcomes });
  if (options.json) {
    return problems.length > 0 ? 1 : 0;
  }
  if (problems.length > 0) {
    printProblems(contract.feature, problems);
  } else {
    const shard = options.shard === undefined ? '' : ` in shard ${options.shard.index}/${options.shard.count}`;
    const proven = options.command === 'prove' ? `, ${summary.killed} control(s) killed${shard}` : '';
    console.log(
      `behavior-contract ${contract.feature}: ${summary.items} items, ${summary.claims} claims, ` +
        `${summary.knownGaps} known gap(s), ${summary.exclusions} exclusion(s)${proven}: clean`,
    );
  }
  return problems.length > 0 ? 1 : 0;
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
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    console.error(`behavior-contract setup error: ${error.message}`);
    process.exitCode = 2;
  }
}
