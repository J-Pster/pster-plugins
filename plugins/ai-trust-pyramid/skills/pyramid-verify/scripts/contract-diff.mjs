#!/usr/bin/env node
/**
 * contract-diff.mjs: a contract between TWO sources of truth, with a two-sided allowlist of reviewed exceptions.
 *
 * Shape: each side yields a set of keys (routes, env vars, feature flags, enum values, CORS origins). The check fails
 * on any asymmetric difference that is not in the allowlist, and ALSO on any allowlist entry that matches nothing, so
 * the exception list shrinks monotonically and cannot rot into noise.
 *
 * Config (`.trust-pyramid/contracts/<name>.json`; keys starting with "_" are notes):
 *   name        string
 *   left, right { "command": "node scripts/export-routes.mjs" } or { "file": "exports/gateway.json" }, plus optional
 *               "format": "keys" (default: JSON array of strings or { key } objects, or one key per line),
 *               "openapi-no-security" (every VERB /path of an OpenAPI document whose effective security is empty;
 *               OPTIONS skipped), "openapi-all" (every VERB /path), and "label" (name shown in messages)
 *   normalize   "identity" (default) | "lowercase" | "verb-path" (upper-case verb, drop query, strip a prefix,
 *               `{id}` `:id` `<id>` -> `:p`, `{proxy+}` -> `*`, collapse slashes, drop a trailing slash)
 *   normalizeOptions  { "stripPrefix": "/api" } for verb-path
 *   allowlist   path of a JSON array (or { "entries": [...] }) of { direction, key, reason, addedAt }; direction is
 *               "left-only" (in left, absent from right) or "right-only"; reason 10+ characters; addedAt YYYY-MM-DD
 *
 * Output: `unlisted` (regressions, exit 1) and `stale` (allowlist entries matching nothing, exit 1: delete them).
 * Fail loud: a missing source file, a failing command, an empty side or a malformed allowlist exits 2. The only
 * escape is the environment variable TRUST_CONTRACT_SKIP=<contract name>, for a source that lives in a checkout this
 * machine does not have: it prints a WARNING that the contract proved nothing and exits 0 (tested; CI must not set it).
 *
 * Usage: node contract-diff.mjs --config=<file> [--cwd=<dir>] [--json]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TOOL = 'contract-diff';
const HELP = `Usage: node contract-diff.mjs --config=<file> [--cwd=<dir>] [--json]

Compares two key sets (left and right) and fails on any difference that is not in the reviewed allowlist, and on any
allowlist entry that matches nothing (stale). Env TRUST_CONTRACT_SKIP=<name> skips a contract whose source file is
absent, with a warning (never set it in CI).
Exit: 0 pass, 1 policy failure, 2 setup or tool error.`;

class SetupError extends Error {}

const KNOWN_KEYS = new Set(['name', 'left', 'right', 'normalize', 'normalizeOptions', 'allowlist']);
const SIDE_KEYS = new Set(['command', 'file', 'format', 'label']);
const FORMATS = new Set(['keys', 'openapi-no-security', 'openapi-all']);
const DIRECTIONS = ['left-only', 'right-only'];
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head'];

function parseArgs(argv) {
  const values = {};
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new SetupError(`unexpected argument "${arg}" (try --help)`);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (name === 'json' || name === 'help') flags[name] = true;
    else if (name === 'config' || name === 'cwd') {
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
  if (tokens.length === 0) throw new SetupError('empty command');
  const options = { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const result = tokens[0] === 'node' ? spawnSync(process.execPath, tokens.slice(1), options) : spawnSync(command, { ...options, shell: true });
  if (result.error) throw new SetupError(`cannot run "${command}": ${result.error.message}`);
  if (result.status !== 0) throw new SetupError(`"${command}" exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 1000)}`);
  return result.stdout;
}

/** Keys of an OpenAPI document. `onlyOpen` keeps the operations whose effective security requirement is empty. */
export function openApiKeys(document, { onlyOpen }) {
  if (!document || typeof document !== 'object' || typeof document.paths !== 'object' || document.paths === null) throw new SetupError('the OpenAPI document has no "paths" object');
  const rootSecurity = Array.isArray(document.security) ? document.security : [];
  const keys = [];
  for (const [route, item] of Object.entries(document.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = item?.[method];
      if (!operation) continue;
      const security = Array.isArray(operation.security) ? operation.security : rootSecurity;
      const open = security.length === 0 || security.every((requirement) => requirement && Object.keys(requirement).length === 0);
      if (onlyOpen && !open) continue;
      keys.push(`${method.toUpperCase()} ${route}`);
    }
  }
  return keys;
}

function keysFromText(text, label) {
  const trimmed = text.trim();
  if (trimmed === '') return [];
  if (trimmed.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new SetupError(`${label} is not valid JSON: ${error.message}`);
    }
    return parsed.map((item) => {
      const key = typeof item === 'string' ? item : item?.key;
      if (typeof key !== 'string' || key === '') throw new SetupError(`${label} has an entry without a string key: ${JSON.stringify(item)}`);
      return key;
    });
  }
  return trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Built-in normalizers. */
