#!/usr/bin/env node
/**
 * snapshot-check.mjs: compares a GENERATED inventory with a committed snapshot stored as one JSON object per line.
 *
 * Use it for a security decorator inventory, a public-route list, a registry of guarded entry points: the rules say
 * what MUST hold, the snapshot records what holds today, so both "a new thing violates the policy" and "someone
 * silently removed a protection" show up as a reviewable diff.
 *
 * Format: JSONL, one object per line, keys sorted, lines sorted. One object per line is what makes a git diff
 * line-reviewable; pretty-printed JSON is refused. Lines are compared as a set after canonicalizing key order.
 *
 * Modes:
 *   check (default)  exit 0 when equal; exit 1 listing added and removed lines and what to do
 *   --write          rewrite the snapshot. REFUSED (exit 1) when the diff adds OR removes any line, unless --review is
 *                    also given: a removed line is a protection that silently disappeared, so the dangerous direction
 *                    needs a person to say "I read the changed lines" with --review. Only a pure format fix (same
 *                    records, wrong order or whitespace) needs no --review. Never regenerate to silence a failure you
 *                    have not read.
 *
 * Source of the generated lines: --generate="<command that prints JSONL>" (a `node ...` command runs without a shell)
 * or --from=<file holding JSONL>. An empty or unparsable generation exits 2, never a clean pass.
 *
 * Usage: node snapshot-check.mjs --snapshot=<file> (--generate="<cmd>" | --from=<file>) [--write] [--review]
 *                                [--cwd=<dir>] [--json]
 * Exit: 0 equal or written, 1 differs or write refused, 2 setup or tool error.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TOOL = 'snapshot-check';
const HELP = `Usage: node snapshot-check.mjs --snapshot=<file> (--generate="<cmd>" | --from=<file>) [--write] [--review] [--cwd=<dir>] [--json]

Compares generated JSONL (one object per line) with the committed snapshot. --write refuses when lines are added
or removed unless --review says a person read them. Empty or unparsable generation exits 2.
Exit: 0 equal or written, 1 differs or write refused, 2 setup or tool error.`;

class SetupError extends Error {}

function parseArgs(argv) {
  const values = {};
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new SetupError(`unexpected argument "${arg}" (try --help)`);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (['json', 'help', 'write', 'review'].includes(name)) flags[name] = true;
    else if (['snapshot', 'generate', 'from', 'cwd'].includes(name)) {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++index];
      if (!value) throw new SetupError(`"--${name}" needs a value`);
      values[name] = value;
    } else throw new SetupError(`unknown option "--${name}" (try --help)`);
  }
  return { values, flags };
}

function tokenize(command) {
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
    } else current += char;
  }
  if (quote) throw new SetupError(`unbalanced quote in command: ${command}`);
  if (current !== '' || started) tokens.push(current);
  return tokens;
}

function runCommand(command, cwd) {
  const tokens = tokenize(command);
  if (tokens.length === 0) throw new SetupError('empty --generate command');
  const options = { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const result = tokens[0] === 'node' ? spawnSync(process.execPath, tokens.slice(1), options) : spawnSync(command, { ...options, shell: true });
  if (result.error) throw new SetupError(`cannot run "${command}": ${result.error.message}`);
  if (result.status !== 0) throw new SetupError(`"${command}" exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 1000)}`);
  return result.stdout;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  return value;
}

/**
 * Parses JSONL into canonical lines (keys sorted). Throws SetupError on a non-object line, invalid JSON or a duplicate.
 * @param {string} text
 * @param {string} label used in messages
 * @returns {string[]} canonical lines in input order
 */
export function parseJsonLines(text, label) {
  const lines = [];
  const seen = new Set();
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '') return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new SetupError(`${label} line ${index + 1} is not a complete JSON object on one line (${error.message}). The format is one object per line, so diffs stay line-reviewable; pretty-printed JSON is refused.`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SetupError(`${label} line ${index + 1} is not a JSON object`);
    const canonical = JSON.stringify(sortKeys(parsed));
    if (seen.has(canonical)) throw new SetupError(`${label} line ${index + 1} duplicates an earlier record: ${canonical.slice(0, 160)}. Two identical records cannot be told apart in a diff; add the field that distinguishes them.`);
    seen.add(canonical);
    lines.push(canonical);
  });
  return lines;
}

/** Canonical file text for a set of lines: sorted, LF, one trailing newline. */
export const render = (lines) => `${[...lines].sort().join('\n')}\n`;

