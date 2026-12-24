#!/usr/bin/env node
/**
 * feature-map-check.mjs: keeps a human-readable FEATURE MAP honest against the code. Framework-free: the framework
 * knowledge lives in an extractor command that prints the real screen keys (route paths, screen names, page ids).
 *
 * Map (`feature-map.json`): { "features": [ { id, title?, userTypes[], routes[], parent?, twin?, coveredBy?[] } ] }
 *   id         grammar from `idPattern` (default area.feature, lower-case, dots and dashes)
 *   routes     screen keys the extractor must know; every extracted key must be claimed or sit in the `unmapped` baseline
 *   twin       the id of the same feature on the other platform, or { "none": "<reason>", "ticket": "<id>" };
 *              reasons come from `reasons`; reasons in `ticketReasons` (planned, real-gap) REQUIRE a ticket matching
 *              `ticketPattern`, otherwise "no twin" becomes a silent excuse. Absent or the bare string "none" is
 *              "undecided" and must be frozen in the `parity` baseline. An explicit `parent` inherits its decision.
 *   coveredBy  "kind:value" entries; `coverageResolvers` maps a kind to a file template with {value}; the file must exist.
 *              A feature with none is "uncovered" and must be frozen in the `coverage` baseline.
 *
 * Config (`--config=<file>`; keys starting with "_" are notes):
 *   map, extractor (a command printing a JSON array of keys, { "keys": [...], "rawCount": n }, or one key per line),
 *   userTypes?, idPattern?, reasons?, ticketReasons?, ticketPattern?, coverageResolvers?, sibling? (REQUIRED when set:
 *   a missing sibling map exits 2, it is never silently skipped), baselines? { unmapped?, parity?, coverage? }
 *
 * Baselines are `{ "maxEntries": n, "ids": [...] }`: `maxEntries` must equal the number of ids so the cap ratchets down
 * with the list; a duplicate id fails; an id that no longer needs freezing is "stale: remove it".
 * Blind-spot guard: when the extractor reports `rawCount` (raw tokens seen) it must equal the keys it extracted, and
 * duplicate keys are a failure, so a screen it cannot parse is loud, not invisible.
 *
 * Usage: node feature-map-check.mjs --config=<file> [--cwd=<dir>] [--json]
 * Exit: 0 pass, 1 policy failure, 2 setup or tool error.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TOOL = 'feature-map-check';
const HELP = `Usage: node feature-map-check.mjs --config=<file> [--cwd=<dir>] [--json]

Validates a feature map against an extractor command's screen keys: id grammar, duplicate ids, unknown and unclaimed
screens, parity decisions (planned and real-gap need a ticket), coverage resolution, baselines whose maxEntries equals
their entry count.
Exit: 0 pass, 1 policy failure, 2 setup or tool error.`;

class SetupError extends Error {}

const CONFIG_KEYS = new Set(['map', 'extractor', 'userTypes', 'idPattern', 'reasons', 'ticketReasons', 'ticketPattern', 'coverageResolvers', 'sibling', 'baselines']);
const BASELINE_KINDS = ['unmapped', 'parity', 'coverage'];
const DEFAULT_ID_PATTERN = '^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)*$';
const DEFAULT_TICKET_PATTERN = '^[A-Z][A-Z0-9]+-[0-9]+$';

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
  if (tokens.length === 0) throw new SetupError('empty extractor command');
  const options = { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  const result = tokens[0] === 'node' ? spawnSync(process.execPath, tokens.slice(1), options) : spawnSync(command, { ...options, shell: true });
  if (result.error) throw new SetupError(`cannot run "${command}": ${result.error.message}`);
  if (result.status !== 0) throw new SetupError(`extractor "${command}" exited ${result.status}: ${(result.stderr || result.stdout).trim().slice(0, 1000)}. A failing extractor is never read as "no screens".`);
  return result.stdout;
}

function readJson(file, label) {
  if (!existsSync(file)) throw new SetupError(`${label} not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new SetupError(`${label} is not valid JSON: ${error.message}`);
  }
}

/** Parses extractor output: `{ keys, rawCount? }`, a JSON array of keys, or one key per line. */
export function parseExtractor(text) {
  const trimmed = text.trim();
  if (trimmed === '') return { keys: [], rawCount: null };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new SetupError(`the extractor printed invalid JSON: ${error.message}`);
    }
    const keys = Array.isArray(parsed) ? parsed : parsed.keys;
    if (!Array.isArray(keys) || !keys.every((key) => typeof key === 'string' && key !== '')) throw new SetupError('the extractor must print an array of non-empty string keys (or { "keys": [...], "rawCount": n })');
    const rawCount = Array.isArray(parsed) ? null : parsed.rawCount ?? null;
    if (rawCount !== null && !Number.isInteger(rawCount)) throw new SetupError('the extractor "rawCount" must be an integer');
    return { keys, rawCount };
  }
  return { keys: trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean), rawCount: null };
}

