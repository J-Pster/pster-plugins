// Loads services.json (+ the gitignored services.local.json), merges, and validates the result
// ONCE. Every problem is collected and reported together; nothing downstream re-checks shape.
// Pure parts (parseConfig, mergeLocal, expandTokens) are exported for tests.

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { findCycle } from './graph.mjs';
import { defaultHealth, parseHealth } from './health.mjs';

export class ConfigError extends Error {
  constructor(source, problems) {
    super(`Invalid service config (${source}):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export const KINDS = ['docker-compose', 'process', 'oneshot'];
export const TOKENS = ['PROJECT_ROOT', 'LAN_IP'];
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const COMMON = ['name', 'kind', 'description', 'dependsOn', 'cwd', 'env', 'envFile', 'timeoutSec'];
const FIELDS = {
  'docker-compose': [...COMMON, 'health', 'composeFile', 'composeServices', 'projectName'],
  process: [...COMMON, 'health', 'command', 'args', 'port'],
  oneshot: [...COMMON, 'command', 'args'],
};
const DEFAULT_TIMEOUT_SEC = { 'docker-compose': 120, process: 60, oneshot: 600 };
const TOP_FIELDS = new Set(['$schema', 'description', 'root', 'lanIp', 'services']);
const LOCAL_TOP_FIELDS = new Set(['$schema', 'description', 'lanIp', 'services']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Names of ${TOKEN} placeholders in a string. */
export function findTokens(value) {
  return [...String(value).matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]);
}

/** Replaces ${TOKEN} placeholders. `values` maps a token to a string or a () => string. */
export function expandTokens(value, values) {
  return String(value).replace(/\$\{([^}]*)\}/g, (_, token) => {
    if (!(token in values)) throw new Error(`unknown placeholder \${${token}}`);
    const v = values[token];
    return typeof v === 'function' ? v() : v;
  });
}

function checkTokens(where, value, problems) {
  for (const token of findTokens(value)) {
    if (!TOKENS.includes(token)) {
      problems.push(`${where}: unknown placeholder \${${token}} (known: ${TOKENS.map((t) => `\${${t}}`).join(', ')})`);
    }
  }
}

function parseService(raw, index, problems) {
  const where = typeof raw?.name === 'string' ? `service "${raw.name}"` : `services[${index}]`;
  const local = [];
  const add = (msg) => local.push(`${where}: ${msg}`);

  if (!isObject(raw)) {
    problems.push(`${where}: must be an object`);
    return null;
  }
  if (typeof raw.name !== 'string' || !NAME_RE.test(raw.name)) {
    add('"name" is required: lowercase letters, digits and dashes, starting with a letter or digit');
  }
  if (!KINDS.includes(raw.kind)) {
    add(`"kind" must be one of ${KINDS.join(', ')} (got ${JSON.stringify(raw.kind)})`);
    problems.push(...local);
    return null;
  }
  const allowed = new Set(FIELDS[raw.kind]);
  const extra = Object.keys(raw).filter((k) => !allowed.has(k));
  if (extra.length > 0) add(`unknown field(s) for kind "${raw.kind}": ${extra.join(', ')}`);

  const dependsOn = raw.dependsOn ?? [];
  if (!isStringArray(dependsOn)) add('"dependsOn" must be an array of service names');
  const cwd = raw.cwd ?? '.';
  if (typeof cwd !== 'string' || cwd === '') add('"cwd" must be a non-empty path relative to the project root');
  const env = raw.env ?? {};
  if (!isObject(env) || !Object.values(env).every((v) => typeof v === 'string')) {
    add('"env" must be an object of string values (quote numbers: "PORT": "3000")');
  } else {
    for (const [k, v] of Object.entries(env)) checkTokens(`${where} env.${k}`, v, local);
  }
  if (raw.envFile !== undefined && (typeof raw.envFile !== 'string' || raw.envFile === '')) {
    add('"envFile" must be a path relative to the service cwd');
  }
  const timeoutSec = raw.timeoutSec ?? DEFAULT_TIMEOUT_SEC[raw.kind];
  if (!(Number.isInteger(timeoutSec) && timeoutSec > 0)) add('"timeoutSec" must be a positive integer');

  const svc = {
    name: raw.name,
    kind: raw.kind,
    description: raw.description ?? '',
    dependsOn: isStringArray(dependsOn) ? dependsOn : [],
    cwd,
    env: isObject(env) ? env : {},
    envFile: raw.envFile ?? null,
    timeoutSec,
  };

  if (raw.kind === 'process' || raw.kind === 'oneshot') {
    if (typeof raw.command !== 'string' || raw.command.trim() === '') add('"command" is required');
    else if (/\s/.test(raw.command)) add('"command" is one executable; put its arguments in "args"');
    const args = raw.args ?? [];
    if (!isStringArray(args)) add('"args" must be an array of strings');
    else args.forEach((a, i) => checkTokens(`${where} args[${i}]`, a, local));
    svc.command = raw.command;
    svc.args = isStringArray(args) ? args : [];
  }
  if (raw.kind === 'process') {
    const port = raw.port ?? null;
    if (port !== null && !(Number.isInteger(port) && port >= 1 && port <= 65535)) {
      add('"port" must be an integer 1-65535');
    }
    svc.port = port;
  }
  if (raw.kind === 'docker-compose') {
    svc.composeFile = raw.composeFile ?? 'docker-compose.yml';
    if (typeof svc.composeFile !== 'string' || svc.composeFile === '') add('"composeFile" must be a path');
    svc.composeServices = raw.composeServices ?? [];
    if (!isStringArray(svc.composeServices)) add('"composeServices" must be an array of compose service names');
    svc.projectName = raw.projectName ?? null;
    if (svc.projectName !== null && !/^[a-z0-9][a-z0-9_-]*$/.test(svc.projectName)) {
      add('"projectName" must be lowercase letters, digits, dashes and underscores');
    }
  }
  if (raw.kind !== 'oneshot') {
    if (raw.health === undefined) {
      svc.health = defaultHealth(raw.kind, svc.port ?? null);
    } else {
      const parsed = parseHealth(raw.health);
      if (!parsed.ok) {
        add(parsed.error);
        svc.health = [];
      } else {
        svc.health = parsed.checks;
        for (const c of parsed.checks) {
          if (c.type === 'docker' && raw.kind !== 'docker-compose') add('a "docker" check only applies to kind "docker-compose"');
          if (c.type === 'process' && raw.kind !== 'process') add('a "process" check only applies to kind "process"');
          if (c.type === 'http') checkTokens(`${where} health url`, c.url, local);
        }
      }
    }
  }

  problems.push(...local);
  return svc;
}

/**
 * Validates and normalizes an already-merged config object. Throws ConfigError listing every
 * problem. `source` names the file(s) in the message.
 */
export function parseConfig(raw, source = 'services.json') {
  const problems = [];
  if (!isObject(raw)) throw new ConfigError(source, ['the file must contain a JSON object']);
  const extra = Object.keys(raw).filter((k) => !TOP_FIELDS.has(k));
  if (extra.length > 0) problems.push(`unknown top-level field(s): ${extra.join(', ')}`);
  if (raw.root !== undefined && (typeof raw.root !== 'string' || raw.root === '')) {
    problems.push('"root" must be a path relative to the folder holding services.json');
  }
  if (raw.lanIp !== undefined && !/^\d{1,3}(\.\d{1,3}){3}$/.test(String(raw.lanIp))) {
    problems.push('"lanIp" must be an IPv4 address');
  }
  if (!Array.isArray(raw.services) || raw.services.length === 0) {
    problems.push('"services" must be a non-empty array');
    throw new ConfigError(source, problems);
  }

  const services = raw.services.map((s, i) => parseService(s, i, problems)).filter(Boolean);
  const seen = new Set();
  for (const s of services) {
    if (seen.has(s.name)) problems.push(`duplicate service name "${s.name}"`);
    seen.add(s.name);
  }
  for (const s of services) {
    for (const dep of s.dependsOn) {
      if (dep === s.name) problems.push(`service "${s.name}" depends on itself`);
      else if (!seen.has(dep)) problems.push(`service "${s.name}" depends on unknown service "${dep}"`);
    }
  }
  if (problems.length === 0) {
    const cycle = findCycle(services);
    if (cycle) problems.push(`dependency cycle: ${cycle.join(' -> ')}`);
  }
  if (problems.length > 0) throw new ConfigError(source, problems);
  return { root: raw.root ?? '../..', lanIp: raw.lanIp ?? null, services };
}

/**
 * Applies services.local.json on top of services.json: a service with an existing name gets its
 * fields shallow-merged (env one level deeper), a new name is appended, lanIp replaces.
 */
export function mergeLocal(base, local, localSource = 'services.local.json') {
  if (!isObject(local)) throw new ConfigError(localSource, ['the file must contain a JSON object']);
  const extra = Object.keys(local).filter((k) => !LOCAL_TOP_FIELDS.has(k));
  if (extra.length > 0) throw new ConfigError(localSource, [`unknown top-level field(s): ${extra.join(', ')}`]);
  const patches = local.services ?? [];
  if (!Array.isArray(patches)) throw new ConfigError(localSource, ['"services" must be an array']);
  const merged = structuredClone(base);
  merged.services = Array.isArray(merged.services) ? merged.services : [];
  for (const [i, patch] of patches.entries()) {
    if (!isObject(patch) || typeof patch.name !== 'string') {
      throw new ConfigError(localSource, [`services[${i}] needs a "name" matching a service (or a new one)`]);
    }
    const existing = merged.services.find((s) => s.name === patch.name);
    if (existing) Object.assign(existing, patch, { env: { ...(existing.env ?? {}), ...(patch.env ?? {}) } });
    else if (patch.kind === undefined) {
      throw new ConfigError(localSource, [
        `"${patch.name}" is not in services.json, so this is a new local-only service and needs "kind" (or fix the name)`,
      ]);
    } else merged.services.push(structuredClone(patch));
  }
  if (local.lanIp !== undefined) merged.lanIp = local.lanIp;
  return merged;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new ConfigError(path, [`cannot read or parse JSON: ${err.message}`]);
  }
}

/** Reads, merges and validates the config of the platform folder. */
export function loadConfig(platformDir) {
  const basePath = join(platformDir, 'services.json');
  const localPath = join(platformDir, 'services.local.json');
  if (!existsSync(basePath)) {
    throw new ConfigError(basePath, ['file not found (copy services.example.json to services.json and edit it)']);
  }
  let raw = readJson(basePath);
  let source = 'services.json';
  if (existsSync(localPath)) {
    raw = mergeLocal(raw, readJson(localPath));
    source = 'services.json + services.local.json';
  }
  const config = parseConfig(raw, source);
  const root = isAbsolute(config.root) ? config.root : resolve(platformDir, config.root);
  if (!existsSync(root)) throw new ConfigError(source, [`"root" resolves to ${root}, which does not exist`]);
  return { ...config, root, platformDir };
}
