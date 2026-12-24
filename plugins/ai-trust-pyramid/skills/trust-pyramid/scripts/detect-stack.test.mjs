import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectStack, parseArgs, run, recommendAdapters } from './detect-stack.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'detect-stack.mjs');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'detect-stack-'));
}
function write(root, rel, content = '') {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}
function fakeRepo(root, rel) {
  fs.mkdirSync(path.join(root, rel, '.git'), { recursive: true });
}

test('single repo: typescript + eslint + jest + typeorm + github actions', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'package.json', JSON.stringify({ devDependencies: { typescript: '5', eslint: '9', jest: '29', typeorm: '0.3', husky: '9' } }));
  write(root, 'package-lock.json', '{}');
  write(root, 'tsconfig.json', '{}');
  write(root, '.github/workflows/ci.yml', 'name: ci');
  const res = detectStack(root);
  assert.equal(res.multiRepo, false);
  assert.equal(res.repos.length, 1);
  const r = res.repos[0];
  assert.equal(r.path, '.');
  assert.deepEqual(r.languages, ['typescript']);
  assert.equal(r.packageManager, 'npm');
  assert.deepEqual(r.linters, ['eslint']);
  assert.deepEqual(r.tests, ['jest']);
  assert.deepEqual(r.migrations, ['typeorm']);
  assert.deepEqual(r.ci, ['github-actions']);
  assert.deepEqual(r.recommendedAdapters, ['eslint', 'pattern']);
  assert.equal(r.hooks.mechanism, 'husky');
  assert.equal(r.hooks.wired, false);
  assert.equal(r.recommendedHookMechanism, 'husky');
  assert.equal(r.trustPyramid.present, false);
});

test('multi repo: children with .git are found, root without .git', () => {
  const root = tmp();
  fakeRepo(root, 'api');
  fakeRepo(root, 'tools/infra');
  write(root, 'api/go.mod', 'module x');
  write(root, 'api/.golangci.yml', 'linters: {}');
  write(root, 'tools/infra/main.tf', '');
  write(root, 'tools/infra/.tflint.hcl', '');
  const res = detectStack(root);
  assert.equal(res.multiRepo, true);
  assert.deepEqual(res.repos.map((r) => r.path), ['api', 'tools/infra']);
  const api = res.repos[0];
  assert.deepEqual(api.languages, ['go']);
  assert.deepEqual(api.recommendedAdapters, ['sarif', 'pattern']);
  assert.equal(api.recommendedHookMechanism, 'githooks');
  const infra = res.repos[1];
  assert.ok(infra.languages.includes('terraform'));
  assert.ok(infra.linters.includes('tflint'));
});

test('python with ruff recommends sarif and pattern, import-linter detected', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'pyproject.toml', '[tool.ruff]\nline-length = 100\n[tool.importlinter]\nroot_package = "app"\n[tool.pytest.ini_options]\n');
  write(root, 'poetry.lock', '');
  const r = detectStack(root).repos[0];
  assert.deepEqual(r.languages, ['python']);
  assert.equal(r.packageManager, 'poetry');
  assert.deepEqual(r.linters, ['ruff']);
  assert.deepEqual(r.boundaryTools, ['import-linter']);
  assert.deepEqual(r.tests, ['pytest']);
  assert.deepEqual(r.recommendedAdapters, ['sarif', 'pattern']);
});

test('oxlint and depcruise and stylelint map to first-class adapters', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'package.json', JSON.stringify({ devDependencies: { oxlint: '1', stylelint: '16' } }));
  write(root, 'pnpm-lock.yaml', '');
  write(root, '.dependency-cruiser.cjs', 'module.exports = {}');
  const r = detectStack(root).repos[0];
  assert.equal(r.packageManager, 'pnpm');
  assert.deepEqual(r.recommendedAdapters, ['oxlint', 'stylelint', 'depcruise', 'pattern']);
});

test('git hooks wiring is read from core.hooksPath', () => {
  const root = tmp();
  execFileSync('git', ['init', '-q', root]);
  write(root, '.githooks/pre-commit', '#!/bin/sh\n');
  const before = detectStack(root).repos[0];
  assert.equal(before.hooks.mechanism, 'githooks');
  assert.equal(before.hooks.wired, false);
  execFileSync('git', ['-C', root, 'config', 'core.hooksPath', '.githooks']);
  const after = detectStack(root).repos[0];
  assert.equal(after.hooks.wired, true);
  assert.equal(after.hooks.hooksPath, '.githooks');
});

test('claude hook events and existing .trust-pyramid state are reported', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, '.claude/settings.json', JSON.stringify({ hooks: { PreToolUse: [], Stop: [] } }));
  write(root, '.trust-pyramid/config.json', '{}');
  write(root, '.trust-pyramid/agent-guard.rules.json', '{}');
  const r = detectStack(root).repos[0];
  assert.deepEqual(r.claude.hookEvents, ['PreToolUse', 'Stop']);
  assert.equal(r.trustPyramid.present, true);
  assert.deepEqual(r.trustPyramid.files, ['.trust-pyramid/agent-guard.rules.json', '.trust-pyramid/config.json']);
});

test('folder that is not a git repo is probed as one pseudo repo and flagged', () => {
  const root = tmp();
  write(root, 'Gemfile', "gem 'rubocop'\n");
  const res = detectStack(root);
  assert.equal(res.repos.length, 1);
  assert.equal(res.repos[0].isGitRepo, false);
  assert.deepEqual(res.repos[0].languages, ['ruby']);
  assert.deepEqual(res.repos[0].linters, ['rubocop']);
});

test('malformed package.json is surfaced as a warning, never silently skipped', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'package.json', '{ not json');
  const r = detectStack(root).repos[0];
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /package\.json: not valid JSON/);
});

test('recommendAdapters falls back to sarif for an unknown linter stack and always ends with pattern', () => {
  const out = recommendAdapters({ languages: ['java'], linters: ['checkstyle'], boundaryTools: [] });
  assert.deepEqual(out.adapters, ['sarif', 'pattern']);
});

test('failure path: unknown flag, missing folder and missing --root value exit 2', () => {
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
  assert.throws(() => parseArgs(['--root']), /needs a folder/);
  const bad = run(['--bogus']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /unknown argument/);
  const missing = run(['--root', path.join(os.tmpdir(), 'detect-stack-does-not-exist-xyz')]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /does not exist/);
  assert.equal(missing.stdout, '');
});

test('CLI: --help exits 0, --json emits parseable JSON, bad root exits 2', () => {
  const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: detect-stack/);

  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'go.mod', 'module x');
  const ok = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.repos[0].languages[0], 'go');

  const bad = spawnSync(process.execPath, [SCRIPT, '--root', path.join(root, 'missing')], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
});

test('node --test script is detected as node:test; plain scripts are not', () => {
  const root = tmp();
  fakeRepo(root, '.');
  write(root, 'package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.deepEqual(detectStack(root).repos[0].tests, ['node:test']);
  const other = tmp();
  fakeRepo(other, '.');
  write(other, 'package.json', JSON.stringify({ scripts: { test: 'echo no tests', build: 'node build.js' } }));
  assert.deepEqual(detectStack(other).repos[0].tests, []);
});