function normalizeConfig(raw, label) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SetupError(`${label}: the top level must be an object`);
  const config = Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith('_')));
  const unknown = Object.keys(config).filter((key) => !CONFIG_KEYS.has(key));
  if (unknown.length > 0) throw new SetupError(`${label}: unknown key(s) ${unknown.join(', ')}. Known keys: ${[...CONFIG_KEYS].join(', ')}`);
  if (typeof config.map !== 'string' || typeof config.extractor !== 'string') throw new SetupError(`${label}: "map" and "extractor" are required strings`);
  const compile = (source, name) => {
    try {
      return new RegExp(source);
    } catch (error) {
      throw new SetupError(`${label}: "${name}" is not a valid regex: ${error.message}`);
    }
  };
  const baselines = config.baselines ?? {};
  const badBaseline = Object.keys(baselines).filter((key) => !BASELINE_KINDS.includes(key));
  if (badBaseline.length > 0) throw new SetupError(`${label}: unknown baseline(s) ${badBaseline.join(', ')}; use ${BASELINE_KINDS.join(', ')}`);
  return {
    ...config,
    idRegex: compile(config.idPattern ?? DEFAULT_ID_PATTERN, 'idPattern'),
    ticketRegex: compile(config.ticketPattern ?? DEFAULT_TICKET_PATTERN, 'ticketPattern'),
    ticketReasons: config.ticketReasons ?? ['planned', 'real-gap'],
    reasons: config.reasons ?? null,
    userTypes: config.userTypes ?? null,
    coverageResolvers: config.coverageResolvers ?? {},
    baselines,
  };
}

function loadBaseline(file, label, cwd) {
  const parsed = readJson(path.resolve(cwd, file), `${label} baseline`);
  if (!parsed || !Array.isArray(parsed.ids) || !parsed.ids.every((id) => typeof id === 'string')) throw new SetupError(`${label} baseline ${file} must be { "maxEntries": n, "ids": [...] }`);
  return { file, ids: parsed.ids, maxEntries: parsed.maxEntries };
}

/**
 * Pure evaluation. `files` answers "does this path exist" so tests need no disk for coverage.
 * @returns {{type: string, id?: string, message: string, next: string}[]}
 */
