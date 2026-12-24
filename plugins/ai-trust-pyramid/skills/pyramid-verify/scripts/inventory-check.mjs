#!/usr/bin/env node
/**
 * inventory-check.mjs: an inventory test with a known-gap ceiling, as a standalone check.
 *
 * Shape: DISCOVER every instance of a thing from the code (routes, webhooks, queue consumers, encrypted columns,
 * feature flags), compare it with a committed REGISTRY where each row says what the instance is and how it is handled.
 * The registry is two-sided, so debt can only shrink and a broken discoverer cannot pass by finding nothing.
 *
 * Config (`.trust-pyramid/inventories/<name>.json`; keys starting with "_" are notes and ignored):
 *   name         string
 *   discover     { "command": "node scripts/list-routes.mjs" }  stdout is a JSON array of keys (strings, or objects
 *                with a "key") or one key per line; OR { "glob": "src/**\/*.ts", "regex": "...", "keyGroup": 1 }
 *   registry     path of the registry JSON: an array (or { "rows": [...] }) of { key, kind, how }
 *   kinds        allowed row kinds, for example ["claim-store","unique-key","natural-state","read-only","KNOWN_GAP"]
 *   gapKind      the kind that means "known gap" (default "KNOWN_GAP", must be in kinds)
 *   ceiling      integer: the number of gapKind rows the registry may hold. Set it to the MEASURED count and lower it
 *                with every fix; it is checked from both sides (above = growth, below = "lower the ceiling")
 *   canary       keys the discoverer must find, so a broken discoverer fails (default [])
 *   minCount     the discoverer must find at least this many keys (default 1)
 *   minHowLength minimum length of a row's "how" (default 10)
 *
 * Failures (exit 1): missing, stale, duplicate, invalid-kind, how-too-short, gap-over-ceiling, ceiling-slack,
 * canary-absent, below-min-count, nothing-discovered. A setup problem (bad config, unreadable registry, discovery
 * command that fails) exits 2 and is never read as a pass.
 *
 * Usage: node inventory-check.mjs --config=<file> [--cwd=<dir>] [--json]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TOOL = 'inventory-check';
const HELP = `Usage: node inventory-check.mjs --config=<file> [--cwd=<dir>] [--json]

Compares a discovered set with a committed registry (missing, stale, duplicate, invalid kind, short "how"),
enforces a two-sided known-gap ceiling, a discovery canary and a minimum count.
Exit: 0 pass, 1 policy failure, 2 setup or tool error.`;

class SetupError extends Error {}

const KNOWN_KEYS = new Set(['name', 'discover', 'registry', 'kinds', 'gapKind', 'ceiling', 'canary', 'minCount', 'minHowLength']);

function parseArgs(argv) {
  const values = {};
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new SetupError(`unexpected argument "${arg}" (try --help)`);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (name === 'json' || name === 'help') {
      flags[name] = true;
    } else if (name === 'config' || name === 'cwd') {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++index];
      if (!value) throw new SetupError(`"--${name}" needs a value`);
      values[name] = value;
    } else {
      throw new SetupError(`unknown option "--${name}" (try --help)`);
    }
  }
  return { values, flags };
}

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
  if (quote) throw new SetupError(`unbalanced quote in command: ${command}`);
  if (current !== '' || started) tokens.push(current);
  return tokens;
}

/** Runs a discovery command: `node ...` with this process's node (no shell), anything else through the platform shell. */
export function runCommand(command, cwd) {
  const tokens = tokenize(command);
  if (tokens.length === 0) throw new SetupError('empty command');
  const options = { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const result = tokens[0] === 'node' ? spawnSync(process.execPath, tokens.slice(1), options) : spawnSync(command, { ...options, shell: true });
  if (result.error) throw new SetupError(`cannot run "${command}": ${result.error.message}`);
  if (result.status !== 0) throw new SetupError(`"${command}" exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 1000)}. A failing discoverer is never read as "nothing found".`);
  return result.stdout;
}

/** Turns discovery output into a list of keys: a JSON array (strings or { key }) or one key per line. */
export function parseKeys(text, label) {
  const trimmed = text.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new SetupError(`${label} printed invalid JSON: ${error.message}`);
    }
    return parsed.map((item) => {
      const key = typeof item === 'string' ? item : item?.key;
      if (typeof key !== 'string' || key === '') throw new SetupError(`${label} printed an entry without a string key: ${JSON.stringify(item)}`);
      return key;
    });
  }
  return trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** `src/**\/*.ts` style glob to a RegExp (`**` crosses folders, `*` and `?` stay inside one). */
export function globToRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      index++;
      if (glob[index + 1] === '/') {
        index++;
        source += '(?:.*/)?';
      } else {
        source += '.*';
      }
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

