#!/usr/bin/env node
// Calibration harness for hollow-test-scan (static) and break-probe (dynamic) over the seeded corpus.
// Zero dependencies. Usage:
//   TS_MODULE=<path to typescript> node eval/run-eval.mjs [--case <regex>] [--split dev|heldout|all]
//        [--jobs N] [--max N] [--no-tools] [--out <json>] [--quiet]
// Defaults: --split all, --jobs 6, --max 20, --out eval/results/latest.json.
// Held-out rule: anyone tuning the scanner or the probe runs with --split dev only (see README).
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { evaluateCase } from './lib/case-eval.mjs';
import { diffHashes, evalDir, hashTree, hollowScan, pool, run, tsModule } from './lib/exec.mjs';
import { aggregate, detection, falseFlags, scoreCase, staticVerdict } from './lib/score.mjs';

const { values: o } = parseArgs({
  options: {
    case: { type: 'string' },
    split: { type: 'string', default: 'all' },
    jobs: { type: 'string', default: '6' },
    max: { type: 'string', default: '20' },
    'no-tools': { type: 'boolean', default: false },
    out: { type: 'string' },
    corpus: { type: 'string' },
    quiet: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (o.help) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 7).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}
if (!tsModule) {
  console.error('typescript not found: set TS_MODULE');
  process.exit(2);
}

const corpusDir = o.corpus ?? join(evalDir, 'corpus');
const outFile = o.out ?? join(evalDir, 'results', 'latest.json');
const log = (...a) => { if (!o.quiet) console.error(...a); };
const started = Date.now();

let ids = readdirSync(corpusDir).filter((d) => !d.startsWith('.') && !d.startsWith('_')).sort();
if (o.case) ids = ids.filter((id) => new RegExp(o.case).test(id));
const labels = Object.fromEntries(ids.map((id) => [id, JSON.parse(readFileSync(join(corpusDir, id, 'label.json'), 'utf8'))]));
if (o.split === 'dev') ids = ids.filter((id) => !labels[id].heldOut);
else if (o.split === 'heldout') ids = ids.filter((id) => labels[id].heldOut);
else if (o.split !== 'all') throw new Error('--split must be dev, heldout or all');

// The corpus must be byte-identical before and after (no mutant, snapshot or report left behind).
const before = hashTree(corpusDir);

// 1. Static view. hollow-scan resolves the unit under test from a spec named after its source file in the same
//    folder (`x.spec.ts` beside `x.ts`), the BidChex layout. The primary scan therefore runs on a temporary mirror
//    where each case's static view (Jest copy when present, else the node spec) sits at code/<module>.spec.ts.
//    Two more scans measure sensitivity: the corpus as authored (spec in its own folder) and the node:assert
//    spec co-located.
async function scanMirror(view) {
  const root = mkdtempSync(join(tmpdir(), `tq-eval-scan-${view}-`));
  const paths = [];
  for (const id of ids) {
    const label = labels[id];
    const caseDir = join(corpusDir, id);
    if (view === 'separate') {
      paths.push(join(caseDir, label.staticView));
      continue;
    }
    const dir = join(root, id, 'code');
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(join(caseDir, 'code'))) writeFileSync(join(dir, f), readFileSync(join(caseDir, 'code', f)));
    for (const f of readdirSync(join(caseDir, 'tests'))) if (!f.endsWith('.test.ts')) writeFileSync(join(dir, f), readFileSync(join(caseDir, 'tests', f)));
    writeFileSync(join(root, id, 'tsconfig.json'), readFileSync(join(caseDir, 'tsconfig.json')));
    const srcView = view === 'node' ? 'tests' : label.staticView;
    const spec = readdirSync(join(caseDir, srcView)).find((f) => /\.(spec|test)\.ts$/.test(f));
    const base = label.probe.file.replace(/^code\//, '').replace(/\.ts$/, '');
    const text = readFileSync(join(caseDir, srcView, spec), 'utf8').replaceAll("'../code/", "'./");
    const target = join(dir, `${base}.spec.ts`);
    writeFileSync(target, text);
    paths.push(target);
  }
  const out = join(root, 'scan.json');
  const repo = view === 'separate' ? corpusDir : root;
  const r = await run(process.execPath, [hollowScan, ...paths, '--repo', repo, '--ts', tsModule, '--json', out], { timeoutMs: 120_000 });
  let json = null;
  try { json = JSON.parse(readFileSync(out, 'utf8')); } catch { /* */ }
  rmSync(root, { recursive: true, force: true });
  if (!json) throw new Error(`hollow-scan failed (exit ${r.code}): ${r.stderr.slice(-500)}`);
  const byCase = {};
  for (const t of json.tests) (byCase[t.file.split('/')[0]] ??= []).push(t);
  return { byCase, ms: r.ms, files: json.filesExamined, tests: json.testsExamined };
}
log(`static: scanning ${ids.length} cases (co-located, as authored, node view)`);
const staticScan = await scanMirror('colocated');
const separateScan = await scanMirror('separate');
const nodeScan = await scanMirror('node');

// 2. Dynamic: per case, in a throwaway copy, in parallel.
const workRoot = mkdtempSync(join(tmpdir(), 'tq-eval-'));
let done = 0;
const records = await pool(ids, Number(o.jobs), async (id) => {
  const rec = await evaluateCase(join(corpusDir, id), workRoot, { probeMax: Number(o.max), skipTools: o['no-tools'] });
  done += 1;
  log(`[${String(done).padStart(2)}/${ids.length}] ${id} label=${rec.labelCheck.observed}${rec.hygieneOk ? '' : ' HYGIENE-FAIL'} probe=${rec.probe ? (rec.probe.ok ? `${rec.probe.counts.SURVIVED ?? 0} survived` : 'ERROR') : '-'}${rec.refactor ? ` refactor=${rec.refactor.ok ? rec.refactor.counts.CHANGE_DETECTOR ?? 0 : 'ERROR'}` : ''}`);
  return rec;
});
rmSync(workRoot, { recursive: true, force: true });

const after = hashTree(corpusDir);
const corpusChanged = diffHashes(before, after);

// 3. Score. The primary static view is the co-located Jest-style copy; the others only swap the static verdict.
const scored = records.map((rec) => ({
  ...scoreCase(rec, staticScan.byCase[rec.id]),
  separateStatic: staticVerdict(separateScan.byCase[rec.id]),
  nodeStatic: staticVerdict(nodeScan.byCase[rec.id]),
}));
const dev = aggregate(scored.filter((s) => !s.heldOut));
const held = aggregate(scored.filter((s) => s.heldOut));
const all = aggregate(scored);
const withStatic = (key) => aggregate(scored.map((s) => {
  const sv = s[key];
  return { ...s, sv, det: detection(s.expected, { sv, dv: s.dv, rv: s.rv }), ff: falseFlags({ sv, dv: s.dv, rv: s.rv }) };
}));
const separateAll = withStatic('separateStatic');
const nodeAll = withStatic('nodeStatic');
// Probe variant: NO_COVERAGE on the claimed target counts as a flag (the test never runs that code).
const covAll = aggregate(scored.map((s) => {
  const dv = { ...s.dv, flag: s.dv.flag || s.dv.noCoverage > 0 };
  return { ...s, dv, det: detection(s.expected, { sv: s.sv, dv, rv: s.rv }), ff: falseFlags({ sv: s.sv, dv, rv: s.rv }) };
}));
const strictAll = aggregate(scored.map((s) => {
  const dv = { ...s.dv, flag: s.dv.strict };
  return { ...s, dv, det: detection(s.expected, { sv: s.sv, dv, rv: s.rv }), ff: falseFlags({ sv: s.sv, dv, rv: s.rv }) };
}));

// 4. Report.
const pct = (x) => (x === null || x === undefined ? '  -  ' : `${(100 * x).toFixed(0).padStart(3)}%`);
const lines = [];
lines.push('');
lines.push('Category  exp      n valid | static dynamic bugLine  any  recall | scanAgree verdictAgree');
for (const [cat, r] of Object.entries(all.categories)) {
  if (r.expected === 'good') continue;
  lines.push(`${cat.padEnd(8)}  ${r.expected.padEnd(7)} ${String(r.n).padStart(2)} ${String(r.valid).padStart(5)} | ${String(r.static).padStart(6)} ${String(r.dynamic).padStart(7)} ${String(r.dynamicOnBugLine).padStart(7)} ${String(r.any).padStart(4)}  ${pct(r.recall)} | ${String(r.scanAgrees).padStart(9)} ${String(r.verdictAgrees).padStart(12)}`);
}
lines.push('');
lines.push('Category  exp      n valid | falseStatic falseProbe falseRefactor falseAny | scanAgree verdictAgree');
for (const [cat, r] of Object.entries(all.categories)) {
  if (r.expected !== 'good') continue;
  lines.push(`${cat.padEnd(8)}  ${r.expected.padEnd(7)} ${String(r.n).padStart(2)} ${String(r.valid).padStart(5)} | ${String(r.falseStatic).padStart(11)} ${String(r.falseDynamic).padStart(10)} ${String(r.falseRefactor).padStart(13)} ${String(r.falseAny).padStart(8)} | ${String(r.scanAgrees).padStart(9)} ${String(r.verdictAgrees).padStart(12)}`);
}
const t = all.totals;
lines.push('');
lines.push(`hollow+brittle detected: static ${t.hollowDetectedStatic}/${t.hollowValid}, dynamic ${t.hollowDetectedDynamic}/${t.hollowValid}, either ${t.hollowDetectedAny}/${t.hollowValid}; per-category recall mean ${pct(t.recallMean)}, floor ${pct(t.recallFloor)}`);
lines.push(`probe survivor on the planted bug's own line (hollow cases): ${t.hollowProbeOnBugLine}/${t.hollowValid - (all.categories.H15?.valid ?? 0)}`);
lines.push(`missed entirely: ${t.missedCategories.join(', ') || 'none'}`);
if (t.unscanned.length) lines.push(`hollow-scan saw no test in: ${t.unscanned.join(', ')}`);
lines.push(`good+decoys falsely flagged: ${t.falseAny}/${t.goodValid} (${pct(t.falseFlagRate)}; static ${t.falseStatic}, probe ${t.falseDynamic}, refactor ${t.falseRefactor})`);
lines.push(`verdict agreement: ${pct(t.verdictAgreement)}; dev split recall mean ${pct(dev.totals.recallMean)} / held-out ${pct(held.totals.recallMean)}; false flags dev ${dev.totals.falseAny}/${dev.totals.goodValid}, held-out ${held.totals.falseAny}/${held.totals.goodValid}`);
lines.push(`static, spec in its own folder (SUT unresolved): detected ${separateAll.totals.hollowDetectedStatic}/${separateAll.totals.hollowValid}, false flags ${separateAll.totals.falseStatic}/${separateAll.totals.goodValid}`);
lines.push(`static, node:assert view co-located: detected ${nodeAll.totals.hollowDetectedStatic}/${nodeAll.totals.hollowValid}, false flags ${nodeAll.totals.falseStatic}/${nodeAll.totals.goodValid}`);
lines.push(`probe variants: --strict detected ${strictAll.totals.hollowDetectedDynamic}/${strictAll.totals.hollowValid} (false ${strictAll.totals.falseDynamic}/${strictAll.totals.goodValid}); NO_COVERAGE counted detected ${covAll.totals.hollowDetectedDynamic}/${covAll.totals.hollowValid} (false ${covAll.totals.falseDynamic}/${covAll.totals.goodValid})`);
const invalid = scored.filter((s) => !s.labelOk || !s.hygieneOk);
lines.push(`ground truth: ${t.validCases}/${t.cases} cases valid${invalid.length ? ` (invalid: ${invalid.map((s) => s.id).join(', ')})` : ''}`);
const restoreFail = records.filter((r) => r.restore && !r.restore.ok);
lines.push(`restore: ${restoreFail.length ? `FAILED in ${restoreFail.map((r) => r.id).join(', ')}` : 'every work copy byte-identical after the tools'}; corpus ${corpusChanged.length ? `CHANGED: ${corpusChanged.join(', ')}` : 'unchanged (hash-verified)'}`);
lines.push(`wall time ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(lines.join('\n'));

mkdirSync(join(outFile, '..'), { recursive: true });
writeFileSync(outFile, `${JSON.stringify({
  generatedAt: new Date().toISOString(),
  node: process.version,
  split: o.split,
  probeMax: Number(o.max),
  wallSeconds: (Date.now() - started) / 1000,
  corpusUnchanged: corpusChanged.length === 0,
  totals: all.totals,
  categories: all.categories,
  dev: dev.totals,
  heldOut: held.totals,
  variants: {
    staticSeparateFolder: { totals: separateAll.totals, categories: separateAll.categories },
    staticNodeView: { totals: nodeAll.totals, categories: nodeAll.categories },
    probeStrict: { totals: strictAll.totals, categories: strictAll.categories },
    probeNoCoverageCounted: { totals: covAll.totals, categories: covAll.categories },
  },
  cases: scored.map((s) => {
    const rec = records.find((r) => r.id === s.id);
    return {
      id: s.id, category: s.category, expected: s.expected, heldOut: s.heldOut, verdict: s.verdict,
      labelOk: s.labelOk, label: rec.labelCheck, hygieneOk: s.hygieneOk, bugs: rec.bugs,
      static: s.sv, staticSeparateFolder: s.separateStatic, staticNodeView: s.nodeStatic, expectedScanClass: rec.label.expectedScanClass, scanAgrees: s.scanAgrees,
      probe: rec.probe, refactor: rec.refactor, restore: rec.restore,
    };
  }),
}, null, 2)}\n`);
log(`wrote ${relative(process.cwd(), outFile)}`);
process.exit(corpusChanged.length || restoreFail.length ? 1 : 0);