export function makeNormalizer(name, options = {}) {
  if (name === 'identity') return (key) => key;
  if (name === 'lowercase') return (key) => key.trim().toLowerCase();
  if (name === 'verb-path') {
    const prefix = typeof options.stripPrefix === 'string' ? options.stripPrefix.replace(/\/+$/, '') : '';
    return (key) => {
      const match = /^(\S+)\s+(\S.*)$/.exec(key.trim());
      const verb = match ? match[1].toUpperCase() : '';
      let route = (match ? match[2] : key.trim()).split(/[?#]/)[0];
      if (prefix && (route === prefix || route.startsWith(`${prefix}/`))) route = route.slice(prefix.length) || '/';
      route = route
        .replace(/\{[^}]*\+\}/g, '*')
        .replace(/\{[^}/]+\}|<[^>/]+>|\[[^\]/]+\]|:[A-Za-z_][\w-]*/g, ':p')
        .replace(/\/{2,}/g, '/');
      if (route.length > 1) route = route.replace(/\/+$/, '');
      if (!route.startsWith('/') && !route.startsWith('*')) route = `/${route}`;
      return verb ? `${verb} ${route}` : route;
    };
  }
  throw new SetupError(`unknown normalizer "${name}". Built in: identity, lowercase, verb-path`);
}