/** Set difference of two line lists. */
export function diffLines(snapshotLines, generatedLines) {
  const snapshot = new Set(snapshotLines);
  const generated = new Set(generatedLines);
  return {
    added: [...generated].filter((line) => !snapshot.has(line)).sort(),
    removed: [...snapshot].filter((line) => !generated.has(line)).sort(),
  };
}

/**
 * CLI entry.
 * @param {string[]} argv
 * @param {string} baseCwd
 * @returns {number} exit code
 */
export function main(argv = process.argv.slice(2), baseCwd = process.cwd()) {
  const { values, flags } = parseArgs(argv);
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  if (!values.snapshot) throw new SetupError('pass --snapshot=<file> (try --help)');
  if (Boolean(values.generate) === Boolean(values.from)) throw new SetupError('pass exactly one of --generate="<command>" or --from=<file>');
  if (flags.review && !flags.write) throw new SetupError('--review only applies to --write');
  const cwd = path.resolve(baseCwd, values.cwd ?? '.');
  const snapshotFile = path.resolve(cwd, values.snapshot);

  let generatedText;
  if (values.generate) generatedText = runCommand(values.generate, cwd);
  else {
    const from = path.resolve(cwd, values.from);
    if (!existsSync(from)) throw new SetupError(`--from file not found: ${from}`);
    generatedText = readFileSync(from, 'utf8');
  }
  const generated = parseJsonLines(generatedText, 'generated output');
  if (generated.length === 0) throw new SetupError('the generator produced no records. An empty inventory would read as "nothing to protect"; fix the generator.');

  const exists = existsSync(snapshotFile);
  if (!exists && !flags.write) throw new SetupError(`snapshot not found: ${snapshotFile}. Create it once with --write --review after reading the generated lines.`);
  const currentText = exists ? readFileSync(snapshotFile, 'utf8') : '';
  const snapshot = exists ? parseJsonLines(currentText, values.snapshot) : [];
  const { added, removed } = diffLines(snapshot, generated);
  const formatDrift = exists && added.length === 0 && removed.length === 0 && currentText !== render(generated);
  const equal = added.length === 0 && removed.length === 0 && !formatDrift;

  if (flags.write) {
    if ((added.length > 0 || removed.length > 0) && !flags.review) {
      console.error(`${TOOL}: refusing to write: the diff ADDS ${added.length} and REMOVES ${removed.length} line(s):`);
      for (const line of removed.slice(0, 40)) console.error(`  - ${line}`);
      for (const line of added.slice(0, 40)) console.error(`  + ${line}`);
      console.error('Read them. A removed line is a protection or entry that disappeared; an added line is a new protected (or newly exposed) entry. When a person has reviewed them, re-run with --write --review.');
      return 1;
    }
    if (equal) {
      console.log(`${TOOL}: ${values.snapshot} is already up to date (${generated.length} records).`);
      return 0;
    }
    mkdirSync(path.dirname(snapshotFile), { recursive: true });
    writeFileSync(snapshotFile, render(generated));
    console.log(`${TOOL}: wrote ${values.snapshot} (${generated.length} records, +${added.length} -${removed.length}). Commit it in the same change as the code.`);
    return 0;
  }

  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, ok: equal, records: generated.length, added, removed, formatDrift }, null, 2));
    return equal ? 0 : 1;
  }
  if (equal) {
    console.log(`${TOOL}: OK (${generated.length} records match ${values.snapshot})`);
    return 0;
  }
  if (formatDrift) {
    console.error(`FAIL ${values.snapshot} holds the right records but not in canonical form (sorted lines, sorted keys, one trailing newline).`);
    console.error('next: re-run with --write (no --review needed, no line is added or removed).');
    return 1;
  }
  console.error(`FAIL ${values.snapshot} differs from the generated inventory (+${added.length} -${removed.length}):`);
  for (const line of removed.slice(0, 40)) console.error(`  - ${line}`);
  for (const line of added.slice(0, 40)) console.error(`  + ${line}`);
  console.error('next: hand-review this diff. A removed line means a protection or entry disappeared; an added line means a new one appeared. If both are intended, re-run with --write --review and commit the snapshot with the code. Never regenerate it to silence a failure you have not read.');
  return 1;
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
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof SetupError ? `${TOOL}: ${error.message}` : `${TOOL}: unexpected error: ${error?.stack ?? error}`);
    process.exitCode = 2;
  }
}
