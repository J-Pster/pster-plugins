#!/usr/bin/env node
/**
 * detect-enforcement.mjs: list the mechanisms that already enforce rules in a repository, with file:line evidence,
 * grouped by pyramid level. Read-only. It reports what exists and what looks orphaned; it does not judge a rule.
 *
 * Usage: node detect-enforcement.mjs --root <dir> [--json]
 * Exit:  0 ok, 2 setup error (missing root, bad argument). Findings never change the exit code.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { LayoutError, detectLayout } from '../../ratchet-gate/scripts/layout.mjs';

const HELP = `detect-enforcement.mjs: enumerate enforcement mechanisms with file:line evidence.

Usage: node detect-enforcement.mjs --root <dir> [--json]

Output groups: L1 architecture, L2 deterministic checks (lint, baselines, git hooks, CI, agent hooks),
L3 verification tests, state (.trust-pyramid, vendored kit), plus warnings (orphans, unwired hooks).
Both gate layouts are recognized: trust-kit (trust-kit.*.config.json, tools/trust-kit) and lint-kit (lint-kit.*.json,
tools/lint-kit). "gate" in the JSON names the layout, its version and its check and update commands.
Exit codes: 0 ok, 2 setup error.`;

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', '.venv', 'venv', '__pycache__', '.gradle', '.turbo', '.cache']);
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

const LINT_CONFIGS = [
  [/^eslint\.config\.(js|mjs|cjs|ts|mts|cts)$/, 'eslint'],
  [/^\.eslintrc(\.(json|js|cjs|yml|yaml))?$/, 'eslint'],
  [/^\.oxlintrc\.json$/, 'oxlint'],
  [/^biome\.jsonc?$/, 'biome'],
  [/^\.stylelintrc(\.(json|js|cjs|yml|yaml))?$/, 'stylelint'],
  [/^stylelint\.config\.(js|mjs|cjs)$/, 'stylelint'],
  [/^(ruff|\.ruff)\.toml$/, 'ruff'],
  [/^\.golangci\.(yml|yaml|toml|json)$/, 'golangci-lint'],
  [/^\.rubocop\.yml$/, 'rubocop'],
  [/^clippy\.toml$|^\.clippy\.toml$/, 'clippy'],
  [/^\.flake8$/, 'flake8'],
  [/^\.pylintrc$/, 'pylint'],
  [/^tflint\.hcl$|^\.tflint\.hcl$/, 'tflint'],
  [/^\.semgrep\.ya?ml$|^semgrep\.ya?ml$/, 'semgrep'],
  [/^sgconfig\.ya?ml$/, 'ast-grep'],
  [/^phpstan\.neon(\.dist)?$/, 'phpstan'],
  [/^detekt\.ya?ml$/, 'detekt'],
  [/^trust-kit(\.[\w-]+)?\.config\.json$/, 'trust-kit'],
  [/^lint-kit\.[\w-]+\.json$/, 'lint-kit'],
];
const ARCH_CONFIGS = [
  [/^\.dependency-cruiser\.(cjs|js|mjs|json)$/, 'dependency-cruiser'],
  [/^\.importlinter$/, 'import-linter'],
  [/^\.go-arch-lint\.ya?ml$/, 'go-arch-lint'],
  [/^nx\.json$/, 'nx'],
  [/^tach\.toml$/, 'tach'],
];
const BASELINE_NAMES = /^(trust-baseline(\.[\w-]+)?\.json|eslint-suppressions\.json|\.rubocop_todo\.yml|phpstan-baseline\.neon|detekt-baseline\.xml|\.betterer\.results|[\w.-]*baseline[\w.-]*\.json)$/;
const TEST_NAME = /(contract|conformance|property|snapshot|inventory)/i;
const TEST_FILE = /\.(test|spec)\.|(^|\/)(tests?|__tests__)\/|_test\.(go|py)$|test_.*\.py$|Test\.java$/;
const CHECK_WORDS = /(ratchet|trust-kit|lint|eslint|oxlint|ruff|tsc|typecheck|type-check|test|jest|vitest|pytest|go vet|cargo|mypy|stylelint|depcruise|verify|check)/i;

const rel = (root, file) => path.relative(root, file).replaceAll('\\', '/');
const readText = (file) => {
  try {
    if (statSync(file).size > MAX_TEXT_BYTES) return '';
    return readFileSync(file, 'utf8').replace(/^﻿/, '');
  } catch {
    return '';
  }
};
const lineOf = (text, regex) => {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) if (regex.test(lines[i])) return i + 1;
  return 1;
};

/** All files under root (repo-relative, forward slashes), skipping dependency and build folders. */
function walk(root) {
  const files = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        visit(path.join(dir, entry.name));
      } else if (entry.isFile()) files.push(rel(root, path.join(dir, entry.name)));
    }
  };
  visit(root);
  return files.sort();
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Counts rule keys of the JSON-shaped lint configs we can read cheaply. */
function countRules(text, tool) {
  if (!['oxlint', 'eslint', 'biome'].includes(tool)) return undefined;
  const data = parseJson(text);
  if (!data || typeof data !== 'object') return undefined;
  const count = (rules) => (rules && typeof rules === 'object' ? Object.values(rules).filter((v) => !/^(off|0)$/.test(String(Array.isArray(v) ? v[0] : v))).length : 0);
  let total = count(data.rules);
  for (const override of Array.isArray(data.overrides) ? data.overrides : []) total += count(override.rules);
  return total;
}

