#!/usr/bin/env node
// install-guard.mjs: write the guard rules file for a repository, validate it, print the settings fragment.
//
//   node install-guard.mjs --repo . [--packs core,git] [--force] [--json]   write .trust-pyramid/agent-guard.rules.json
//   node install-guard.mjs --repo . --check [--json]                         validate an existing file, list the rules
//   node install-guard.mjs --print-settings                                  print the settings fragment (never edits settings)
//
// The plugin registers the hook itself; the fragment is for installs without the plugin and for the
// permissions.deny entries that protect the guard. This script never edits any settings file.
// Exit codes: 0 ok; 2 setup error (unknown pack, pack needing parameters, file exists, invalid file).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKS } from './engine/packs.mjs';
import { RULES_REL, loadRules, summarizeRules } from './guard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATES = join(HERE, '..', 'templates');
export const GUARD_SCRIPT = join(HERE, 'guard.mjs').replace(/\\/g, '/');

const HELP = `install-guard.mjs: create and check the agent guard rules file.
  --repo <dir>        target repository (default .)
  --packs a,b         packs to enable (default: from the template, core,git)
  --force             overwrite an existing rules file
  --check             validate the existing file and list every resolved rule
  --print-settings    print the settings fragment (hook registration for non-plugin installs and
                      permissions.deny entries); never edits settings
  --json              machine output
Packs: ${Object.keys(PACKS).join(', ')}. Packs that need parameters (workspace, agents) are written by hand,
see references/rule-packs.md. Exit 0 ok, 2 setup error.
`;

function parseArgs(argv) {
  const a = { repo: '.', packs: null, force: false, check: false, printSettings: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === '--repo') a.repo = argv[++i];
    else if (t === '--packs') a.packs = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (t === '--force') a.force = true;
    else if (t === '--check') a.check = true;
    else if (t === '--print-settings') a.printSettings = true;
    else if (t === '--json') a.json = true;
    else if (t === '--help' || t === '-h') a.help = true;
    else throw new Error(`unknown argument "${t}"`);
  }
  return a;
}

function fill(value, vars) {
  if (typeof value === 'string') return Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{{${k}}}`, v), value);
  if (Array.isArray(value)) return value.map((v) => fill(v, vars));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vars)]));
  return value;
}

/** The settings fragment with the guard script path filled in. */
export function settingsFragment() {
  const tpl = JSON.parse(readFileSync(join(TEMPLATES, 'settings-fragment.json'), 'utf8'));
  return fill(tpl, { GUARD_SCRIPT });
}

/** Names of packs that cannot be enabled by name alone. */
export function packsNeedingParams(names) {
  return names.filter((n) => PACKS[n] && (PACKS[n].required.length > 0 || PACKS[n].oneOf));
}

/** Build the rules file object for a pack list (template with packs replaced). */
export function buildRulesFile(packs) {
  const tpl = JSON.parse(readFileSync(join(TEMPLATES, 'agent-guard.rules.json'), 'utf8'));
  if (packs) tpl.packs = packs;
  return tpl;
}

function report(args, res, extra = {}) {
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ...res, ...extra }, null, 2)}\n`);
    return;
  }
  if (!res.ok) {
    process.stderr.write(`${res.errors.map((e) => `error: ${e}`).join('\n')}\n`);
    return;
  }
  const lines = [`rules file: ${res.path}`, `${res.rules.length} rules:`];
  for (const r of res.rules) lines.push(`  ${r.id}  kind=${r.kind}${r.critical ? '  critical' : ''}  grant=${r.grant}${r.bypass ? `  bypass=${r.bypass}` : ''}`);
  process.stdout.write(`${lines.join('\n')}\n`);
  if (extra.next) process.stdout.write(`${extra.next}\n`);
}

function check(path) {
  const loaded = loadRules({ explicit: path });
  if (loaded.status === 'none') return { ok: false, errors: [`no rules file at ${path}`] };
  if (loaded.status === 'invalid') return { ok: false, errors: loaded.errors, path: loaded.path };
  return { ok: true, path: loaded.path, rules: summarizeRules(loaded.config) };
}

export function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`error: ${err.message}\n${HELP}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.printSettings) {
    process.stdout.write(`${JSON.stringify(settingsFragment(), null, 2)}\n`);
    return 0;
  }
  const path = join(resolve(args.repo), ...RULES_REL.split('/'));
  if (args.check) {
    const res = check(path);
    report(args, res);
    return res.ok ? 0 : 2;
  }
  const packs = args.packs ?? buildRulesFile(null).packs;
  const unknown = packs.filter((n) => !PACKS[n]);
  if (unknown.length > 0) {
    process.stderr.write(`error: unknown pack(s) ${unknown.join(', ')} (known: ${Object.keys(PACKS).join(', ')})\n`);
    return 2;
  }
  const needy = packsNeedingParams(packs);
  if (needy.length > 0) {
    process.stderr.write(`error: pack(s) ${needy.join(', ')} need parameters; write them into ${RULES_REL} by hand (see references/rule-packs.md)\n`);
    return 2;
  }
  if (existsSync(path) && !args.force) {
    process.stderr.write(`error: ${path} already exists; run with --check to inspect it or --force to overwrite\n`);
    return 2;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(buildRulesFile(packs), null, 2)}\n`);
  const res = check(path);
  if (!res.ok) {
    rmSync(path, { force: true });
    report(args, res);
    return 2;
  }
  report(args, res, {
    next: 'Next: write the deny, near-miss and grant tests for each rule, then run "install-guard.mjs --print-settings" and give the fragment to the owner. Protect the rules file (see references/self-protection.md).',
  });
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
