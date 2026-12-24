import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { detectEnforcement } from './detect-enforcement.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'detect-enforcement.mjs');

function repo(files, { hooksPath } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'detect-enf-'));
  mkdirSync(path.join(root, '.git', 'hooks'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'config'), hooksPath ? `[core]\n\thooksPath = ${hooksPath}\n` : '[core]\n');
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const find = (result, level, kind, file) => result.levels[level].find((item) => item.kind === kind && (!file || item.file === file));

test('finds boundary rules, lint configs, baselines, tests and kit state with file evidence', () => {
  const { root, cleanup } = repo({
    '.dependency-cruiser.cjs': "module.exports = {\n  forbidden: [\n    { name: 'no-ui-db', from: {}, to: {} },\n    { name: 'no-cycles', from: {}, to: {} },\n  ],\n};\n",
    'tsconfig.json': '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n',
    '.oxlintrc.json': { rules: { 'no-console': 'error', 'no-debugger': 'off', eqeqeq: ['warn'] } },
    'trust-baseline.json': { version: 1, enabledRules: ['a/b', 'c/d'], violations: { 'src/x.ts': { 'a/b': 3 }, 'src/y.ts': { 'a/b': 2, 'c/d': 1 } } },
    'tests/gateway-contract.test.mjs': 'export {};\n',
    'src/money.property.test.ts': 'export {};\n',
    '.trust-pyramid/config.json': { kitDir: 'tools/trust-kit' },
    'tools/trust-kit/VERSION.json': { version: '0.1.0', sourceId: 'ai-trust-pyramid@0.1.0', sha256: 'x' },
  });
  try {
    const result = detectEnforcement(root);
    const dep = find(result, 'L1', 'boundary-rules', '.dependency-cruiser.cjs');
    assert.equal(dep.detail, '2 named rules');
    assert.equal(dep.line, 2);
    assert.ok(find(result, 'L1', 'type-strictness', 'tsconfig.json'));
    assert.equal(find(result, 'L2', 'lint-config', '.oxlintrc.json').detail, '2 enabled rules');
    assert.match(find(result, 'L2', 'baseline', 'trust-baseline.json').detail, /2 enabled rules, 6 frozen violations in 2 files/);
    assert.equal(result.levels.L3.length, 2);
    assert.match(find(result, 'state', 'vendored-kit').detail, /kit 0\.1\.0/);
  } finally {
    cleanup();
  }
});

test('flags a hook that runs no check, unactivated committed hooks, and CI that skips push', () => {
  const { root, cleanup } = repo({
    '.husky/pre-commit': '#!/bin/sh\necho hello\n',
    '.githooks/pre-push': '#!/bin/sh\nnode tools/trust-kit/ratchet.mjs --mode=pre-push\n',
    '.github/workflows/ci.yml': 'name: ci\non:\n  pull_request:\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run lint\n',
  });
  try {
    const result = detectEnforcement(root);
    assert.ok(result.warnings.some((w) => /\.husky\/pre-commit: hook exists but runs no lint/.test(w)));
    assert.ok(result.warnings.some((w) => /\.githooks: committed hooks are not active/.test(w)));
    assert.ok(result.warnings.some((w) => /runs only on pull_request/.test(w)));
    assert.match(find(result, 'L2', 'ci-workflow').detail, /jobs: lint; runs: lint/);
    assert.match(find(result, 'L2', 'git-hook', '.githooks/pre-push').detail, /runs a check/);
  } finally {
    cleanup();
  }
});

test('activated .githooks and push-triggered CI produce no such warnings', () => {
  const { root, cleanup } = repo(
    {
      '.githooks/pre-push': '#!/bin/sh\nnode tools/trust-kit/ratchet.mjs\n',
      '.github/workflows/ci.yml': 'name: ci\non:\n  push:\n    branches: [main]\n  pull_request:\njobs:\n  test:\n    steps:\n      - run: npm test\n',
    },
    { hooksPath: '.githooks' },
  );
  try {
    const result = detectEnforcement(root);
    assert.deepEqual(result.warnings, []);
    assert.match(find(result, 'L2', 'ci-workflow').detail, /push \+ pull_request/);
  } finally {
    cleanup();
  }
});

test('registered versus orphan agent hooks and permissions.deny', () => {
  const { root, cleanup } = repo({
    '.claude/settings.json': {
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/guard.mjs' }] }] },
      permissions: { deny: ['Edit(.claude/hooks/**)'] },
    },
    '.claude/hooks/guard.mjs': 'export {};\n',
    '.claude/hooks/forgotten.mjs': 'export {};\n',
  });
  try {
    const result = detectEnforcement(root);
    assert.ok(find(result, 'L2', 'agent-hook', '.claude/settings.json'));
    assert.ok(find(result, 'L2', 'permissions-deny'));
    assert.ok(result.warnings.some((w) => w.startsWith('.claude/hooks/forgotten.mjs') && /orphan/.test(w)));
    assert.ok(!result.warnings.some((w) => w.includes('guard.mjs')));
  } finally {
    cleanup();
  }
});

test('an empty repo yields warnings, never an empty clean result', () => {
  const { root, cleanup } = repo({ 'src/a.txt': 'x\n' });
  try {
    const result = detectEnforcement(root);
    assert.ok(result.warnings.some((w) => /No CI configuration found/.test(w)));
    assert.match(find(result, 'state', 'vendored-kit').detail, /no vendored kit/);
  } finally {
    cleanup();
  }
});

test('CLI: --json parses; missing root and bad flag exit 2', () => {
  const { root, cleanup } = repo({ 'a.txt': 'x\n' });
  try {
    const ok = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' });
    assert.equal(ok.status, 0);
    assert.ok(JSON.parse(ok.stdout).levels);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--root', path.join(root, 'nope')], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
  } finally {
    cleanup();
  }
});