function walk(root, relative = '', output = []) {
  for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '.git') walk(root, child, output);
    } else if (entry.isFile()) output.push(child);
  }
  return output;
}

function discoverByGlob(spec, cwd) {
  if (typeof spec.glob !== 'string' || typeof spec.regex !== 'string') throw new SetupError('discover needs "command", or both "glob" and "regex"');
  const keyGroup = spec.keyGroup ?? 1;
  if (!Number.isInteger(keyGroup) || keyGroup < 0) throw new SetupError('discover.keyGroup must be a non-negative integer');
  let pattern;
  try {
    pattern = new RegExp(spec.regex, 'g');
  } catch (error) {
    throw new SetupError(`discover.regex is not a valid regular expression: ${error.message}`);
  }
  const matcher = globToRegExp(spec.glob);
  const keys = [];
  for (const file of walk(cwd).filter((candidate) => matcher.test(candidate)).sort()) {
    const text = readFileSync(path.join(cwd, file), 'utf8');
    for (const match of text.matchAll(pattern)) {
      const key = match[keyGroup];
      if (typeof key !== 'string' || key === '') throw new SetupError(`discover.regex matched in ${file} but capture group ${keyGroup} is empty or missing; fix "keyGroup" or the regex`);
      keys.push(key);
    }
  }
  return keys;
}

