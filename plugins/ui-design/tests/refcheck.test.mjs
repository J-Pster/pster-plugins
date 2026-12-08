import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPluginRefs } from '../scripts/refcheck.mjs';

const PLUGIN_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

test('plugins/ui-design has 0 refcheck errors and 0 warnings', () => {
  const res = checkPluginRefs(PLUGIN_ROOT);
  assert.equal(res.errors, 0, JSON.stringify(res.findings, null, 2));
  assert.equal(res.warnings, 0, JSON.stringify(res.findings, null, 2));
});

test('refcheck flags dead relative links, missing script paths and unknown flags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ui-refcheck-'));
  try {
    mkdirSync(join(dir, 'skills', 'demo', 'scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'demo', 'scripts', 'tool.mjs'),
      'if (arg === "--json") {}\n',
      'utf8'
    );
    writeFileSync(
      join(dir, 'skills', 'demo', 'SKILL.md'),
      [
        '# Demo',
        'See [missing](references/missing.md).',
        'Run `node "${CLAUDE_SKILL_DIR}/scripts/nope.mjs"`',
        'Run `node "${CLAUDE_SKILL_DIR}/scripts/tool.mjs" --bogus-flag`',
      ].join('\n'),
      'utf8'
    );

    const res = checkPluginRefs(dir);
    const rules = new Set(res.findings.map((f) => f.rule));
    assert.ok(rules.has('dead-link'));
    assert.ok(rules.has('missing-skill-path'));
    assert.ok(rules.has('unknown-flag'));
    assert.equal(res.errors, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
