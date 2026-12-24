#!/usr/bin/env node
/**
 * regex-ratchet-check.mjs: a standalone per-file count ratchet for one text pattern. Use it when no linter can express the
 * rule (a banned phrase, a hard-coded id, a forbidden character) and the kit's pattern adapter is not installed yet.
 *
 * Edit the CONFIG block, keep the rest. Behavior:
 *   check (default): counts matches per file under ROOTS. A file above its baseline count FAILS (regression, every hit
 *                    printed). A baseline count above the current count FAILS as stale ("run --write"): debt shrinks in
 *                    the diff. `maxTotal` must equal the sum of the counts. Zero files scanned FAILS.
 *   --write:         creates the baseline when it does not exist; afterwards it only LOWERS counts and drops zeros. It
 *                    never raises a count and never adds a file: new hits are fixed, not frozen.
 * Exit: 0 pass, 1 regression or stale baseline, 2 setup error.
 * NOT detected: matches split across lines, matches in files outside ROOTS or EXTENSIONS, generated code you excluded.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// ---- CONFIG -------------------------------------------------------------------------------------------------
const RULE_ID = '{{RULE_ID}}';
// PATTERN is a JS string: write each regex backslash twice, so the regex \d is spelled \\d here.
const PATTERN = '{{FORBIDDEN_REGEX}}';
const FLAGS = 'g';
const FIX_MESSAGE = '{{WHAT_TO_WRITE_INSTEAD}}';
const ROOTS = ['src'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'];
const EXCLUDE_DIRS = ['node_modules', 'dist', 'coverage', '.git'];
const BASELINE = 'regex-ratchet-baseline.json';
// ---------------------------------------------------------------------------------------------------------------

const fail = (message, code = 2) => {
  process.stderr.write(`${RULE_ID}: ${message}\n`);
  process.exit(code);
};

function listFiles(root) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!EXCLUDE_DIRS.includes(entry.name)) visit(path.join(dir, entry.name));
      } else if (EXTENSIONS.includes(path.extname(entry.name))) out.push(path.join(dir, entry.name));
    }
  };
  visit(root);
  return out;
}

function scan() {
  const regex = new RegExp(PATTERN, FLAGS.includes('g') ? FLAGS : `${FLAGS}g`);
  const hits = {};
  let scanned = 0;
  for (const root of ROOTS) {
    if (!existsSync(root)) fail(`root "${root}" does not exist. Fix ROOTS in this script.`);
    for (const file of listFiles(root)) {
      scanned += 1;
      const text = readFileSync(file, 'utf8');
      const lines = text.split(/\r?\n/);
      lines.forEach((line, i) => {
        for (const _match of line.matchAll(regex)) (hits[file.replaceAll('\\', '/')] ??= []).push(i + 1);
      });
    }
  }
  if (scanned === 0) fail('scanned zero files: ROOTS or EXTENSIONS match nothing, so the check would pass forever.');
  return hits;
}

const sortedObject = (object) => Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
const serialize = (files) => `${JSON.stringify({ maxTotal: Object.values(files).reduce((a, b) => a + b, 0), files: sortedObject(files) }, null, 2)}\n`;

const hits = scan();
const found = Object.fromEntries(Object.entries(hits).map(([file, lines]) => [file, lines.length]));
const write = process.argv.includes('--write');

if (write) {
  if (!existsSync(BASELINE)) {
    writeFileSync(BASELINE, serialize(found));
    process.stdout.write(`${RULE_ID}: baseline created with ${Object.values(found).reduce((a, b) => a + b, 0)} frozen hits.\n`);
    process.exit(0);
  }
  const previous = JSON.parse(readFileSync(BASELINE, 'utf8'));
  const next = {};
  for (const [file, limit] of Object.entries(previous.files ?? {})) {
    const count = Math.min(found[file] ?? 0, limit);
    if (count > 0) next[file] = count;
  }
  writeFileSync(BASELINE, serialize(next));
  process.stdout.write(`${RULE_ID}: baseline shrunk to ${Object.values(next).reduce((a, b) => a + b, 0)} frozen hits (never raised).\n`);
  process.exit(0);
}

if (!existsSync(BASELINE)) fail(`${BASELINE} does not exist. Create it once with --write and commit it.`);
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
const limits = baseline.files ?? {};
const problems = [];
const sum = Object.values(limits).reduce((a, b) => a + b, 0);
if (baseline.maxTotal !== sum) problems.push(`maxTotal is ${baseline.maxTotal} but the counts add up to ${sum}: regenerate with --write.`);
for (const file of Object.keys({ ...found, ...limits }).sort()) {
  const count = found[file] ?? 0;
  const limit = limits[file] ?? 0;
  if (count > limit) {
    problems.push(`${file}: ${count} hits, allowed ${limit}. ${FIX_MESSAGE}\n${hits[file].map((line) => `    ${file}:${line}`).join('\n')}`);
  } else if (count < limit) {
    problems.push(`${file}: stale baseline (${limit} allowed, ${count} found). Run --write and commit: the baseline only shrinks.`);
  }
}
if (problems.length > 0) {
  process.stderr.write(`${RULE_ID}: FAILED\n${problems.join('\n')}\nFix the root cause. Do not edit the baseline upward.\n`);
  process.exit(1);
}
process.stdout.write(`${RULE_ID}: ok (${sum} frozen hits).\n`);
