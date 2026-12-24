#!/usr/bin/env node
/**
 * copies-check.mjs: a single source of truth for UNAVOIDABLE copies of a file (or of fragments of it).
 *
 * Some code is copied, not imported (a request signer in several serverless functions, a resolution chain in two
 * services, a fixture shared by two apps). Copies drift silently. This check compares every copy with a designated
 * reference and fails on drift.
 *
 * Manifest (`copies.manifest.json`; keys starting with "_" are notes; paths are relative to the repos root):
 *   root         optional, relative to the manifest folder; overridden by --root and env TRUST_COPIES_ROOT
 *   discovery    optional { "fileName": "signer.ts", "ignore": ["generated/"] }: every file with that name under the
 *                root must be listed in some group, so a NEW copy cannot appear unlisted
 *   groups[]     { name, why, mode: "whole-file" | "extract", reference, copies[], extract?[], forbid?[] }
 *     whole-file  digest of the normalized text (CRLF to LF, trailing whitespace dropped) must equal the reference
 *     extract     for copies that legitimately differ elsewhere: each regex in `extract` (a string, or
 *                 { pattern, flags }) is applied to reference and copy; the matched fragments, whitespace-squashed,
 *                 must be identical. A regex that matches nothing in the REFERENCE is reported, not skipped
 *     forbid      regexes that must NOT appear outside comments in any file of the group (a removed fallback)
 *
 * Exit: 0 no drift, 1 drift (or unlisted copy, or forbidden text), 2 setup error (bad manifest, root or file missing).
 * A missing checkout is exit 2, so it is never mistaken for drift and never read as a pass.
 *
 * Usage: node copies-check.mjs [--manifest=copies.manifest.json] [--root=<dir>] [--json]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const TOOL = 'copies-check';
const HELP = `Usage: node copies-check.mjs [--manifest=copies.manifest.json] [--root=<dir>] [--json]

Compares each copy with its reference (whole file, or extracted fragments), rejects unlisted copies found by file
name, and rejects forbidden text. Root: --root, env TRUST_COPIES_ROOT, manifest "root", or the manifest folder.
Exit: 0 no drift, 1 drift, 2 setup error (missing file or checkout).`;

class SetupError extends Error {}

const GROUP_KEYS = new Set(['name', 'why', 'mode', 'reference', 'copies', 'extract', 'forbid']);
const SKIPPED = new Set(['node_modules', '.git']);

function parseArgs(argv) {
  const values = {};
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new SetupError(`unexpected argument "${arg}" (try --help)`);
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (name === 'json' || name === 'help') flags[name] = true;
    else if (name === 'manifest' || name === 'root') {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++index];
      if (!value) throw new SetupError(`"--${name}" needs a value`);
      values[name] = value;
    } else throw new SetupError(`unknown option "--${name}" (try --help)`);
  }
  return { values, flags };
}

/** CRLF to LF, trailing whitespace dropped per line, one final newline. */
export const normalizeText = (text) => `${text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '')}\n`;

const digest = (text) => createHash('sha256').update(text).digest('hex');
const squash = (text) => text.replace(/\s+/g, ' ').trim();

/** Removes block comments, `//` comments (not inside a URL) and `#` comment lines. */
export function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\w"'`])\/\/[^\n]*/g, '$1')
    .replace(/^[ \t]*#[^\n]*/gm, '');
}

function compile(spec, where) {
  const pattern = typeof spec === 'string' ? spec : spec?.pattern;
  const flags = typeof spec === 'object' && spec ? spec.flags ?? '' : '';
  if (typeof pattern !== 'string' || pattern === '') throw new SetupError(`${where}: expected a regex string or { pattern, flags }`);
  try {
    return new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
  } catch (error) {
    throw new SetupError(`${where}: invalid regex ${JSON.stringify(pattern)}: ${error.message}`);
  }
}

