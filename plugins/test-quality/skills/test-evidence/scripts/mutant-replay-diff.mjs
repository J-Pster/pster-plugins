#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const HELP = `mutant-replay-diff.mjs --before a.json --after b.json [--timeout-as-killed] [--out f.json]

Compares two StrykerJS JSON reports mutant by mutant (file, mutator, location, replacement).
Exit 1: regressions (detected before, Survived/NoCoverage after).
Exit 3: more than 10% of before-mutants unmatched (code or config drift; comparison invalid;
        rerun both with identical config and --force).
Exit 0: otherwise.`;

const DRIFT_LIMIT = 0.1;

function testKeyFn(report) {
  const m = new Map();
  for (const [file, tf] of Object.entries(report.testFiles ?? {})) for (const t of tf.tests ?? []) m.set(String(t.id), `${file}::${t.name}`);
  return (id) => m.get(String(id)) ?? String(id);
}

export function indexMutants(report) {
  const keyOf = testKeyFn(report);
  const idx = new Map();
  for (const [file, fr] of Object.entries(report.files ?? {})) {
    const seen = new Map();
    for (const m of fr.mutants ?? []) {
      const l = m.location;
      const base = [file.replace(/\\/g, '/'), m.mutatorName, `${l.start.line}:${l.start.column}`, `${l.end.line}:${l.end.column}`, m.replacement ?? ''].join('|');
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      idx.set(`${base}#${n}`, { key: base, file, line: l.start.line, mutator: m.mutatorName, status: m.status, killers: (m.killedBy ?? []).map(keyOf) });
    }
  }
  return idx;
}

export function diffReports(before, after, { timeoutAsKilled = false } = {}) {
  const detected = (s) => s === 'Killed' || (timeoutAsKilled && s === 'Timeout');
  const undetected = (s) => s === 'Survived' || s === 'NoCoverage';
  const b = indexMutants(before);
  const a = indexMutants(after);
  const regressions = [];
  const improvements = [];
  let unchanged = 0;
  let otherChanges = 0;
  let unmatchedBefore = 0;
  for (const [k, mb] of b) {
    const ma = a.get(k);
    if (!ma) {
      unmatchedBefore++;
      continue;
    }
    const entry = { file: mb.file, line: mb.line, mutator: mb.mutator, before: mb.status, after: ma.status, killedByBefore: mb.killers };
    if (detected(mb.status) && undetected(ma.status)) regressions.push(entry);
    else if (undetected(mb.status) && detected(ma.status)) improvements.push({ ...entry, killedByAfter: ma.killers });
    else if (mb.status === ma.status) unchanged++;
    else otherChanges++;
  }
  let unmatchedAfter = 0;
  for (const k of a.keys()) if (!b.has(k)) unmatchedAfter++;
  const unmatchedRatio = b.size ? unmatchedBefore / b.size : 0;
  const drift = unmatchedRatio > DRIFT_LIMIT;
  return {
    timeoutAsKilled,
    regressions,
    improvements,
    unchanged,
    otherChanges,
    unmatchedBefore,
    unmatchedAfter,
    unmatchedBeforeRatio: unmatchedRatio,
    drift,
    exitCode: drift ? 3 : regressions.length ? 1 : 0,
  };
}

export function main(argv) {
  const o = { before: null, after: null, out: null, timeoutAsKilled: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--help' || x === '-h') {
      process.stdout.write(HELP + '\n');
      return 0;
    } else if (x === '--before') o.before = argv[++i];
    else if (x === '--after') o.after = argv[++i];
    else if (x === '--out') o.out = argv[++i];
    else if (x === '--timeout-as-killed') o.timeoutAsKilled = true;
    else {
      process.stderr.write(`unknown argument: ${x}\n${HELP}\n`);
      return 2;
    }
  }
  if (!o.before || !o.after) {
    process.stderr.write(HELP + '\n');
    return 2;
  }
  const r = diffReports(JSON.parse(readFileSync(o.before, 'utf8')), JSON.parse(readFileSync(o.after, 'utf8')), { timeoutAsKilled: o.timeoutAsKilled });
  const json = JSON.stringify(r, null, 2) + '\n';
  if (o.out) writeFileSync(o.out, json);
  else process.stdout.write(json);
  if (r.drift) {
    process.stderr.write(
      `DRIFT: ${r.unmatchedBefore} of before-mutants (${(r.unmatchedBeforeRatio * 100).toFixed(1)}%) have no match after. The comparison is invalid. Rerun both with identical config and --force.\n`,
    );
  }
  if (r.regressions.length) {
    process.stderr.write(`REGRESSIONS (${r.regressions.length}):\n`);
    for (const g of r.regressions) process.stderr.write(`  ${g.file}:${g.line} ${g.mutator} ${g.before} -> ${g.after}; killed before by: ${g.killedByBefore.join(', ') || '(unknown)'}\n`);
  }
  process.stderr.write(
    `mutant-replay-diff: regressions ${r.regressions.length}, improvements ${r.improvements.length}, unchanged ${r.unchanged}, other ${r.otherChanges}, unmatched before/after ${r.unmatchedBefore}/${r.unmatchedAfter}\n`,
  );
  return r.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