function readJson(file, label) {
  if (!existsSync(file)) throw new SetupError(`${label} not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new SetupError(`${label} is not valid JSON: ${error.message}`);
  }
}

/** Validates the config object; returns a normalized copy. */
export function normalizeConfig(raw, label = 'config') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SetupError(`${label}: the top level must be an object`);
  const config = Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith('_')));
  const unknown = Object.keys(config).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length > 0) throw new SetupError(`${label}: unknown key(s) ${unknown.join(', ')}. Known keys: ${[...KNOWN_KEYS].join(', ')}. Prefix a key with "_" to leave a note.`);
  if (typeof config.name !== 'string' || config.name === '') throw new SetupError(`${label}: "name" must be a non-empty string`);
  if (!config.discover || typeof config.discover !== 'object') throw new SetupError(`${label}: "discover" must be an object`);
  if (typeof config.registry !== 'string' || config.registry === '') throw new SetupError(`${label}: "registry" must be a path`);
  if (!Array.isArray(config.kinds) || config.kinds.length === 0 || !config.kinds.every((kind) => typeof kind === 'string' && kind !== '')) throw new SetupError(`${label}: "kinds" must be a non-empty array of strings`);
  const gapKind = config.gapKind ?? 'KNOWN_GAP';
  if (!config.kinds.includes(gapKind)) throw new SetupError(`${label}: gapKind "${gapKind}" is not in "kinds"`);
  if (!Number.isInteger(config.ceiling) || config.ceiling < 0) throw new SetupError(`${label}: "ceiling" must be a non-negative integer (the measured number of ${gapKind} rows)`);
  const canary = config.canary ?? [];
  if (!Array.isArray(canary) || !canary.every((key) => typeof key === 'string')) throw new SetupError(`${label}: "canary" must be an array of strings`);
  const minCount = config.minCount ?? 1;
  const minHowLength = config.minHowLength ?? 10;
  if (!Number.isInteger(minCount) || minCount < 1) throw new SetupError(`${label}: "minCount" must be a positive integer`);
  if (!Number.isInteger(minHowLength) || minHowLength < 1) throw new SetupError(`${label}: "minHowLength" must be a positive integer`);
  return { ...config, gapKind, canary, minCount, minHowLength };
}

function readRegistry(file) {
  const parsed = readJson(file, 'registry');
  const rows = Array.isArray(parsed) ? parsed : parsed?.rows;
  if (!Array.isArray(rows)) throw new SetupError(`registry ${file} must be an array of rows or { "rows": [...] }`);
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || typeof row.key !== 'string' || row.key === '') throw new SetupError(`registry row ${index} has no string "key"`);
    if (typeof row.kind !== 'string') throw new SetupError(`registry row "${row.key}" has no string "kind"`);
    if (typeof row.how !== 'string') throw new SetupError(`registry row "${row.key}" has no string "how"`);
  });
  return rows;
}

/**
 * Pure comparison: discovered keys against registry rows. Returns the failure list.
 * @returns {{type: string, key?: string, message: string, next: string}[]}
 */
export function evaluate(config, discoveredKeys, rows) {
  const discovered = new Set(discoveredKeys);
  const failures = [];
  const add = (type, message, next, key) => failures.push({ type, key, message, next });
  const rowExample = `{ "key": "<key>", "kind": "<${config.kinds.filter((kind) => kind !== config.gapKind).join('|')}>", "how": "<what makes this safe, ${config.minHowLength}+ characters>" }`;

  if (discovered.size === 0) {
    add('nothing-discovered', 'the discoverer found no keys at all', 'Fix the discover command or glob; a discoverer that finds nothing makes every registry row look stale and proves nothing.');
  } else if (discovered.size < config.minCount) {
    add('below-min-count', `the discoverer found ${discovered.size} keys, below minCount ${config.minCount}`, 'The discoverer is probably broken (renamed folder, changed decorator). Fix it; lower minCount only if the set really shrank, in the same change.');
  }
  for (const key of config.canary) {
    if (!discovered.has(key)) add('canary-absent', `canary "${key}" was not discovered`, 'The discoverer no longer sees a key it must see. Fix the discoverer, do not remove the canary.', key);
  }
  const seen = new Map();
  for (const row of rows) {
    if (seen.has(row.key)) add('duplicate', `registry has "${row.key}" more than once`, 'Delete the duplicate row.', row.key);
    seen.set(row.key, row);
  }
  for (const key of [...discovered].sort()) {
    if (!seen.has(key)) add('missing', `"${key}" is discovered but not in the registry`, `Add a row ${rowExample}. Prefer a real kind with a test over a new ${config.gapKind}; a new ${config.gapKind} also needs a higher ceiling and a reviewer.`, key);
  }
  for (const row of seen.values()) {
    if (!discovered.has(row.key)) add('stale', `registry row "${row.key}" matches nothing that is discovered`, 'Delete the row (the thing no longer exists) or fix the discoverer if it should still be found.', row.key);
    if (!config.kinds.includes(row.kind)) add('invalid-kind', `row "${row.key}" has kind "${row.kind}", allowed: ${config.kinds.join(', ')}`, 'Use one of the allowed kinds.', row.key);
    if (row.how.trim().length < config.minHowLength) add('how-too-short', `row "${row.key}" has a "how" shorter than ${config.minHowLength} characters`, 'Write what makes this instance safe (or why it is a known gap).', row.key);
  }
  const gaps = [...seen.values()].filter((row) => row.kind === config.gapKind).length;
  if (gaps > config.ceiling) add('gap-over-ceiling', `${gaps} ${config.gapKind} rows exceed the ceiling ${config.ceiling}`, `Close a gap by writing its test and changing its kind. Never add a new ${config.gapKind}; never raise the ceiling to make this pass.`);
  if (gaps < config.ceiling) add('ceiling-slack', `only ${gaps} ${config.gapKind} rows remain but the ceiling is ${config.ceiling}`, `Lower "ceiling" to ${gaps} in the same change that closed the gap, so the freed room cannot be reused.`);
  return failures;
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
  if (!values.config) throw new SetupError('pass --config=<inventory config file> (try --help)');
  const cwd = path.resolve(baseCwd, values.cwd ?? '.');
  const config = normalizeConfig(readJson(path.resolve(cwd, values.config), 'config'), values.config);
  const keys = config.discover.command ? parseKeys(runCommand(config.discover.command, cwd), `discover.command "${config.discover.command}"`) : discoverByGlob(config.discover, cwd);
  const rows = readRegistry(path.resolve(cwd, config.registry));
  const failures = evaluate(config, keys, rows);
  const gaps = rows.filter((row) => row.kind === config.gapKind).length;
  const summary = { discovered: new Set(keys).size, registry: rows.length, gaps, ceiling: config.ceiling };
  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, name: config.name, ok: failures.length === 0, ...summary, failures }, null, 2));
    return failures.length === 0 ? 0 : 1;
  }
  console.log(`${TOOL}: ${config.name}: discovered ${summary.discovered}, registry ${summary.registry}, ${config.gapKind} ${gaps} (ceiling ${config.ceiling})`);
  if (failures.length === 0) {
    console.log('OK');
    return 0;
  }
  const byType = new Map();
  for (const failure of failures) byType.set(failure.type, [...(byType.get(failure.type) ?? []), failure]);
  for (const [type, group] of byType) {
    console.error(`FAIL ${type} (${group.length})`);
    for (const failure of group.slice(0, 30)) console.error(`  ${failure.message}`);
    if (group.length > 30) console.error(`  ... and ${group.length - 30} more`);
    console.error(`  next: ${group[0].next}`);
  }
  console.error(`${TOOL}: ${failures.length} problem(s). The registry only shrinks: fix the cause each message names; do not edit the ceiling or delete the canary to pass.`);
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
    if (error instanceof SetupError) {
      console.error(`${TOOL}: ${error.message}`);
      process.exitCode = 2;
    } else {
      console.error(`${TOOL}: unexpected error: ${error?.stack ?? error}`);
      process.exitCode = 2;
    }
  }
}