/** Fragments one regex matches in a text, whitespace-squashed. */
export function fragments(regex, text) {
  return [...text.matchAll(regex)].map((match) => squash(match[0]));
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.groups) || manifest.groups.length === 0) throw new SetupError('the manifest needs a non-empty "groups" array');
  const names = new Set();
  const groups = manifest.groups.map((raw, index) => {
    const group = Object.fromEntries(Object.entries(raw ?? {}).filter(([key]) => !key.startsWith('_')));
    const where = `groups[${index}]${group.name ? ` "${group.name}"` : ''}`;
    const unknown = Object.keys(group).filter((key) => !GROUP_KEYS.has(key));
    if (unknown.length > 0) throw new SetupError(`${where}: unknown key(s) ${unknown.join(', ')}`);
    if (typeof group.name !== 'string' || group.name === '') throw new SetupError(`${where}: "name" is required`);
    if (names.has(group.name)) throw new SetupError(`${where}: duplicate group name`);
    names.add(group.name);
    if (typeof group.why !== 'string' || group.why.trim().length < 10) throw new SetupError(`${where}: "why" must say why this file is copied instead of imported (10+ characters)`);
    if (group.mode !== 'whole-file' && group.mode !== 'extract') throw new SetupError(`${where}: "mode" must be "whole-file" or "extract"`);
    if (typeof group.reference !== 'string' || group.reference === '') throw new SetupError(`${where}: "reference" is required`);
    if (!Array.isArray(group.copies) || group.copies.length === 0 || !group.copies.every((copy) => typeof copy === 'string' && copy !== '')) throw new SetupError(`${where}: "copies" must be a non-empty array of paths`);
    if (group.copies.includes(group.reference)) throw new SetupError(`${where}: the reference cannot also be one of its copies`);
    if (group.mode === 'extract' && (!Array.isArray(group.extract) || group.extract.length === 0)) throw new SetupError(`${where}: mode "extract" needs a non-empty "extract" array`);
    if (group.mode === 'whole-file' && group.extract) throw new SetupError(`${where}: "extract" only applies to mode "extract"`);
    return {
      ...group,
      extractRegexes: (group.extract ?? []).map((spec, at) => compile(spec, `${where}.extract[${at}]`)),
      forbidRegexes: (group.forbid ?? []).map((spec, at) => compile(spec, `${where}.forbid[${at}]`)),
    };
  });
  if (manifest.discovery !== undefined) {
    if (typeof manifest.discovery?.fileName !== 'string' || manifest.discovery.fileName === '') throw new SetupError('"discovery.fileName" must be a non-empty string');
  }
  return groups;
}

function walk(root, relative = '', ignore = [], output = []) {
  for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isSymbolicLink() || ignore.some((fragment) => `${child}/`.includes(fragment))) continue;
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) walk(root, child, ignore, output);
    } else if (entry.isFile()) output.push(child);
  }
  return output;
}

function firstDifference(left, right) {
  const a = left.split('\n');
  const b = right.split('\n');
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    if (a[index] !== b[index]) return { line: index + 1, reference: a[index] ?? '(end of file)', copy: b[index] ?? '(end of file)' };
  }
  return null;
}

/**
 * Pure group evaluation over already-read texts.
 * @param {object} group validated group
 * @param {Map<string, string>} texts path -> raw text for the reference and every copy
 * @returns {{type: string, file?: string, message: string}[]}
 */
export function evaluateGroup(group, texts) {
  const problems = [];
  const reference = normalizeText(texts.get(group.reference));
  if (group.mode === 'whole-file') {
    const wanted = digest(reference);
    for (const copy of group.copies) {
      const text = normalizeText(texts.get(copy));
      if (digest(text) === wanted) continue;
      const diff = firstDifference(reference, text);
      problems.push({ type: 'drift', file: copy, message: `${copy} differs from ${group.reference}${diff ? ` (first difference at line ${diff.line}: reference "${diff.reference.trim().slice(0, 80)}" vs copy "${diff.copy.trim().slice(0, 80)}")` : ''}` });
    }
  } else {
    group.extractRegexes.forEach((regex, index) => {
      const wanted = fragments(regex, reference);
      if (wanted.length === 0) {
        problems.push({ type: 'reference-missing-fragment', file: group.reference, message: `extract[${index}] ${regex} matches nothing in the reference ${group.reference}; a fragment check that matches nothing proves nothing, so tighten the regex or fix the reference` });
        return;
      }
      for (const copy of group.copies) {
        const found = fragments(regex, normalizeText(texts.get(copy)));
        if (found.length === wanted.length && found.every((item, at) => item === wanted[at])) continue;
        const at = wanted.findIndex((item, position) => item !== found[position]);
        problems.push({ type: 'drift', file: copy, message: `${copy} differs from ${group.reference} in the fragment matched by extract[${index}] ${regex} (${found.length} vs ${wanted.length} fragments${at >= 0 ? `; first difference: reference "${wanted[at].slice(0, 80)}" vs copy "${(found[at] ?? '(missing)').slice(0, 80)}"` : ''})` });
      }
    });
  }
  for (const [file, raw] of texts) {
    const code = stripComments(raw);
    for (const regex of group.forbidRegexes) {
      regex.lastIndex = 0;
      if (regex.test(code)) problems.push({ type: 'forbidden', file, message: `${file} contains text that must not appear outside comments: ${regex}` });
    }
  }
  return problems;
}

