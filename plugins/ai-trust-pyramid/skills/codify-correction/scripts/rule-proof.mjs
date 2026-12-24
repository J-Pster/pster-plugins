#!/usr/bin/env node
/**
 * rule-proof.mjs: prove that a check can fail on the real mistake and pass on the good example.
 *
 * A check nobody has seen fail proves nothing. For every manifest entry this script:
 *   0. runs `command` on the clean tree: it must exit 0 (negative control, so a later failure is caused by the fixture);
 *   1. writes the BAD fixture, runs `command`, requires a non-zero exit AND every `expectOutputContains` string (rule id
 *      and fix message), then deletes the fixture. A bad fixture that exits 0 means "the rule matches nothing";
 *   2. writes the GOOD fixture, runs `command`, requires exit 0, then deletes it;
 *   3. optional mutation check: replaces `find` with `replace` in the rule's own file, runs the rule's test command,
 *      requires it to FAIL (the test notices the rule body was removed), then restores the file byte for byte.
 * Scratch files and folders are always removed, even when a step fails.
 *
 * Manifest (.trust-pyramid/rule-proofs.json): { "proofs": [ {
 *   "rule": "no-raw-timers",
 *   "command": ["node", "tools/trust-kit/ratchet.mjs", "--mode=check"]  (array, run without a shell) or a shell string,
 *   "cwd": ".",                                       optional, relative to --root
 *   "bad":  { "path": "src/__proof__/bad.ts",  "content": "..." },
 *   "good": { "path": "src/__proof__/good.ts", "content": "..." },
 *   "expectOutputContains": ["no-raw-timers", "use scheduler.after"],   required, non-empty
 *   "mutation": { "file": "rules/no-raw-timers.mjs", "find": "report(", "replace": "noop(", "command": ["node","--test","rules/"] } } ] }
 *
 * Usage: node rule-proof.mjs --manifest .trust-pyramid/rule-proofs.json [--root .] [--json]
 * Exit:  0 every proof holds, 1 a proof failed, 2 manifest or setup error (a crash is never read as a proof).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const HELP = `rule-proof.mjs: show that each check fails on the bad example and passes on the good one.

Usage: node rule-proof.mjs --manifest .trust-pyramid/rule-proofs.json [--root .] [--json]

Manifest entry: { rule, command, cwd?, bad: {path, content}, good: {path, content}, expectOutputContains: [..], mutation?: {file, find, replace, command} }
'command' is an argument array (preferred, no shell) or a shell string. Fixture paths are relative to --root.
Exit codes: 0 all proofs hold, 1 a proof failed, 2 manifest or setup error.`;

class ProofSetupError extends Error {}

const REQUIRED = (entry, key, index) => {
  if (entry[key] === undefined || entry[key] === null) throw new ProofSetupError(`manifest entry ${index} (${entry.rule ?? 'no rule'}): "${key}" is required`);
};

function validateFixture(fixture, label, root, rule) {
  if (!fixture || typeof fixture.path !== 'string' || typeof fixture.content !== 'string') {
    throw new ProofSetupError(`${rule}: ${label} needs a string "path" and a string "content"`);
  }
  const resolved = path.resolve(root, fixture.path);
  const relative = path.relative(root, resolved);
  if (path.isAbsolute(fixture.path) || relative.startsWith('..') || relative === '') {
    throw new ProofSetupError(`${rule}: ${label}.path "${fixture.path}" must be a relative path inside the root`);
  }
  return resolved;
}

/** Validates a manifest object and returns normalized entries. Throws ProofSetupError. */
export function loadManifest(data, root) {
  const entries = Array.isArray(data) ? data : data?.proofs;
  if (!Array.isArray(entries) || entries.length === 0) throw new ProofSetupError('manifest needs a non-empty "proofs" array');
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new ProofSetupError(`manifest entry ${index} is not an object`);
    for (const key of ['rule', 'command', 'bad', 'good', 'expectOutputContains']) REQUIRED(entry, key, index);
    if (typeof entry.rule !== 'string' || entry.rule === '') throw new ProofSetupError(`manifest entry ${index}: "rule" must be a non-empty string`);
    if (!(typeof entry.command === 'string' || (Array.isArray(entry.command) && entry.command.length > 0 && entry.command.every((a) => typeof a === 'string')))) {
      throw new ProofSetupError(`${entry.rule}: "command" must be a string or a non-empty array of strings`);
    }
    if (!Array.isArray(entry.expectOutputContains) || entry.expectOutputContains.length === 0 || entry.expectOutputContains.some((s) => typeof s !== 'string' || s === '')) {
      throw new ProofSetupError(`${entry.rule}: "expectOutputContains" must list at least the rule id (a bare non-zero exit could be a crash, not the rule)`);
    }
    const cwd = path.resolve(root, entry.cwd ?? '.');
    const badPath = validateFixture(entry.bad, 'bad', root, entry.rule);
    const goodPath = validateFixture(entry.good, 'good', root, entry.rule);
    if (badPath === goodPath) throw new ProofSetupError(`${entry.rule}: bad and good fixtures must use different paths`);
    if (entry.mutation !== undefined) {
      const m = entry.mutation;
      if (!m || typeof m.file !== 'string' || typeof m.find !== 'string' || typeof m.replace !== 'string' || !m.command) {
        throw new ProofSetupError(`${entry.rule}: mutation needs file, find, replace and command`);
      }
      if (m.find === m.replace || m.find === '') throw new ProofSetupError(`${entry.rule}: mutation "find" must be non-empty and differ from "replace"`);
    }
    return { ...entry, cwd, badPath, goodPath };
  });
}

