import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { candidatesOf, inventory, isProseSource } from './inventory-prose.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'inventory-prose.mjs');

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'inv-prose-'));
  const put = (rel, content) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  };
  put('CLAUDE.md', '# Rules\n\nNever push to main.\nThe project is a web app.\n```\nnever inside code\n```\n- Always run tests. Must not skip them.\n- Nunca use var.\n');
  put('api/AGENTS.md', 'Do not edit generated files.\n');
  put('.claude/rules/db.md', '---\npaths:\n  - "src/db/**"\n---\nOnly the owner approves schema changes.\n');
  put('docs/adr/0001.md', 'We decided to use Postgres.\nThe cache is required for reads.\n');
  put('node_modules/pkg/CLAUDE.md', 'Never ship this.\n');
  put('tools/trust-kit/CLAUDE.md', 'Never edit the vendored kit.\n');
  put('src/index.ts', '// never import from here\n');
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('isProseSource recognizes the documented prose locations', () => {
  for (const rel of ['CLAUDE.md', 'a/b/AGENTS.md', '.cursor/rules/x.mdc', '.claude/rules/x.md', 'docs/guide/x.md', 'CONTRIBUTING.md', '.github/pull_request_template.md', 'docs/adr/1.md']) {
    assert.equal(isProseSource(rel), true, rel);
  }
  for (const rel of ['README.md', 'src/index.ts', 'package.json']) assert.equal(isProseSource(rel), false, rel);
});

test('markers: EN and PT, longest first, whole words, code fences skipped', () => {
  const found = candidatesOf('CLAUDE.md', 'Never push.\nYou must not skip tests.\nA mustard line.\nNunca use var.\nSempre teste.\n```\nnever here\n```\nHistory only describes the past? No.\n');
  const byLine = Object.fromEntries(found.map((c) => [c.line, c.markers]));
  assert.deepEqual(byLine[1], ['never']);
  assert.deepEqual(byLine[2], ['must not']);
  assert.equal(byLine[3], undefined, 'mustard must not match must');
  assert.deepEqual(byLine[4], ['nunca']);
  assert.deepEqual(byLine[5], ['sempre']);
  assert.equal(byLine[7], undefined, 'fenced lines are skipped');
  assert.deepEqual(byLine[9], ['only']);
});

test('inventory scans sources, skips excluded dirs and the vendored kit, ids are stable and sorted', () => {
  const { root, cleanup } = fixture();
  try {
    const result = inventory(root);
    const files = [...new Set(result.candidates.map((c) => c.file))];
    assert.deepEqual(files, ['.claude/rules/db.md', 'CLAUDE.md', 'api/AGENTS.md', 'docs/adr/0001.md']);
    assert.equal(result.candidates[0].id, 'R001');
    const rule = result.candidates.find((c) => c.file === '.claude/rules/db.md');
    assert.deepEqual(rule.scope, ['src/db/**']);
    assert.equal(rule.area, '.claude');
    assert.equal(result.candidates.find((c) => c.file === 'api/AGENTS.md').area, 'api');
    assert.deepEqual(inventory(root), result, 'deterministic output');
  } finally {
    cleanup();
  }
});

test('--max-files truncates loudly', () => {
  const { root, cleanup } = fixture();
  try {
    const result = inventory(root, { maxFiles: 2 });
    assert.equal(result.truncated, true);
    assert.equal(result.sourceCount, 2);
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', root, '--max-files', '2'], { encoding: 'utf8' });
    assert.equal(cli.status, 0);
    assert.match(cli.stderr, /stopped at --max-files 2/);
  } finally {
    cleanup();
  }
});

test('CLI: --json output parses, --help exits 0', () => {
  const { root, cleanup } = fixture();
  try {
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' });
    assert.equal(cli.status, 0);
    const data = JSON.parse(cli.stdout);
    assert.equal(data.truncated, false);
    assert.ok(data.candidates.length >= 5);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
  } finally {
    cleanup();
  }
});

test('failure path: missing root and unknown flag exit 2, never 0', () => {
  const missing = spawnSync(process.execPath, [SCRIPT, '--root', path.join(tmpdir(), 'does-not-exist-inv-prose')], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /not a directory/);
  const bad = spawnSync(process.execPath, [SCRIPT, '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown argument/);
  const zero = spawnSync(process.execPath, [SCRIPT, '--max-files', '0'], { encoding: 'utf8' });
  assert.equal(zero.status, 2);
});
