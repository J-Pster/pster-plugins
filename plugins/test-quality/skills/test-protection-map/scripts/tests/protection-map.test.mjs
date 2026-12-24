import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aggregate, fileOfItem, judge, moduleOf, parseArgs, parseSampleArgs, rng, sampleFunctions, toMarkdown, UsageError, wilson, THRESHOLDS } from '../protection-map.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'protection-map.mjs');

const t = (file, cls, extra = {}) => ({ file, line: 1, title: 'x', class: cls, flags: [], ...extra });
const item = (id, tier, status) => ({ id, tier, status });
const mut = (file, operator, verdict, fn = 'f') => ({ file, line: 3, function: fn, operator, verdict });

test('wilson matches the closed form and known values', () => {
  assert.equal(wilson(0, 0), null);
  const w = wilson(10, 20);
  assert.ok(Math.abs(w.rate - 0.5) < 1e-12);
  assert.ok(Math.abs(w.high - w.low - 2 * 0.2003) < 0.002, `half width ${(w.high - w.low) / 2}`);
  const zero = wilson(0, 20);
  assert.equal(zero.low, 0);
  assert.ok(zero.high > 0.15 && zero.high < 0.17, `upper ${zero.high}`);
  const all = wilson(20, 20);
  assert.equal(all.high, 1);
  assert.ok(all.low > 0.83 && all.low < 0.85);
});

