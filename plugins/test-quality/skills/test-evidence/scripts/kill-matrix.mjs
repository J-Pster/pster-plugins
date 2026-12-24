#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const HELP = `kill-matrix.mjs <report.json> [--timeout-as-killed] [--out f.json] [--markdown]

Builds a per-test kill matrix from a StrykerJS JSON report (mutation-testing-report-schema).
Buckets are candidates for review, never licences to delete a test.
  --timeout-as-killed   count Timeout mutants as detected
  --out <file>          write JSON there instead of stdout
  --markdown            print a compact markdown report to stdout instead of JSON`;

const VALID = new Set(['Killed', 'Timeout', 'Survived', 'NoCoverage']);

export function buildTestKeys(report) {
  const keys = new Map();
  for (const [file, tf] of Object.entries(report.testFiles ?? {})) {
    for (const t of tf.tests ?? []) keys.set(String(t.id), `${file}::${t.name}`);
  }
  return (id) => keys.get(String(id)) ?? String(id);
}

export function isDetected(mutant, timeoutAsKilled) {
  return mutant.status === 'Killed' || (timeoutAsKilled && mutant.status === 'Timeout');
}

export function minimalKillerSets(sets) {
  const unique = new Map();
  for (const s of sets) {
    const sorted = [...new Set(s)].sort();
    if (sorted.length) unique.set(sorted.join('\u0000'), sorted);
  }
  const all = [...unique.values()].sort((a, b) => a.length - b.length || a.join().localeCompare(b.join()));
  const kept = [];
  for (const s of all) {
    const set = new Set(s);
    const subsumed = kept.some((k) => k.length < s.length && k.every((x) => set.has(x)));
    if (!subsumed) kept.push(s);
  }
  return kept;
}

export function greedyCover(minimalSets) {
  const cover = new Set();
  let remaining = minimalSets.slice();
  for (const s of minimalSets) if (s.length === 1) cover.add(s[0]);
  remaining = remaining.filter((s) => !s.some((t) => cover.has(t)));
  while (remaining.length) {
    const gain = new Map();
    for (const s of remaining) for (const t of s) gain.set(t, (gain.get(t) ?? 0) + 1);
    let best = null;
    for (const [t, g] of gain) {
      if (best === null || g > best[1] || (g === best[1] && t < best[0])) best = [t, g];
    }
    cover.add(best[0]);
    remaining = remaining.filter((s) => !s.includes(best[0]));
  }
  return cover;
}

export function analyze(report, { timeoutAsKilled = false } = {}) {
  const keyOf = buildTestKeys(report);
  const counts = {};
  const covers = new Map();
  const kills = new Map();
  const uniqueKills = new Map();
  const detectedMutants = [];
  const survivorMap = new Map();
  const vacuousFiles = [];
  const touch = (m, k) => {
    if (!m.has(k)) m.set(k, 0);
    return k;
  };
  for (const [file, fr] of Object.entries(report.files ?? {})) {
    const mutants = fr.mutants ?? [];
    let valid = 0;
    for (const m of mutants) {
      counts[m.status] = (counts[m.status] ?? 0) + 1;
      if (VALID.has(m.status)) valid++;
      const coveredKeys = (m.coveredBy ?? []).map(keyOf);
      for (const k of coveredKeys) covers.set(touch(covers, k), covers.get(k) + 1);
      if (isDetected(m, timeoutAsKilled)) {
        const killers = [...new Set((m.killedBy ?? []).map(keyOf))];
        detectedMutants.push({ file, id: m.id, killers, status: m.status });
        for (const k of killers) kills.set(touch(kills, k), kills.get(k) + 1);
        if (killers.length === 1) uniqueKills.set(touch(uniqueKills, killers[0]), uniqueKills.get(killers[0]) + 1);
      } else if (m.status === 'Survived' || m.status === 'NoCoverage') {
        const line = m.location?.start?.line ?? 0;
        const id = `${file}\u0000${line}`;
        const c = survivorMap.get(id) ?? { file, line, count: 0, mutators: new Set(), replacements: new Set(), tests: new Set() };
        c.count++;
        c.mutators.add(m.mutatorName);
        if (m.replacement !== undefined) c.replacements.add(String(m.replacement).slice(0, 80));
        for (const k of coveredKeys) c.tests.add(k);
        survivorMap.set(id, c);
      }
    }
    if (mutants.length && valid === 0) vacuousFiles.push(file);
  }

  const detectedWithKillers = detectedMutants.filter((m) => m.killers.length > 0);
  const bailSuspected = detectedMutants.length >= 20 && detectedMutants.every((m) => m.killers.length <= 1);

  const allKeys = new Set([...covers.keys(), ...kills.keys()]);
  for (const tf of Object.entries(report.testFiles ?? {})) for (const t of tf[1].tests ?? []) allKeys.add(`${tf[0]}::${t.name}`);

  let minimalSets = [];
  let cover = new Set();
  let redundancyCandidates = [];
  if (!bailSuspected) {
    minimalSets = minimalKillerSets(detectedWithKillers.map((m) => m.killers));
    cover = greedyCover(minimalSets);
    for (const [test, n] of [...kills].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (cover.has(test) || n === 0) continue;
      const mine = minimalSets.filter((s) => s.includes(test));
      const essentialAlsoCovering = [...new Set(mine.flat().filter((t) => cover.has(t)))].sort();
      redundancyCandidates.push({ test, kills: n, minimalSets: mine, essentialAlsoCovering });
    }
  }

  const tests = {};
  for (const key of [...allKeys].sort()) {
    const k = kills.get(key) ?? 0;
    const c = covers.get(key) ?? 0;
    const u = uniqueKills.get(key) ?? 0;
    const essential = cover.has(key);
    let bucket;
    if (bailSuspected) bucket = k > 0 ? 'killer-unclassified' : c > 0 ? 'covering-no-kill' : 'not-covering';
    else if (u > 0) bucket = 'unique-killer';
    else if (essential) bucket = 'essential';
    else if (k > 0) bucket = 'redundant-killer';
    else if (c > 0) bucket = 'covering-no-kill';
    else bucket = 'not-covering';
    tests[key] = { covers: c, kills: k, uniqueKills: u, essential, bucket };
  }

  const detected = detectedMutants.length;
  const valid = (counts.Killed ?? 0) + (counts.Timeout ?? 0) + (counts.Survived ?? 0) + (counts.NoCoverage ?? 0);
  const covered = valid - (counts.NoCoverage ?? 0);
  const ratio = (a, b) => (b > 0 ? a / b : null);
  const survivors = [...survivorMap.values()]
    .map((c) => ({
      file: c.file,
      line: c.line,
      count: c.count,
      mutators: [...c.mutators].sort(),
      replacements: [...c.replacements].sort(),
      coveredByTests: c.tests.size,
    }))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  const warnings = [];
  if (bailSuspected) {
    warnings.push(
      'BAIL SUSPECTED: every detected mutant has at most one killer, which is what Stryker bail produces. Unique-kill and redundancy results are invalid. Rerun with disableBail: true.',
    );
  }
  return {
    note: 'Buckets are candidates for human review, never licences to delete a test. A test outside the cover can still guard behavior no mutant models.',
    timeoutAsKilled,
    bailSuspected,
    warnings,
    scores: {
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      valid,
      detected,
      mutationScore: ratio(detected, valid),
      coveredScore: ratio(detected, covered),
      counts,
    },
    cover: [...cover].sort(),
    minimalSets,
    redundancyCandidates,
    tests,
    survivors,
    vacuousFiles,
  };
}

export function toMarkdown(r) {
  const pct = (x) => (x === null ? 'n/a (vacuous)' : `${(x * 100).toFixed(1)}%`);
  const out = ['# Kill matrix', '', `> ${r.note}`, ''];
  for (const w of r.warnings) out.push(`**WARNING: ${w}**`, '');
  out.push(
    `Mutation score ${pct(r.scores.mutationScore)}, covered score ${pct(r.scores.coveredScore)} (${r.scores.detected}/${r.scores.valid} detected)`,
    '',
    `Status counts: ${Object.entries(r.scores.counts).map(([k, v]) => `${k}=${v}`).join(', ')}`,
    '',
    '| Test | Bucket | Covers | Kills | Unique |',
    '|---|---|---|---|---|',
  );
  for (const [k, t] of Object.entries(r.tests)) out.push(`| ${k} | ${t.bucket} | ${t.covers} | ${t.kills} | ${t.uniqueKills} |`);
  if (r.redundancyCandidates.length) {
    out.push('', '## Redundancy candidates', '');
    for (const c of r.redundancyCandidates) out.push(`- ${c.test} (${c.essentialAlsoCovering.length ? `also covered by: ${c.essentialAlsoCovering.join(', ')}` : 'every mutant it kills is subsumed by a mutant an essential test kills'})`);
  }
  if (r.survivors.length) {
    out.push('', '## Survivors', '', '| File | Line | Count | Mutators | Replacements | Tests |', '|---|---|---|---|---|---|');
    for (const s of r.survivors) {
      out.push(`| ${s.file} | ${s.line} | ${s.count} | ${s.mutators.join(', ')} | ${s.replacements.join(' ; ').replace(/\|/g, '\\|')} | ${s.coveredByTests} |`);
    }
  }
  if (r.vacuousFiles.length) out.push('', '## Vacuous files (no tested mutants)', '', ...r.vacuousFiles.map((f) => `- ${f}`));
  return out.join('\n') + '\n';
}

export function parseArgs(argv) {
  const o = { timeoutAsKilled: false, markdown: false, out: null, input: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--timeout-as-killed') o.timeoutAsKilled = true;
    else if (a === '--markdown') o.markdown = true;
    else if (a === '--out') o.out = argv[++i];
    else if (!a.startsWith('--') && !o.input) o.input = a;
    else throw new Error(`unknown argument: ${a}`);
  }
  return o;
}

export function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n${HELP}\n`);
    return 2;
  }
  if (o.help || !o.input) {
    process.stdout.write(HELP + '\n');
    return o.help ? 0 : 2;
  }
  const report = JSON.parse(readFileSync(o.input, 'utf8'));
  const result = analyze(report, { timeoutAsKilled: o.timeoutAsKilled });
  const json = JSON.stringify(result, null, 2) + '\n';
  if (o.out) writeFileSync(o.out, json);
  if (o.markdown) process.stdout.write(toMarkdown(result));
  else if (!o.out) process.stdout.write(json);
  for (const w of result.warnings) process.stderr.write(`\n!!! ${w}\n\n`);
  const b = {};
  for (const t of Object.values(result.tests)) b[t.bucket] = (b[t.bucket] ?? 0) + 1;
  const s = result.scores;
  process.stderr.write(
    `kill-matrix: score ${s.mutationScore === null ? 'n/a' : (s.mutationScore * 100).toFixed(1) + '%'} (${s.detected}/${s.valid}); buckets ${JSON.stringify(b)}; survivors ${result.survivors.length} lines; vacuous files ${result.vacuousFiles.length}. Candidates only, not deletion licences.\n`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