function depcruiseRuleCount(text) {
  const names = text.match(/name\s*:\s*['"`][^'"`]+['"`]/g) ?? [];
  return names.length;
}

function hookRunsCheck(text) {
  const body = text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n');
  return CHECK_WORDS.test(body);
}

function detectGitHooks(root, files, evidence, warnings) {
  const gitConfig = readText(path.join(root, '.git', 'config'));
  const hooksPath = /hooksPath\s*=\s*(.+)/.exec(gitConfig)?.[1]?.trim();
  const dirs = new Map();
  for (const file of files) {
    const match = /^(\.husky|\.githooks)\/([^/]+)$/.exec(file);
    if (match && !match[2].startsWith('_') && !match[2].endsWith('.md')) dirs.set(match[1], [...(dirs.get(match[1]) ?? []), file]);
  }
  for (const [dir, hookFiles] of dirs) {
    const normalized = hooksPath === undefined ? undefined : hooksPath.replace(/[/\\]$/, '');
    const active = dir === '.husky' ? normalized === '.husky' || normalized === '.husky/_' : normalized === dir;
    for (const file of hookFiles) {
      const text = readText(path.join(root, file));
      const runs = hookRunsCheck(text);
      evidence.L2.push({ kind: 'git-hook', file, line: 1, detail: `${path.posix.basename(file)} hook${runs ? ' runs a check' : ' runs NO check'}${active ? '' : `, but core.hooksPath is ${hooksPath ?? 'unset'}`}` });
      if (!runs) warnings.push(`${file}: hook exists but runs no lint, test or ratchet command.`);
    }
    if (!active) warnings.push(`${dir}: committed hooks are not active (core.hooksPath is ${hooksPath ?? 'unset'}, expected ${dir}). A committed hook nobody activated protects nothing.`);
  }
  for (const file of files) {
    if (file === '.pre-commit-config.yaml') evidence.L2.push({ kind: 'git-hook', file, line: lineOf(readText(path.join(root, file)), /repos:/), detail: 'pre-commit framework config' });
    if (file === 'lefthook.yml' || file === 'lefthook.yaml') evidence.L2.push({ kind: 'git-hook', file, line: 1, detail: 'lefthook config' });
  }
  const installed = existsSync(path.join(root, '.git', 'hooks'))
    ? readdirSync(path.join(root, '.git', 'hooks')).filter((name) => !name.endsWith('.sample'))
    : [];
  for (const name of installed) evidence.L2.push({ kind: 'git-hook', file: `.git/hooks/${name}`, line: 1, detail: 'installed local hook (not versioned)' });
  if (hooksPath) evidence.state.push({ kind: 'core.hooksPath', file: '.git/config', line: lineOf(gitConfig, /hooksPath/), detail: `core.hooksPath = ${hooksPath}` });
}

function detectCi(root, files, evidence, warnings) {
  const workflows = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  for (const file of workflows) {
    const text = readText(path.join(root, file));
    const jobs = [];
    const lines = text.split(/\r?\n/);
    let inJobs = false;
    for (let i = 0; i < lines.length; i += 1) {
      if (/^jobs:\s*$/.test(lines[i])) {
        inJobs = true;
        continue;
      }
      if (inJobs && /^\S/.test(lines[i]) && lines[i].trim() !== '') inJobs = false;
      const job = inJobs ? /^ {2}([\w-]+):\s*$/.exec(lines[i]) : null;
      if (job) jobs.push({ id: job[1], line: i + 1 });
    }
    const hasPush = /^["']?on["']?:.*\bpush\b/m.test(text) || /^ {2}push:/m.test(text);
    const hasPr = /pull_request/.test(text);
    const kinds = [];
    if (/lint|ratchet|trust-kit|eslint|ruff|stylelint/i.test(text)) kinds.push('lint');
    if (/\btest\b|jest|vitest|pytest|go test|cargo test|npm test/i.test(text)) kinds.push('test');
    if (/replay|migration/i.test(text)) kinds.push('replay');
    evidence.L2.push({
      kind: 'ci-workflow', file, line: 1,
      detail: `jobs: ${jobs.map((j) => j.id).join(', ') || 'none found'}; runs: ${kinds.join(', ') || 'no lint or test'}; triggers: ${hasPush ? 'push' : ''}${hasPush && hasPr ? ' + ' : ''}${hasPr ? 'pull_request' : ''}`,
    });
    if (hasPr && !hasPush) warnings.push(`${file}: runs only on pull_request. A team that pushes to the default branch is not protected: add a push trigger.`);
  }
  for (const name of ['.gitlab-ci.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'Jenkinsfile']) {
    if (files.includes(name)) evidence.L2.push({ kind: 'ci-workflow', file: name, line: 1, detail: `CI config (${name}); read it to see whether lint and test run` });
  }
  if (workflows.length === 0 && !files.some((f) => /^(\.gitlab-ci\.yml|azure-pipelines\.yml|bitbucket-pipelines\.yml|\.circleci\/config\.yml|Jenkinsfile)$/.test(f))) {
    warnings.push('No CI configuration found: nothing runs when a developer or agent skips local hooks.');
  }
}

function detectClaudeSettings(root, files, evidence, warnings) {
  const registered = [];
  for (const file of files.filter((f) => /(^|\/)\.claude\/settings(\.local)?\.json$/.test(f))) {
    const text = readText(path.join(root, file));
    const data = parseJson(text);
    if (!data) {
      warnings.push(`${file}: not valid JSON, so none of its hooks or permissions apply.`);
      continue;
    }
    for (const [event, groups] of Object.entries(data.hooks ?? {})) {
      for (const group of Array.isArray(groups) ? groups : []) {
        for (const hook of group.hooks ?? []) {
          const command = hook.command ?? [hook.args ?? []].flat().join(' ');
          registered.push(String(command));
          evidence.L2.push({ kind: 'agent-hook', file, line: lineOf(text, new RegExp(String(command).slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))), detail: `${event}${group.matcher ? ` (${group.matcher})` : ''}: ${String(command).slice(0, 120)}` });
        }
      }
    }
    const deny = data.permissions?.deny ?? [];
    if (deny.length > 0) evidence.L2.push({ kind: 'permissions-deny', file, line: lineOf(text, /"deny"/), detail: `${deny.length} deny entries: ${deny.slice(0, 5).join(', ')}` });
  }
  for (const file of files.filter((f) => /(^|\/)\.claude\/hooks\/[^/]+\.(mjs|js|cjs|sh|ps1|py)$/.test(f))) {
    const base = path.posix.basename(file);
    if (!registered.some((command) => command.includes(base))) {
      warnings.push(`${file}: hook file is not registered in any .claude/settings*.json, so it enforces nothing (orphan).`);
      evidence.L2.push({ kind: 'orphan-hook', file, line: 1, detail: 'hook file present but not registered' });
    }
  }
}

/** The gate layout of the repo (trust-kit or lint-kit), or null. A repo with both is a warning, never a guess. */
function detectGate(root, warnings) {
  try {
    return detectLayout(root);
  } catch (error) {
    if (!(error instanceof LayoutError)) throw error;
    warnings.push('gate layout: ' + error.message.replaceAll('\n', ' '));
    return null;
  }
}

function detectTrustState(root, files, evidence, layout) {
  const config = parseJson(readText(path.join(root, '.trust-pyramid', 'config.json')));
  const state = files.filter((f) => f.startsWith('.trust-pyramid/') && !f.startsWith('.trust-pyramid/audit/'));
  for (const file of state) evidence.state.push({ kind: 'trust-pyramid-state', file, line: 1, detail: path.posix.basename(file) });
  if (layout === null) {
    const kitDir = typeof config?.kitDir === 'string' ? config.kitDir : 'tools/trust-kit';
    evidence.state.push({ kind: 'vendored-kit', file: kitDir, line: 1, detail: 'no vendored kit (VERSION.json missing)' });
    return;
  }
  const meta = layout.versionMeta;
  if (!meta) {
    evidence.state.push({ kind: 'vendored-kit', file: layout.kitDir, line: 1, detail: 'no vendored ' + layout.id + ' (VERSION.json missing)' });
    return;
  }
  const source = meta.sourceId ?? meta.commit ?? 'no source id';
  evidence.state.push({ kind: 'vendored-kit', file: layout.versionFile, line: 1, detail: layout.id + ' ' + (layout.version ?? 'unknown') + ' (' + source + ')' });
}

/** Detects enforcement mechanisms under `root`. */
export function detectEnforcement(root) {
  const files = walk(root);
  const evidence = { L1: [], L2: [], L3: [], state: [] };
  const warnings = [];
  const layout = detectGate(root, warnings);
  // The vendored kit is the gate itself: its own configs and tests are not enforcement of the repo's rules.
  const vendoredPrefix = layout ? layout.kitDir + '/' : null;

  for (const file of files) {
    if (vendoredPrefix && file.startsWith(vendoredPrefix)) continue;
    const base = path.posix.basename(file);
    const arch = ARCH_CONFIGS.find(([re]) => re.test(base));
    if (arch) {
      const text = readText(path.join(root, file));
      if (arch[1] === 'nx' && !/depConstraints|enforce-module-boundaries/.test(text)) continue;
      const extra = arch[1] === 'dependency-cruiser' ? `${depcruiseRuleCount(text)} named rules` : arch[1] === 'nx' ? 'module boundary constraints' : 'config present';
      evidence.L1.push({ kind: 'boundary-rules', tool: arch[1], file, line: lineOf(text, /forbidden|contracts|depConstraints|layers|components/), detail: extra });
    }
    if (base === 'pyproject.toml' || base === 'setup.cfg') {
      const text = readText(path.join(root, file));
      if (/importlinter/.test(text)) evidence.L1.push({ kind: 'boundary-rules', tool: 'import-linter', file, line: lineOf(text, /importlinter/), detail: 'import-linter contracts' });
      if (/\[tool\.ruff/.test(text)) evidence.L2.push({ kind: 'lint-config', tool: 'ruff', file, line: lineOf(text, /\[tool\.ruff/), detail: 'ruff section in pyproject.toml' });
      if (/\[tool\.mypy\]|strict\s*=\s*true/.test(text)) evidence.L1.push({ kind: 'type-strictness', tool: 'mypy', file, line: lineOf(text, /\[tool\.mypy\]|strict\s*=\s*true/), detail: 'mypy config' });
    }
    if (/^tsconfig([\w.-]*)\.json$/.test(base)) {
      const text = readText(path.join(root, file));
      if (/"strict"\s*:\s*true/.test(text)) evidence.L1.push({ kind: 'type-strictness', tool: 'tsc', file, line: lineOf(text, /"strict"/), detail: 'TypeScript strict mode' });
    }
    if (/\.(java|kt)$/.test(file) && TEST_FILE.test(file) && /com\.tngtech\.archunit/.test(readText(path.join(root, file)))) {
      evidence.L1.push({ kind: 'boundary-rules', tool: 'archunit', file, line: lineOf(readText(path.join(root, file)), /archunit/), detail: 'ArchUnit tests' });
    }
    const lint = LINT_CONFIGS.find(([re]) => re.test(base));
    if (lint) {
      const text = readText(path.join(root, file));
      const rules = countRules(text, lint[1]);
      evidence.L2.push({ kind: 'lint-config', tool: lint[1], file, line: 1, detail: rules === undefined ? 'enabled rule count unknown (read the config)' : `${rules} enabled rules` });
    }
    if (BASELINE_NAMES.test(base)) {
      const text = readText(path.join(root, file));
      const data = parseJson(text);
      let detail = 'baseline file';
      if (data && Array.isArray(data.enabledRules) && data.violations && typeof data.violations === 'object') {
        const frozen = Object.values(data.violations).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + (Number.isInteger(b) ? b : 0), 0), 0);
        detail = `ratchet baseline: ${data.enabledRules.length} enabled rules, ${frozen} frozen violations in ${Object.keys(data.violations).length} files`;
      }
      evidence.L2.push({ kind: 'baseline', file, line: 1, detail });
    }
    if (TEST_NAME.test(base) && TEST_FILE.test(file) && !file.startsWith('.trust-pyramid/')) {
      evidence.L3.push({ kind: 'verification-test', file, line: 1, detail: `${(TEST_NAME.exec(base)?.[1] ?? '').toLowerCase()} test` });
    }
  }
  detectGitHooks(root, files, evidence, warnings);
  detectCi(root, files, evidence, warnings);
  detectClaudeSettings(root, files, evidence, warnings);
  detectTrustState(root, files, evidence, layout);

  for (const level of Object.keys(evidence)) {
    evidence[level].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  }
  const summary = Object.fromEntries(Object.entries(evidence).map(([level, items]) => [level, items.length]));
  const gate = layout && { layout: layout.id, kitDir: layout.kitDir, version: layout.version, configs: layout.configs, baselines: layout.baselines, check: layout.commands.check, update: layout.commands.update, rulesDoc: layout.commands.rulesDoc?.check ?? null };
  return { root: root.replaceAll('\\', '/'), gate, levels: evidence, warnings: [...new Set(warnings)].sort(), summary };
}

function parseArgs(argv) {
  const options = { root: '.', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--root') options.root = argv[++i];
    else if (arg.startsWith('--root=')) options.root = arg.slice(7);
    else throw new Error(`unknown argument "${arg}". Run with --help.`);
  }
  if (!options.root) throw new Error('--root needs a directory');
  return options;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`detect-enforcement: ${error.message}\n`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const root = path.resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`detect-enforcement: root "${options.root}" is not a directory.\n`);
    return 2;
  }
  const result = detectEnforcement(root);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (result.gate) process.stdout.write('\nGate: ' + result.gate.layout + ' ' + (result.gate.version ?? 'unknown version') + ' in ' + result.gate.kitDir + '/ | check: ' + result.gate.check + ' | update: ' + result.gate.update + (result.gate.rulesDoc ? ' | rules doc: ' + result.gate.rulesDoc : '') + '\n');
  const titles = { L1: 'L1 architecture', L2: 'L2 deterministic checks', L3: 'L3 verification', state: 'state' };
  for (const [level, items] of Object.entries(result.levels)) {
    process.stdout.write(`\n${titles[level]} (${items.length})\n`);
    for (const item of items) process.stdout.write(`  ${item.file}:${item.line}  ${item.kind}${item.tool ? ` [${item.tool}]` : ''}  ${item.detail}\n`);
  }
  if (result.warnings.length > 0) {
    process.stdout.write('\nWarnings\n');
    for (const warning of result.warnings) process.stdout.write(`  ${warning}\n`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main();
}