function execCommand(command, cwd) {
  const result = Array.isArray(command)
    ? spawnSync(command[0] === 'node' ? process.execPath : command[0], command.slice(1), { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    : spawnSync(command, { cwd, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new ProofSetupError(`could not run ${JSON.stringify(command)}: ${result.error.message}`);
  if (result.status === null) throw new ProofSetupError(`${JSON.stringify(command)} was killed (${result.signal}); a crash is not a proof`);
  if (result.status === 126 || result.status === 127) throw new ProofSetupError(`${JSON.stringify(command)} exited ${result.status} (command not runnable): fix the manifest command`);
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/** Writes a fixture, remembering which directories had to be created so they can be removed again. */
function writeScratch(file, content, cleanup) {
  if (existsSync(file)) throw new ProofSetupError(`${file} already exists: a proof fixture must never overwrite a real file`);
  const missing = [];
  let dir = path.dirname(file);
  while (!existsSync(dir)) {
    missing.push(dir);
    dir = path.dirname(dir);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  cleanup.push(() => {
    rmSync(file, { force: true });
    for (const created of missing) {
      try {
        rmdirSync(created);
      } catch { /* not empty: something else lives there, leave it */ }
    }
  });
}

const runCleanup = (cleanup) => {
  while (cleanup.length > 0) cleanup.pop()();
};

/** Runs one entry. Returns { rule, ok, steps[] }. Throws ProofSetupError for setup problems. */
export function proveEntry(entry, { controlCache = new Map() } = {}) {
  const steps = [];
  const record = (name, ok, detail) => {
    steps.push({ name, ok, detail });
    return ok;
  };
  const commandKey = `${entry.cwd}|${JSON.stringify(entry.command)}`;
  if (!controlCache.has(commandKey)) controlCache.set(commandKey, execCommand(entry.command, entry.cwd));
  const control = controlCache.get(commandKey);
  if (!record('control', control.status === 0, control.status === 0 ? 'command passes on the clean tree' : `command already fails (exit ${control.status}) without the fixtures, so a failure on the bad fixture proves nothing. Fix or freeze the existing hits first.\n${control.output.slice(0, 400)}`)) {
    return { rule: entry.rule, ok: false, steps };
  }

  const cleanup = [];
  try {
    writeScratch(entry.badPath, entry.bad.content, cleanup);
    const bad = execCommand(entry.command, entry.cwd);
    runCleanup(cleanup);
    if (bad.status === 0) {
      record('bad', false, 'the bad fixture exited 0: the rule matches nothing (zero-match is a failure). Check the file globs, roots and extensions, then the rule body.');
    } else {
      const missing = entry.expectOutputContains.filter((s) => !bad.output.includes(s));
      record('bad', missing.length === 0, missing.length === 0 ? `fails with exit ${bad.status} and names ${entry.expectOutputContains.map((s) => JSON.stringify(s)).join(', ')}` : `fails with exit ${bad.status} but the output lacks ${missing.map((s) => JSON.stringify(s)).join(', ')}: the failure may not come from this rule, or the message does not say what to write instead.\n${bad.output.slice(0, 400)}`);
    }

    writeScratch(entry.goodPath, entry.good.content, cleanup);
    const good = execCommand(entry.command, entry.cwd);
    runCleanup(cleanup);
    record('good', good.status === 0, good.status === 0 ? 'passes on the good example' : `the good example fails (exit ${good.status}): the rule is too broad, a false positive.\n${good.output.slice(0, 400)}`);

    if (entry.mutation) {
      const target = path.resolve(entry.cwd, entry.mutation.file);
      if (!existsSync(target) || !statSync(target).isFile()) throw new ProofSetupError(`${entry.rule}: mutation file ${entry.mutation.file} does not exist`);
      const original = readFileSync(target);
      const text = original.toString('utf8');
      const occurrences = text.split(entry.mutation.find).length - 1;
      if (occurrences !== 1) throw new ProofSetupError(`${entry.rule}: mutation "find" must match exactly once in ${entry.mutation.file} (found ${occurrences})`);
      cleanup.push(() => writeFileSync(target, original));
      writeFileSync(target, text.replace(entry.mutation.find, () => entry.mutation.replace));
      const mutated = execCommand(entry.mutation.command, entry.cwd);
      runCleanup(cleanup);
      record('mutation', mutated.status !== 0, mutated.status !== 0 ? 'the rule tests fail when the rule body is broken' : 'the rule tests still pass with the rule body broken: the invalid case does not really test the rule');
    }
  } finally {
    runCleanup(cleanup);
  }
  return { rule: entry.rule, ok: steps.every((s) => s.ok), steps };
}

/** Runs a whole manifest object. */
export function prove(manifestData, root) {
  const entries = loadManifest(manifestData, root);
  const controlCache = new Map();
  const results = entries.map((entry) => proveEntry(entry, { controlCache }));
  return { results, failed: results.filter((r) => !r.ok).length };
}

function parseArgs(argv) {
  const options = { root: '.', json: false, manifest: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--manifest') options.manifest = argv[++i];
    else if (arg.startsWith('--manifest=')) options.manifest = arg.slice(11);
    else if (arg === '--root') options.root = argv[++i];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else throw new ProofSetupError(`unknown argument "${arg}". Run with --help.`);
  }
  return options;
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(`${HELP}\n`);
      return 0;
    }
    if (!options.manifest) throw new ProofSetupError('--manifest <file> is required');
    const root = path.resolve(options.root);
    const manifestFile = path.resolve(root, options.manifest);
    if (!existsSync(manifestFile)) throw new ProofSetupError(`manifest ${options.manifest} does not exist. Write it as described in references/rule-proof.md.`);
    let data;
    try {
      data = JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^﻿/, ''));
    } catch (error) {
      throw new ProofSetupError(`manifest is not valid JSON: ${error.message}`);
    }
    const report = prove(data, root);
    if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else {
      for (const result of report.results) {
        process.stdout.write(`${result.ok ? 'PROVEN' : 'FAILED'} ${result.rule}\n`);
        for (const step of result.steps) process.stdout.write(`  ${step.ok ? 'ok  ' : 'FAIL'} ${step.name}: ${step.detail}\n`);
      }
      process.stdout.write(`${report.results.length - report.failed}/${report.results.length} rules proven\n`);
    }
    return report.failed > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof ProofSetupError) {
      process.stderr.write(`rule-proof: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