export function evaluate({ config, features, extracted, siblingIds, baselines, exists }) {
  const failures = [];
  const add = (type, message, next, id) => failures.push({ type, id, message, next });
  const extractedSet = new Set(extracted.keys);

  if (extracted.rawCount !== null && extracted.rawCount !== extracted.keys.length) {
    add('extractor-blind-spot', `the extractor saw ${extracted.rawCount} raw screen token(s) but extracted ${extracted.keys.length} key(s)`, 'A screen the extractor cannot parse is invisible to this check. Add a fixture for the missed shape and teach the extractor (second routes array, alias, destructured screen).');
  }
  const seenKeys = new Set();
  for (const key of extracted.keys) {
    if (seenKeys.has(key)) add('duplicate-screen-key', `the extractor produced the screen key "${key}" twice`, 'Two screens with one key cannot be mapped. Rename one screen or make the key include its container.');
    seenKeys.add(key);
  }

  const ids = new Map();
  const claimed = new Map();
  for (const feature of features) {
    const id = feature.id;
    if (typeof id !== 'string' || !config.idRegex.test(id)) {
      add('bad-id', `feature id ${JSON.stringify(id)} does not match ${config.idRegex}`, 'Use the area.feature grammar, for example "billing.invoices".', String(id));
      continue;
    }
    if (ids.has(id)) add('duplicate-id', `feature id "${id}" appears more than once`, 'Give each feature a unique id.', id);
    ids.set(id, feature);
    if (!Array.isArray(feature.userTypes) || feature.userTypes.length === 0) add('bad-user-type', `"${id}" has no userTypes`, 'List who can reach this feature.', id);
    else if (config.userTypes) {
      for (const type of feature.userTypes.filter((item) => !config.userTypes.includes(item))) add('bad-user-type', `"${id}" lists unknown user type "${type}" (known: ${config.userTypes.join(', ')})`, 'Use a known user type or add the type to the config.', id);
    }
    if (!Array.isArray(feature.routes) || feature.routes.length === 0) add('no-routes', `"${id}" lists no routes`, 'Point the feature at the screen keys the extractor prints (use the extractor output to find them).', id);
    for (const route of feature.routes ?? []) {
      if (!extractedSet.has(route)) add('unknown-route', `"${id}" names the screen "${route}", which the extractor does not produce`, 'The route was removed or renamed: update the map in the same change as the code.', id);
      if (claimed.has(route) && claimed.get(route) !== id) add('route-claimed-twice', `the screen "${route}" is claimed by "${claimed.get(route)}" and "${id}"`, 'One screen belongs to one feature; use `parent` for a feature hosted inside another.', id);
      claimed.set(route, id);
    }
  }
  for (const feature of features) {
    if (feature.parent !== undefined && !ids.has(feature.parent)) add('bad-parent', `"${feature.id}" has parent "${feature.parent}", which is not a feature id`, 'Fix the parent id.', feature.id);
  }

  const frozen = (kind) => baselines[kind] ?? { ids: [], maxEntries: 0, file: null };
  const checkStale = (kind, needed, label) => {
    const baseline = frozen(kind);
    for (const id of baseline.ids.filter((entry) => !needed.has(entry))) add('stale-baseline', `${baseline.file} still freezes ${label} "${id}", which no longer needs it`, `Remove "${id}" from ${baseline.file} and lower maxEntries.`, id);
  };
  const checkCap = (kind) => {
    const baseline = frozen(kind);
    if (!baseline.file) return;
    const unique = new Set(baseline.ids);
    if (unique.size !== baseline.ids.length) add('duplicate-baseline-entry', `${baseline.file} lists an id twice`, 'Delete the duplicate.');
    if (baseline.maxEntries !== baseline.ids.length) add('baseline-cap', `${baseline.file} has maxEntries ${baseline.maxEntries} but ${baseline.ids.length} id(s)`, `Set maxEntries to ${baseline.ids.length}. The cap ratchets down with the list and is never raised to make room.`);
  };

  const unmappedNeeded = new Set([...extractedSet].filter((key) => !claimed.has(key)));
  for (const key of unmappedNeeded) {
    if (!frozen('unmapped').ids.includes(key)) add('unmapped-screen', `the screen "${key}" belongs to no feature`, 'Add it to a feature in the map (classify it). Freezing it in the unmapped baseline is for legacy screens only, with a reviewer.', key);
  }
  checkStale('unmapped', unmappedNeeded, 'screen');

  const decided = (feature, seen = new Set()) => {
    const twin = feature.twin;
    if (twin !== undefined && twin !== 'none') return true;
    if (feature.parent && ids.has(feature.parent) && !seen.has(feature.parent)) return decided(ids.get(feature.parent), new Set([...seen, feature.id]));
    return false;
  };
  const undecided = new Set();
  for (const feature of ids.values()) {
    const twin = feature.twin;
    if (twin && typeof twin === 'object') {
      if (typeof twin.none !== 'string') add('bad-twin', `"${feature.id}" has a twin object without a "none" reason`, 'Use { "none": "<reason>", "ticket": "<id>" } or a twin id.', feature.id);
      else {
        if (config.reasons && !config.reasons.includes(twin.none)) add('bad-reason', `"${feature.id}" has the parity reason "${twin.none}" (allowed: ${config.reasons.join(', ')})`, 'Use one of the allowed reasons.', feature.id);
        if (config.ticketReasons.includes(twin.none) && !(typeof twin.ticket === 'string' && config.ticketRegex.test(twin.ticket))) add('ticket-required', `"${feature.id}" has the parity reason "${twin.none}" without a ticket matching ${config.ticketRegex}`, `A "${twin.none}" decision needs a ticket id so it cannot become a silent excuse.`, feature.id);
      }
    } else if (typeof twin === 'string' && twin !== 'none') {
      if (siblingIds && !siblingIds.has(twin)) add('unknown-twin', `"${feature.id}" names the twin "${twin}", which the sibling map does not have`, 'Fix the twin id or decide { "none": reason }.', feature.id);
    } else if (!decided(feature)) {
      undecided.add(feature.id);
      if (!frozen('parity').ids.includes(feature.id)) add('undecided-parity', `"${feature.id}" has no parity decision`, 'Set "twin" to the id on the other platform, or { "none": "<reason>", "ticket": "<id>" }.', feature.id);
    }
  }
  checkStale('parity', undecided, 'feature');

  const uncovered = new Set();
  for (const feature of ids.values()) {
    const entries = Array.isArray(feature.coveredBy) ? feature.coveredBy : [];
    for (const entry of entries) {
      const match = /^([^:]+):(.+)$/.exec(entry);
      if (!match) {
        add('bad-covered-by', `"${feature.id}" has coveredBy entry ${JSON.stringify(entry)} (expected kind:value)`, 'Write kind:value, for example e2e:checkout.', feature.id);
        continue;
      }
      const template = config.coverageResolvers[match[1]];
      if (template === undefined) add('bad-covered-by', `"${feature.id}" uses the unknown coverage kind "${match[1]}" (known: ${Object.keys(config.coverageResolvers).join(', ') || 'none configured'})`, 'Add the kind to coverageResolvers or fix the entry.', feature.id);
      else if (!exists(template.replace('{value}', match[2]))) add('covered-by-missing', `"${feature.id}" says it is covered by ${entry}, but ${template.replace('{value}', match[2])} does not exist`, 'Fix the path or remove the claim.', feature.id);
    }
    if (entries.length === 0) {
      uncovered.add(feature.id);
      if (!frozen('coverage').ids.includes(feature.id)) add('uncovered', `"${feature.id}" has no coveredBy`, 'Name the test that covers it (coveredBy), or freeze it in the coverage baseline with a reviewer.', feature.id);
    }
  }
  checkStale('coverage', uncovered, 'feature');
  for (const kind of BASELINE_KINDS) checkCap(kind);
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
  if (!values.config) throw new SetupError('pass --config=<file> (try --help)');
  const cwd = path.resolve(baseCwd, values.cwd ?? '.');
  const config = normalizeConfig(readJson(path.resolve(cwd, values.config), 'config'), values.config);
  const map = readJson(path.resolve(cwd, config.map), 'feature map');
  if (!Array.isArray(map.features) || map.features.length === 0) throw new SetupError(`${config.map} needs a non-empty "features" array`);
  const extracted = parseExtractor(runCommand(config.extractor, cwd));
  if (extracted.keys.length === 0) throw new SetupError('the extractor produced no screen keys. An empty screen list would read as "nothing to map"; fix the extractor.');
  let siblingIds = null;
  if (config.sibling) {
    const sibling = readJson(path.resolve(cwd, config.sibling), 'sibling feature map (required because "sibling" is set; a sibling that is not checked out is never silently skipped)');
    siblingIds = new Set((sibling.features ?? []).map((feature) => feature.id));
  }
  const baselines = {};
  for (const kind of BASELINE_KINDS) if (config.baselines[kind]) baselines[kind] = loadBaseline(config.baselines[kind], kind, cwd);
  const failures = evaluate({ config, features: map.features, extracted, siblingIds, baselines, exists: (file) => existsSync(path.resolve(cwd, file)) });
  const ok = failures.length === 0;
  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, ok, features: map.features.length, screens: extracted.keys.length, failures }, null, 2));
    return ok ? 0 : 1;
  }
  console.log(`${TOOL}: ${map.features.length} feature(s), ${extracted.keys.length} screen(s)`);
  if (ok) {
    console.log('OK');
    return 0;
  }
  const byType = new Map();
  for (const failure of failures) byType.set(failure.type, [...(byType.get(failure.type) ?? []), failure]);
  for (const [type, group] of byType) {
    console.error(`FAIL ${type} (${group.length})`);
    for (const failure of group.slice(0, 30)) console.error(`  ${failure.message}`);
    console.error(`  next: ${group[0].next}`);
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
