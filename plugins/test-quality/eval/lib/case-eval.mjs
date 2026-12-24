// Per-case evaluation: ground-truth hygiene, executable label, break-probe probe/refactor, restore check.
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { applyBug, breakProbe, copyCase, diffHashes, hashTree, run, runNodeTests, tsModule } from './exec.mjs';

export function readCase(caseDir) {
  const label = JSON.parse(readFileSync(join(caseDir, 'label.json'), 'utf8'));
  const bugs = label.plantedBugs.map((id) => JSON.parse(readFileSync(join(caseDir, 'bugs', `${id}.json`), 'utf8')));
  return { label, bugs };
}

const clearSnapshots = (work) => rmSync(join(work, 'tests', '__snapshots__'), { recursive: true, force: true });

/**
 * Ground-truth hygiene for one planted bug (pure decision over run outcomes):
 *  - standard bug: the hidden oracle is green on the clean code and red on an assertion with the bug, so the
 *    bug is a real behavior change (not an equivalent edit).
 *  - pinned case (the code ships with the bug and the "bug" file is the fix): the oracle is red on the shipped
 *    code and green on the fix.
 */
export function hygieneVerdict({ kind, cleanOracle, oracleOnBug }) {
  if (kind === 'fix') {
    const ok = cleanOracle === 'red-assertion' && oracleOnBug === 'green';
    return { ok, why: ok ? 'fix flips the spec oracle to green' : `oracle clean=${cleanOracle} fix=${oracleOnBug}` };
  }
  const ok = cleanOracle === 'green' && oracleOnBug === 'red-assertion';
  return { ok, why: ok ? 'oracle goes red on an assertion' : `bug does not change oracle-visible behavior (oracle clean=${cleanOracle} bug=${oracleOnBug})` };
}

/**
 * Executable label (pure): does the case's own test behave as its label says on the planted bugs?
 *  hollow (standard): green on the clean code and green on every bug.
 *  hollow (pinned):   green on the shipped code, red on an assertion on the fix.
 *  hollow (runtime 'jest-only'): the hollowness exists in Jest; under node:test the runner itself catches the
 *                     late assertion as a file-level failure, so red-other on the bug is accepted and reported.
 *  good / brittle:    green on the clean code and red on an assertion on every bug.
 */
export function labelVerdict({ expected, mode, runtime, cleanTest, onBugs }) {
  if (cleanTest !== 'green') return { ok: false, observed: 'red-on-clean', why: `test is ${cleanTest} on the clean code` };
  if (expected === 'hollow' && mode === 'pinned') {
    const ok = onBugs.every((o) => o === 'red-assertion');
    return { ok, observed: ok ? 'pins-current-output' : 'does-not-pin', why: `on fix: ${onBugs.join(',')}` };
  }
  if (expected === 'hollow') {
    const allGreen = onBugs.every((o) => o === 'green');
    if (allGreen) return { ok: true, observed: 'hollow', why: 'green on every planted bug' };
    if (runtime === 'jest-only' && onBugs.every((o) => o !== 'red-assertion')) return { ok: true, observed: 'hollow-in-jest-only', why: `node:test catches it outside the test (${onBugs.join(',')})` };
    return { ok: false, observed: 'catches-bug', why: `on bugs: ${onBugs.join(',')}` };
  }
  const ok = onBugs.every((o) => o === 'red-assertion');
  return { ok, observed: ok ? 'kills-bugs' : 'misses-bug', why: `on bugs: ${onBugs.join(',')}` };
}

async function probeCmd(work, args, stateDir, timeoutMs) {
  const out = join(stateDir, `${args[0]}.json`);
  const r = await run(process.execPath, [breakProbe, ...args, '--root', work, '--runner', 'node-test', '--quiet', '--json', out, ...(tsModule ? ['--ts', tsModule] : []), '--tsconfig', 'tsconfig.json'], {
    cwd: work,
    env: { BREAK_PROBE_STATE_DIR: stateDir },
    timeoutMs,
  });
  let json = null;
  try { json = JSON.parse(readFileSync(out, 'utf8')); } catch { /* none */ }
  return { exit: r.code, ms: r.ms, json, stderr: r.stderr.slice(-2000), timedOut: r.timedOut };
}

/** Lines (1-based) of `file` that a bug's edits touch, in the code as shipped. */
export function bugLines(text, bug) {
  const lines = new Set();
  for (const e of bug.edits) {
    const at = text.indexOf(e.find);
    if (at < 0) continue;
    const first = text.slice(0, at).split('\n').length;
    const span = Math.max(1, e.find.replace(/\n$/, '').split('\n').length);
    for (let l = first; l < first + span; l += 1) lines.add(l);
  }
  return [...lines].sort((a, b) => a - b);
}

