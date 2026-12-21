import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPluginRefs, parseArgs } from '../scripts/refcheck.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(THIS_DIR, '..');
const REPO_ROOT = resolve(PLUGIN_ROOT, '..', '..');
const SKILL_DIR = join(PLUGIN_ROOT, 'skills', 'frontend-performance');
const REFCHECK_BIN = join(PLUGIN_ROOT, 'scripts', 'refcheck.mjs');
const SKILL_LINT_BIN = join(REPO_ROOT, 'plugins', 'gardening', 'skills', 'skill-creator', 'scripts', 'skill-lint.mjs');

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'refcheck-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

describe('refcheck.mjs live plugin validation & skill-lint strict gate', () => {
  it('passes checkPluginRefs(PLUGIN_ROOT) with 0 errors and 0 warnings', () => {
    const result = checkPluginRefs(PLUGIN_ROOT);
    assert.equal(result.schemaVersion, 1);
    assert.equal(
      result.errors,
      0,
      `Expected 0 refcheck errors, got:\n${JSON.stringify(result.findings, null, 2)}`
    );
    assert.equal(
      result.warnings,
      0,
      `Expected 0 refcheck warnings, got:\n${JSON.stringify(result.findings, null, 2)}`
    );
    assert.ok(result.checkedMarkdown >= 7);
    assert.ok(result.checkedScripts >= 4);
  });

  it('passes skill-lint.mjs --strict with 0 errors and 0 warnings', () => {
    const res = spawnSync(
      process.execPath,
      [SKILL_LINT_BIN, '--skill', SKILL_DIR, '--strict', '--json'],
      { encoding: 'utf8' }
    );
    assert.equal(res.status, 0, `skill-lint failed:\n${res.stdout}\n${res.stderr}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.summary.errors, 0);
    assert.equal(parsed.summary.warnings, 0);
  });

  it('works cleanly when invoked via symlinked CLI', () => {
    withTempDir((dir) => {
      const linkBin = join(dir, 'refcheck-link.mjs');
      symlinkSync(REFCHECK_BIN, linkBin);

      const res = spawnSync(process.execPath, [linkBin, '--root', PLUGIN_ROOT, '--strict', '--json'], {
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.schemaVersion, 1);
      assert.equal(parsed.errors, 0);
      assert.equal(parsed.warnings, 0);
      assert.equal(parsed.exitCode, 0);

      const badRes = spawnSync(process.execPath, [linkBin, '--bogus'], { encoding: 'utf8' });
      assert.equal(badRes.status, 2);
    });

    assert.ok(parseArgs(['--unknown']).error);
  });
});

describe('refcheck.mjs synthetic negative controls (all 7 check categories)', () => {
  it('detects dead-link, dead-anchor, missing-skill-path, missing-file-ref, unknown-flag, orphan-file, portability-violation, and missing-tests', () => {
    withTempDir((dir) => {
      writeFiles(dir, {
        'skills/demo/SKILL.md': [
          '---',
          'name: demo',
          'description: Demo skill.',
          '---',
          '',
          '# Demo',
          'See [broken](missing.md) and [bad anchor](references/a.md#nonexistent).',
          'Run `node ${CLAUDE_SKILL_DIR}/scripts/missing.mjs` and `references/nope.md`.',
          'Run `node ${CLAUDE_SKILL_DIR}/scripts/tool.mjs --real-flag --fake-flag`.',
          'Uses mcp__chrome_devtools__click and CLAUDE_PLUGIN_ROOT and /home/alice/repo and em\u2014dash.',
        ].join('\n'),
        'skills/demo/references/a.md': [
          '# Heading A',
          'Links to another ref: [b](b.md).',
        ].join('\n'),
        'skills/demo/references/b.md': '# Orphan Reference\n',
        'skills/demo/references/nested/deep.md': '# Nested Dir Violation\n',
        'skills/demo/scripts/tool.mjs': `export function parseArgs(argv){ for (const arg of argv) { if (arg === '--real-flag') {} } }\n`,
      });

      const res = checkPluginRefs(dir);
      const rules = new Set(res.findings.map((f) => f.rule));

      assert.ok(rules.has('dead-link'), 'expected dead-link');
      assert.ok(rules.has('dead-anchor'), 'expected dead-anchor');
      assert.ok(rules.has('missing-skill-path'), 'expected missing-skill-path');
      assert.ok(rules.has('missing-file-ref'), 'expected missing-file-ref');
      assert.ok(rules.has('unknown-flag'), 'expected unknown-flag');
      assert.ok(rules.has('orphan-file'), 'expected orphan-file');
      assert.ok(rules.has('portability-violation'), 'expected portability-violation');
      assert.ok(rules.has('missing-tests'), 'expected missing-tests');

      // Verify specific portability violations fired (Paths note, em-dash, ref-to-ref, nested dir, mcp__, CLAUDE_PLUGIN_ROOT, personal path)
      const portMsgs = res.findings
        .filter((f) => f.rule === 'portability-violation')
        .map((f) => f.message)
        .join('\n');
      assert.match(portMsgs, /\*\*Paths:\*\*/);
      assert.match(portMsgs, /em dash/i);
      assert.match(portMsgs, /mcp__/);
      assert.match(portMsgs, /CLAUDE_PLUGIN_ROOT/);
      assert.match(portMsgs, /personal path/i);
      assert.match(portMsgs, /Nested subdirectory/i);
      assert.match(portMsgs, /another reference/i);
    });
  });
});