/**
 * CLI entry.
 * @param {string[]} argv
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} env
 * @returns {number} exit code
 */
export function main(argv = process.argv.slice(2), cwd = process.cwd(), env = process.env) {
  const { values, flags } = parseArgs(argv);
  if (flags.help) {
    console.log(HELP);
    return 0;
  }
  const manifestFile = path.resolve(cwd, values.manifest ?? 'copies.manifest.json');
  if (!existsSync(manifestFile)) throw new SetupError(`manifest not found: ${manifestFile}`);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^﻿/, ''));
  } catch (error) {
    throw new SetupError(`manifest is not valid JSON: ${error.message}`);
  }
  const groups = validateManifest(manifest);
  const manifestDir = path.dirname(manifestFile);
  const root = path.resolve(values.root ?? env.TRUST_COPIES_ROOT ?? (manifest.root ? path.resolve(manifestDir, manifest.root) : manifestDir));
  if (!existsSync(root)) throw new SetupError(`repos root not found: ${root}. Pass --root=<dir>, set TRUST_COPIES_ROOT, or set "root" in the manifest.`);

  const missing = [];
  const texts = new Map();
  for (const group of groups) {
    for (const file of [group.reference, ...group.copies]) {
      const full = path.resolve(root, file);
      if (!existsSync(full)) missing.push(`${file} (group "${group.name}")`);
      else if (!texts.has(file)) texts.set(file, readFileSync(full, 'utf8'));
    }
  }
  if (missing.length > 0) throw new SetupError(`${missing.length} file(s) not found under ${root}: ${missing.join(', ')}. Check out the missing repository or fix the path; a missing copy is never read as "no drift".`);

  const problems = [];
  for (const group of groups) {
    const groupTexts = new Map([group.reference, ...group.copies].map((file) => [file, texts.get(file)]));
    for (const problem of evaluateGroup(group, groupTexts)) problems.push({ group: group.name, why: group.why, ...problem });
  }
  if (manifest.discovery) {
    const listed = new Set(groups.flatMap((group) => [group.reference, ...group.copies]).map((file) => path.resolve(root, file)));
    const found = walk(root, '', manifest.discovery.ignore ?? []).filter((file) => path.posix.basename(file) === manifest.discovery.fileName);
    for (const file of found) {
      if (!listed.has(path.resolve(root, file))) problems.push({ group: '(discovery)', why: '', type: 'unlisted-copy', file, message: `${file} is a copy of ${manifest.discovery.fileName} that no group lists` });
    }
  }
  const ok = problems.length === 0;
  if (flags.json) {
    console.log(JSON.stringify({ tool: TOOL, ok, root, groups: groups.length, problems }, null, 2));
    return ok ? 0 : 1;
  }
  console.log(`${TOOL}: ${groups.length} group(s) under ${root}`);
  if (ok) {
    console.log('OK');
    return 0;
  }
  for (const problem of problems) console.error(`FAIL ${problem.type} [${problem.group}] ${problem.message}`);
  const reasons = [...new Set(problems.filter((problem) => problem.why).map((problem) => `  ${problem.group}: ${problem.why}`))];
  if (reasons.length > 0) console.error(`Why these files are copies:\n${reasons.join('\n')}`);
  console.error('next: make the copy match the reference (change the reference first when the reference is the one that is wrong, then copy it everywhere in the same change). An unlisted copy is added to a group in the manifest, or deleted.');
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