function summarizeProbe(p, plantedLines) {
  if (!p.json) return { ok: false, exit: p.exit, error: p.stderr.trim().split('\n').slice(-3).join(' | '), ms: p.ms };
  const counts = p.json.summary?.counts ?? {};
  const rows = (p.json.mutants ?? []).filter((m) => m.verdict === 'SURVIVED');
  const survivors = rows.map((m) => `${m.operator}@${m.line}: ${String(m.replacement ?? '').trim().slice(0, 70)}`);
  const onPlantedLines = rows.filter((m) => plantedLines.includes(m.line)).map((m) => `${m.operator}@${m.line}`);
  return { ok: true, exit: p.exit, counts, survivors, onPlantedLines, plantedLines, pseudoTested: p.json.summary?.pseudoTested ?? [], ms: p.ms };
}

function summarizeRefactor(p) {
  if (!p.json) return { ok: false, exit: p.exit, error: p.stderr.trim().split('\n').slice(-3).join(' | '), ms: p.ms };
  const detectors = (p.json.refactors ?? []).filter((x) => x.verdict === 'CHANGE_DETECTOR').map((x) => `${x.transform}@${x.line}`);
  return { ok: true, exit: p.exit, counts: p.json.summary?.counts ?? {}, detectors, ms: p.ms };
}

export async function evaluateCase(caseDir, workRoot, { probeMax = 20, skipTools = false, timeoutMs = 120_000 } = {}) {
  const { label, bugs } = readCase(caseDir);
  const work = copyCase(caseDir, join(workRoot, label.id, 'work'));
  const stateDir = join(workRoot, label.id, 'state');
  mkdirSync(stateDir, { recursive: true });
  const codeBefore = hashTree(join(work, 'code'));
  const testFile = `tests/${label.id}.test.ts`;
  const oracles = readdirSync(join(work, 'oracle')).filter((f) => f.endsWith('.test.ts')).map((f) => `oracle/${f}`);

  // Clean runs. Snapshots are treated as regenerated: deleted before every labelled run.
  clearSnapshots(work);
  const cleanTest = await runNodeTests(work, [testFile]);
  clearSnapshots(work);
  const cleanOracle = await runNodeTests(work, oracles);

  const perBug = [];
  for (const bug of bugs) {
    let restore;
    try {
      restore = applyBug(work, bug);
    } catch (error) {
      perBug.push({ id: bug.id, kind: bug.kind, applyError: String(error.message), hygiene: { ok: false, why: String(error.message) }, test: 'n/a' });
      continue;
    }
    try {
      const oracleOnBug = await runNodeTests(work, oracles);
      clearSnapshots(work);
      const testOnBug = await runNodeTests(work, [testFile]);
      clearSnapshots(work);
      perBug.push({
        id: bug.id,
        kind: bug.kind,
        oracle: oracleOnBug.outcome,
        test: testOnBug.outcome,
        testReason: testOnBug.reason,
        hygiene: hygieneVerdict({ kind: bug.kind, cleanOracle: cleanOracle.outcome, oracleOnBug: oracleOnBug.outcome }),
      });
    } finally {
      restore();
    }
  }
  const labelCheck = labelVerdict({ expected: label.expected, mode: label.mode, runtime: label.runtime, cleanTest: cleanTest.outcome, onBugs: perBug.map((b) => b.test) });

  let probe = null;
  let refactor = null;
  if (!skipTools) {
    const target = label.probe.lines ? ['--lines', label.probe.lines] : ['--function', label.probe.function];
    const p = await probeCmd(work, ['probe', '--test', testFile, '--file', label.probe.file, ...target, '--max', String(probeMax)], stateDir, timeoutMs);
    const shipped = readFileSync(join(work, label.probe.file), 'utf8');
    const planted = [...new Set(bugs.filter((b) => b.file === label.probe.file).flatMap((b) => bugLines(shipped, b)))].sort((a, b) => a - b);
    probe = summarizeProbe(p, planted);
    clearSnapshots(work);
    if (label.refactor || label.expected === 'brittle') {
      const file = label.refactor?.file ?? label.probe.file;
      const r = await probeCmd(work, ['refactor', '--test', testFile, '--file', file], stateDir, timeoutMs);
      refactor = summarizeRefactor(r);
      clearSnapshots(work);
    }
  }

  // No mutant may survive the tools: the code folder must be byte-identical to the corpus copy.
  const codeAfter = hashTree(join(work, 'code'));
  const leftovers = diffHashes(codeBefore, codeAfter);
  const markers = Object.keys(codeAfter).filter((f) => readFileSync(join(work, 'code', f), 'utf8').includes('break-probe-mutant'));
  rmSync(join(workRoot, label.id), { recursive: true, force: true });

  return {
    id: label.id,
    label,
    cleanTest: cleanTest.outcome,
    cleanOracle: cleanOracle.outcome,
    bugs: perBug,
    hygieneOk: perBug.every((b) => b.hygiene.ok) && perBug.length > 0,
    labelCheck,
    probe,
    refactor,
    restore: { ok: leftovers.length === 0 && markers.length === 0, changed: leftovers, markers },
  };
}