test('moduleOf uses depth, regex and posix paths', () => {
  assert.equal(moduleOf('src/dues/dues.service.spec.ts'), 'src/dues');
  assert.equal(moduleOf('src\\dues\\x.ts'), 'src/dues');
  assert.equal(moduleOf('./src/a/b/c.ts', { depth: 3 }), 'src/a/b');
  assert.equal(moduleOf('main.ts'), '.');
  assert.equal(moduleOf('src/app/features/bids/x.ts', { moduleRegex: /^src\/app\/features\/([^/]+)\// }), 'bids');
});

test('fileOfItem reads the file out of a map-tests id', () => {
  assert.equal(fileOfItem({ id: 'route:src/dues/c.ts#C.get#happy' }), 'src/dues/c.ts');
  assert.equal(fileOfItem({ id: 'x', file: 'src/a.ts' }), 'src/a.ts');
  assert.equal(fileOfItem({ id: 'throw:src/a.ts' }), 'src/a.ts');
});

test('a mostly hollow module from the static scan alone is only SUSPECT', () => {
  const scan = { tests: [t('src/a/a.spec.ts', 'ECHO_ONLY'), t('src/a/a.spec.ts', 'WEAK_ONLY'), t('src/a/a.spec.ts', 'HAS_INDEPENDENT_ORACLE')] };
  const [row] = aggregate({ scans: [scan] });
  assert.equal(row.verdict, 'SUSPECT');
  assert.match(row.reasons.join(), /67% of tests/);
  assert.match(row.reasons.join(), /hypothesis/);
});

test('a mostly hollow module becomes ILLUSORY once a probe sample confirms it', () => {
  const scan = { tests: [t('src/a/a.spec.ts', 'ECHO_ONLY'), t('src/a/a.spec.ts', 'WEAK_ONLY')] };
  const mutants = Array.from({ length: 10 }, (_, i) => mut('src/a/a.ts', 'EMPTY_BODY', i < 6 ? 'SURVIVED' : 'KILLED', `f${i}`));
  const [row] = aggregate({ scans: [scan], probes: [{ mutants }] });
  assert.equal(row.verdict, 'ILLUSORY');
  assert.match(row.reasons.join(), /pseudo-tested 6\/10/);
});

test('just under the hollow threshold is not ILLUSORY by hollowness', () => {
  const tests = [];
  for (let i = 0; i < 49; i++) tests.push(t('src/a/a.spec.ts', 'WEAK_ONLY'));
  for (let i = 0; i < 51; i++) tests.push(t('src/a/a.spec.ts', 'HAS_INDEPENDENT_ORACLE'));
  const [row] = aggregate({ scans: [{ tests }] });
  assert.equal(row.verdict, 'PARTIAL');
});

test('pseudo-tested sample with a high lower bound is ILLUSORY', () => {
  const mutants = [];
  for (let i = 0; i < 10; i++) mutants.push(mut('src/p/p.ts', 'EMPTY_BODY', i < 7 ? 'SURVIVED' : 'KILLED', `f${i}`));
  const [row] = aggregate({ probes: [{ mutants }] });
  assert.equal(row.verdict, 'ILLUSORY');
  assert.equal(row.probe.sampled, 10);
  assert.equal(row.probe.pseudo, 7);
  assert.equal(row.probe.pseudoList.length, 7);
});

test('wrong-reason, timeout, invalid and no-coverage mutants never count as sampled', () => {
  const mutants = ['KILLED_WRONG_REASON', 'TIMEOUT', 'INVALID', 'NO_COVERAGE'].map((v) => mut('src/p/p.ts', 'EMPTY_BODY', v));
  const [row] = aggregate({ probes: [{ mutants }] });
  assert.equal(row.probe.sampled, 0);
  assert.equal(row.pseudo, null);
});

test('tests present but no Tier 0 behavior covered is ILLUSORY', () => {
  const scan = { tests: [t('src/d/d.spec.ts', 'HAS_INDEPENDENT_ORACLE')] };
  const map = { results: [item('route:src/d/d.controller.ts#a', 0, 'UNMAPPED'), item('route:src/d/d.controller.ts#b', 2, 'CANDIDATE')] };
  const [row] = aggregate({ scans: [scan], maps: [map] });
  assert.equal(row.verdict, 'ILLUSORY');
  assert.match(row.reasons.join(), /no Tier 0 behavior has a test/);
});

test('a Tier 0 CANDIDATE is neither covered nor a gap: PARTIAL with the candidate named', () => {
  const scan = { tests: [t('src/d/d.spec.ts', 'HAS_INDEPENDENT_ORACLE')] };
  const map = { results: [item('route:src/d/c.ts#a', 0, 'UNMAPPED'), item('route:src/d/c.ts#b', 0, 'CANDIDATE')] };
  const [row] = aggregate({ scans: [scan], maps: [map] });
  assert.equal(row.verdict, 'PARTIAL');
  assert.match(row.reasons.join(), /1 Tier 0\/1 behaviors with an unconfirmed candidate/);
});

test('WEAK_GAP counts as a gap', () => {
  const scan = { tests: [t('src/d/d.spec.ts', 'HAS_INDEPENDENT_ORACLE')] };
  const map = { results: [item('route:src/d/x.ts#a', 1, 'WEAK_GAP'), item('route:src/d/x.ts#b', 0, 'MAPPED')] };
  const [row] = aggregate({ scans: [scan], maps: [map] });
  assert.equal(row.verdict, 'PARTIAL');
  assert.match(row.reasons.join(), /1 Tier 0\/1 behaviors without a test/);
});

test('PROTECTED needs completeness evidence, no Tier 0/1 gaps and few hollow tests', () => {
  const tests = Array.from({ length: 20 }, () => t('src/ok/ok.spec.ts', 'HAS_INDEPENDENT_ORACLE'));
  const map = { results: [item('route:src/ok/c.ts#a', 0, 'MAPPED'), item('route:src/ok/c.ts#b', 1, 'MAPPED'), item('dto:src/ok/c.ts#c', 2, 'UNMAPPED')] };
  const mutants = Array.from({ length: 20 }, (_, i) => mut('src/ok/c.ts', 'EMPTY_BODY', 'KILLED', `f${i}`));
  const [row] = aggregate({ scans: [{ tests }], maps: [map], probes: [{ mutants }] });
  assert.equal(row.verdict, 'PROTECTED');
  const [noMap] = aggregate({ scans: [{ tests }] });
  assert.equal(noMap.verdict, 'PARTIAL');
  assert.match(noMap.reasons.join(), /completeness not measured/);
});

test('PROTECTED is never given without a probe sample', () => {
  const tests = Array.from({ length: 20 }, () => t('src/ok/ok.spec.ts', 'HAS_INDEPENDENT_ORACLE'));
  const map = { results: [item('route:src/ok/c.ts#a', 0, 'MAPPED'), item('route:src/ok/c.ts#b', 1, 'MAPPED')] };
  const [row] = aggregate({ scans: [{ tests }], maps: [map] });
  assert.equal(row.verdict, 'PARTIAL');
  assert.match(row.reasons.join(), /sensitivity not sampled/);
});

test('PROTECTED is not given when a Tier 0/1 item is only a CANDIDATE', () => {
  const tests = Array.from({ length: 20 }, () => t('src/ok/ok.spec.ts', 'HAS_INDEPENDENT_ORACLE'));
  const map = { results: [item('route:src/ok/c.ts#a', 0, 'MAPPED'), item('route:src/ok/c.ts#b', 1, 'CANDIDATE')] };
  const mutants = Array.from({ length: 20 }, (_, i) => mut('src/ok/c.ts', 'EMPTY_BODY', 'KILLED', `f${i}`));
  const [row] = aggregate({ scans: [{ tests }], maps: [map], probes: [{ mutants }] });
  assert.equal(row.verdict, 'PARTIAL');
});

test('PROTECTED is not given when the sample is too small to bound the pseudo-tested rate', () => {
  const tests = Array.from({ length: 20 }, () => t('src/ok/ok.spec.ts', 'HAS_INDEPENDENT_ORACLE'));
  const map = { results: [item('route:src/ok/c.ts#a', 0, 'MAPPED')] };
  const mutants = Array.from({ length: 5 }, (_, i) => mut('src/ok/c.ts', 'EMPTY_BODY', 'KILLED', `f${i}`));
  const [row] = aggregate({ scans: [{ tests }], maps: [map], probes: [{ mutants }] });
  assert.equal(row.verdict, 'PARTIAL');
  assert.match(row.reasons.join(), /sample too small/);
});

test('a scanned repo module with behaviors but no tests is UNTESTED', () => {
  const scan = { tests: [t('src/other/o.spec.ts', 'HAS_INDEPENDENT_ORACLE')] };
  const map = { results: [item('route:src/none/c.ts#a', 0, 'UNMAPPED')] };
  const rows = aggregate({ scans: [scan], maps: [map] });
  assert.equal(rows.find((r) => r.module === 'src/none').verdict, 'UNTESTED');
});

test('rows are ordered worst first', () => {
  const scan = { tests: [t('src/good/g.spec.ts', 'HAS_INDEPENDENT_ORACLE'), t('src/bad/b.spec.ts', 'ECHO_ONLY')] };
  const mutants = Array.from({ length: 10 }, (_, i) => mut('src/worst/w.ts', 'EMPTY_BODY', 'SURVIVED', `f${i}`));
  const rows = aggregate({ scans: [scan], probes: [{ mutants }] });
  assert.deepEqual(rows.map((r) => r.verdict), ['ILLUSORY', 'SUSPECT', 'PARTIAL']);
});

test('judge thresholds are injectable', () => {
  const m = { tests: 10, hollow: 2, hollowTier01: 0, forwarded: 0, classes: {}, behaviors: { total: 0, byTier: {} }, probe: { sampled: 0, pseudo: 0, survivors: 0, killed: 0 }, sources: { scan: true, map: false, probe: false } };
  assert.equal(judge(m).verdict, 'PARTIAL');
  assert.equal(judge(m, { ...THRESHOLDS, illusoryHollowShare: 0.2 }).verdict, 'SUSPECT');
});

test('markdown marks unmeasured cells', () => {
  const md = toMarkdown(aggregate({ probes: [{ mutants: [mut('src/p/p.ts', 'EMPTY_BODY', 'KILLED')] }] }));
  assert.match(md, /\| src\/p \| PARTIAL \| n\/m \|/);
  assert.match(md, /not sampled|1\/1|0\/1/);
});

test('parseArgs rejects bad input', () => {
  assert.throws(() => parseArgs([]), UsageError);
  assert.throws(() => parseArgs(['--scan']), UsageError);
  assert.throws(() => parseArgs(['--scan', 'a', '--format', 'xml']), UsageError);
  assert.throws(() => parseArgs(['--scan', 'a', '--depth', '0']), UsageError);
  assert.throws(() => parseArgs(['--bogus']), UsageError);
  assert.deepEqual(parseArgs(['--scan', 'a', '--scan', 'b']).scan, ['a', 'b']);
});

test('CLI end to end: json and markdown, exit 2 on bad file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pm-'));
  const scanPath = join(dir, 'scan.json');
  writeFileSync(scanPath, JSON.stringify({ tests: [t('src/a/a.spec.ts', 'ECHO_ONLY')] }));
  const out = join(dir, 'out.json');
  let r = spawnSync(process.execPath, [SCRIPT, '--scan', scanPath, '--format', 'json', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const parsed = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(parsed.modules[0].verdict, 'SUSPECT');
  r = spawnSync(process.execPath, [SCRIPT, '--scan', scanPath], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^\| Module \| Verdict/);
  r = spawnSync(process.execPath, [SCRIPT, '--scan', join(dir, 'missing.json')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Cannot read JSON/);
});

const fnEntry = (path, fns) => ({
  path,
  fnMap: Object.fromEntries(fns.map((f, i) => [String(i), { name: f.name, decl: { start: { line: f.line } }, loc: { start: { line: f.line }, end: { line: f.line + 3 } } }])),
  f: Object.fromEntries(fns.map((f, i) => [String(i), f.hits])),
});

const COVERAGE = {
  '/repo/src/dues/dues.service.ts': fnEntry('/repo/src/dues/dues.service.ts', [
    ...Array.from({ length: 30 }, (_, i) => ({ name: `fn${i}`, line: 10 + i * 5, hits: 1 })),
    { name: 'never', line: 400, hits: 0 },
    { name: 'constructor', line: 2, hits: 4 },
    { name: '(anonymous_7)', line: 500, hits: 2 },
  ]),
  '/repo/src/dues/dto/pay.dto.ts': fnEntry('/repo/src/dues/dto/pay.dto.ts', [{ name: 'x', line: 1, hits: 1 }]),
  '/repo/src/todo/todo.service.ts': fnEntry('/repo/src/todo/todo.service.ts', [{ name: 'a', line: 1, hits: 1 }, { name: 'b', line: 9, hits: 0 }]),
  '/elsewhere/lib.ts': fnEntry('/elsewhere/lib.ts', [{ name: 'z', line: 1, hits: 1 }]),
};

test('rng is deterministic per seed and differs across seeds', () => {
  const a = rng('s1');
  const b = rng('s1');
  const c = rng('s2');
  const xs = [a(), a(), a()];
  assert.deepEqual(xs, [b(), b(), b()]);
  assert.notDeepEqual(xs, [c(), c(), c()]);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test('sample draws only covered, non-arid functions, per module, reproducibly', () => {
  const o = parseSampleArgs(['--coverage', 'x.json', '--root', '/repo', '--n', '5', '--seed', '42']);
  const r1 = sampleFunctions(COVERAGE, o);
  const r2 = sampleFunctions(COVERAGE, o);
  assert.deepEqual(r1, r2);
  const dues = r1.modules.find((m) => m.module === 'src/dues');
  assert.equal(dues.covered, 31); // 30 named + 1 anonymous
  assert.equal(dues.uncovered, 1);
  assert.equal(dues.arid, 2); // constructor + the dto file
  assert.equal(dues.sample.length, 5);
  assert.ok(dues.sample.every((f) => f.file === 'src/dues/dues.service.ts' && f.name !== 'never' && f.name !== 'constructor'));
  assert.ok(!r1.modules.some((m) => m.module.includes('elsewhere') || m.module.startsWith('..')));
  const todo = r1.modules.find((m) => m.module === 'src/todo');
  assert.deepEqual(todo.sample.map((f) => f.name), ['a']);
  const other = sampleFunctions(COVERAGE, { ...o, seed: '43' });
  assert.notDeepEqual(other.modules[0].sample.map((f) => f.name), dues.sample.map((f) => f.name));
});

test('sample targets: named functions by name, anonymous ones by lines; --module filters', () => {
  const o = parseSampleArgs(['--coverage', 'x.json', '--root', '/repo', '--n', '100', '--seed', 's', '--module', 'src/dues']);
  const r = sampleFunctions(COVERAGE, o);
  assert.deepEqual(r.modules.map((m) => m.module), ['src/dues']);
  const anon = r.modules[0].sample.find((f) => f.name.startsWith('(anonymous'));
  assert.equal(anon.target, '--file src/dues/dues.service.ts --lines 500-503');
  const named = r.modules[0].sample.find((f) => f.name === 'fn3');
  assert.equal(named.target, '--file src/dues/dues.service.ts --function fn3');
});

test('sample requires --coverage and --seed; CLI writes JSON', () => {
  assert.throws(() => parseSampleArgs(['--seed', '1']), UsageError);
  assert.throws(() => parseSampleArgs(['--coverage', 'c.json']), UsageError);
  assert.throws(() => parseSampleArgs(['--coverage', 'c.json', '--seed', '1', '--n', '0']), UsageError);
  const dir = mkdtempSync(join(tmpdir(), 'pms-'));
  const cov = join(dir, 'coverage-final.json');
  writeFileSync(cov, JSON.stringify(COVERAGE));
  let r = spawnSync(process.execPath, [SCRIPT, 'sample', '--coverage', cov, '--root', '/repo', '--seed', '7', '--n', '3'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.command, 'sample');
  assert.equal(parsed.seed, '7');
  r = spawnSync(process.execPath, [SCRIPT, 'sample', '--coverage', cov], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--seed/);
});

test('the same mutant in two probe JSONs is counted once; a survivor wins a disagreement', () => {
  const a = { mutants: [mut('src/p/p.ts', 'EMPTY_BODY', 'KILLED', 'f'), mut('src/p/p.ts', 'EMPTY_BODY', 'KILLED', 'g')] };
  const b = { mutants: [mut('src/p/p.ts', 'EMPTY_BODY', 'KILLED', 'f'), mut('src/p/p.ts', 'EMPTY_BODY', 'SURVIVED', 'g'),
    { file: 'src/p/p.ts', line: 9, operator: 'NEGATE', replacement: '!x', verdict: 'SURVIVED' }] };
  const c = { mutants: [{ file: 'src/p/p.ts', line: 9, operator: 'NEGATE', replacement: '!x', verdict: 'SURVIVED' }] };
  const [row] = aggregate({ probes: [a, b, c] });
  assert.equal(row.probe.sampled, 2);
  assert.equal(row.probe.pseudo, 1);
  assert.equal(row.probe.survivors, 1);
});