function readJson(file, label) {
  if (!existsSync(file)) throw new SetupError(`${label} not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new SetupError(`${label} is not valid JSON: ${error.message}`);
  }
}

/** Reads one side. Returns `{ keys }`, or `{ missingFile }` when a `file` source does not exist. */
function readSide(side, which, cwd) {
  const label = side.label ?? which;
  const format = side.format ?? 'keys';
  if (!FORMATS.has(format)) throw new SetupError(`${which}.format "${format}" is unknown. Use ${[...FORMATS].join(', ')}`);
  let text;
  if (side.command) text = runCommand(side.command, cwd);
  else {
    const file = path.resolve(cwd, side.file);
    if (!existsSync(file)) return { missingFile: file, label };
    text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  }
  if (format === 'keys') return { keys: keysFromText(text, `${label} source`), label };
  let document;
  try {
    document = JSON.parse(text);
  } catch (error) {
    throw new SetupError(`${label} source is not valid JSON: ${error.message}`);
  }
  return { keys: openApiKeys(document, { onlyOpen: format === 'openapi-no-security' }), label };
}

/** Validates the allowlist entries; returns normalized entries. */
export function validateAllowlist(raw, normalize, label = 'allowlist') {
  const entries = Array.isArray(raw) ? raw : raw?.entries;
  if (!Array.isArray(entries)) throw new SetupError(`${label} must be an array of entries or { "entries": [...] }`);
  const seen = new Set();
  return entries.map((entry, index) => {
    const where = `${label} entry ${index}`;
    if (!entry || typeof entry !== 'object') throw new SetupError(`${where} is not an object`);
    if (!DIRECTIONS.includes(entry.direction)) throw new SetupError(`${where}: "direction" must be one of ${DIRECTIONS.join(', ')}`);
    const key = entry.key ?? entry.route;
    if (typeof key !== 'string' || key === '') throw new SetupError(`${where}: "key" must be a non-empty string`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 10) throw new SetupError(`${where} (${key}): "reason" must explain the exception in 10+ characters`);
    if (typeof entry.addedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.addedAt) || Number.isNaN(Date.parse(entry.addedAt))) throw new SetupError(`${where} (${key}): "addedAt" must be a YYYY-MM-DD date`);
    const normalized = normalize(key);
    const id = `${entry.direction}|${normalized}`;
    if (seen.has(id)) throw new SetupError(`${where}: duplicate entry for ${entry.direction} ${normalized}`);
    seen.add(id);
    return { direction: entry.direction, key: normalized, reason: entry.reason, addedAt: entry.addedAt };
  });
}

/**
 * Pure comparison.
 * @param {string[]} leftKeys normalized
 * @param {string[]} rightKeys normalized
 * @param {{direction: string, key: string}[]} allowlist normalized entries
 * @returns {{unlisted: {direction: string, key: string}[], stale: {direction: string, key: string}[], allowed: number}}
 */
export function diffContract(leftKeys, rightKeys, allowlist) {
  const left = new Set(leftKeys);
  const right = new Set(rightKeys);
  const mismatches = [
    ...[...left].filter((key) => !right.has(key)).map((key) => ({ direction: 'left-only', key })),
    ...[...right].filter((key) => !left.has(key)).map((key) => ({ direction: 'right-only', key })),
  ].sort((a, b) => a.direction.localeCompare(b.direction) || a.key.localeCompare(b.key));
  const listed = new Set(allowlist.map((entry) => `${entry.direction}|${entry.key}`));
  const present = new Set(mismatches.map((item) => `${item.direction}|${item.key}`));
  return {
    unlisted: mismatches.filter((item) => !listed.has(`${item.direction}|${item.key}`)),
    stale: allowlist.filter((entry) => !present.has(`${entry.direction}|${entry.key}`)).map(({ direction, key }) => ({ direction, key })).sort((a, b) => a.key.localeCompare(b.key)),
    allowed: mismatches.length - mismatches.filter((item) => !listed.has(`${item.direction}|${item.key}`)).length,
  };
}

function normalizeConfig(raw, label) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SetupError(`${label}: the top level must be an object`);
  const config = Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith('_')));
  const unknown = Object.keys(config).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length > 0) throw new SetupError(`${label}: unknown key(s) ${unknown.join(', ')}. Known keys: ${[...KNOWN_KEYS].join(', ')}.`);
  if (typeof config.name !== 'string' || config.name === '') throw new SetupError(`${label}: "name" must be a non-empty string`);
  for (const which of ['left', 'right']) {
    const side = config[which];
    if (!side || typeof side !== 'object') throw new SetupError(`${label}: "${which}" must be an object with "command" or "file"`);
    const badKey = Object.keys(side).filter((key) => !key.startsWith('_') && !SIDE_KEYS.has(key));
    if (badKey.length > 0) throw new SetupError(`${label}: ${which} has unknown key(s) ${badKey.join(', ')}`);
    if (Boolean(side.command) === Boolean(side.file)) throw new SetupError(`${label}: ${which} needs exactly one of "command" or "file"`);
  }
  if (typeof config.allowlist !== 'string' || config.allowlist === '') throw new SetupError(`${label}: "allowlist" must be a path (an empty list is a file holding [])`);
  return config;
}

/**
 * CLI entry.
 * @param {string[]} argv
 * @param {string} baseCwd
 * @param {NodeJS.ProcessEnv} env
 * @returns {number} exit code
 */
export function main(argv = process.argv.slice(2), baseCwd = process.cwd(), env = process.env) {
  const { values, flags } = parseArgs(argv);
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  if (!values.config) throw new SetupError('pass --config=<contract config file> (try --help)');
  const cwd = path.resolve(baseCwd, values.cwd ?? '.');
  const config = normalizeConfig(readJson(path.resolve(cwd, values.config), 'config'), values.config);
  const normalize = makeNormalizer(config.normalize ?? 'identity', config.normalizeOptions ?? {});

  const sides = { left: readSide(config.left, 'left', cwd), right: readSide(config.right, 'right', cwd) };
  const missing = Object.entries(sides).filter(([, side]) => side.missingFile);
  if (missing.length > 0) {
    const detail = missing.map(([which, side]) => `${which} (${side.label}): ${side.missingFile}`).join('; ');
    if (env.TRUST_CONTRACT_SKIP === config.name) {
      console.error(`${TOOL}: WARNING contract "${config.name}" SKIPPED because TRUST_CONTRACT_SKIP=${config.name} and a source is absent (${detail}). This run proves nothing about the contract; CI must not set this variable.`);
      return 0;
    }
    throw new SetupError(`source file not found, so the contract cannot be checked: ${detail}. Check out the other repository or export the file. A missing source is never read as a pass. (On a machine that cannot have it, set TRUST_CONTRACT_SKIP=${config.name} knowingly; CI must not.)`);
  }
  for (const [which, side] of Object.entries(sides)) {
    if (side.keys.length === 0) throw new SetupError(`the ${which} side (${side.label}) produced no keys. A contract against an empty set passes nothing; fix the extractor or the file.`);
  }
  const left = [...new Set(sides.left.keys.map(normalize))];
  const right = [...new Set(sides.right.keys.map(normalize))];
  const allowlist = validateAllowlist(readJson(path.resolve(cwd, config.allowlist), 'allowlist'), normalize, config.allowlist);
  const result = diffContract(left, right, allowlist);
  const ok = result.unlisted.length === 0 && result.stale.length === 0;
  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, name: config.name, ok, left: left.length, right: right.length, allowed: result.allowed, unlisted: result.unlisted, stale: result.stale }, null, 2));
    return ok ? 0 : 1;
  }
  console.log(`${TOOL}: ${config.name}: ${sides.left.label} ${left.length} keys, ${sides.right.label} ${right.length} keys, ${result.allowed} reviewed exception(s)`);
  if (ok) {
    console.log('OK');
    return 0;
  }
  const where = (direction) => (direction === 'left-only' ? `${sides.left.label} but NOT in ${sides.right.label}` : `${sides.right.label} but NOT in ${sides.left.label}`);
  if (result.unlisted.length > 0) {
    console.error(`FAIL unlisted (${result.unlisted.length}): differences that are not reviewed exceptions`);
    for (const item of result.unlisted.slice(0, 40)) console.error(`  ${item.key}  is in ${where(item.direction)}`);
    console.error(`  next: make the two sources agree (fix whichever is wrong). Only an intended difference gets an entry in ${config.allowlist}: { "direction", "key", "reason", "addedAt" }, reviewed by a person.`);
  }
  if (result.stale.length > 0) {
    console.error(`FAIL stale (${result.stale.length}): allowlist entries that match nothing`);
    for (const item of result.stale.slice(0, 40)) console.error(`  ${item.direction} ${item.key}`);
    console.error(`  next: delete these entries from ${config.allowlist}; the exception list only shrinks.`);
  }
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
