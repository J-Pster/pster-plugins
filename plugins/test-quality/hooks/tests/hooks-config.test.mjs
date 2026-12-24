import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePath, globToRegExp, isInside } from '../lib/paths.mjs';

const HOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(HOOKS_DIR, 'hooks.json'), 'utf8'));

test('every registered script exists and uses exec form with ${CLAUDE_PLUGIN_ROOT}', () => {
  for (const [event, groups] of Object.entries(cfg.hooks)) {
    for (const g of groups) {
      for (const h of g.hooks) {
        assert.equal(h.type, 'command', event);
        assert.equal(h.command, 'node', event);
        assert.match(h.args[0], /^\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/[a-z-]+\.mjs$/, event);
        assert.ok(existsSync(join(HOOKS_DIR, h.args[0].split('/').pop())), h.args[0]);
        assert.ok(h.timeout > 0 && h.timeout <= 15, `${event} timeout`);
      }
    }
  }
});

test('no catch-all PreToolUse matcher (ai-trust-pyramid already owns one)', () => {
  for (const g of cfg.hooks.PreToolUse) {
    assert.ok(g.matcher && !['*', '.*', ''].includes(g.matcher));
    assert.deepEqual(g.matcher.split('|').sort(), ['Edit', 'Glob', 'Grep', 'Read', 'Write']);
    assert.equal(g.hooks[0].onFailure, 'block');
  }
});

test('the SubagentStop matcher is anchored to the plugin-scoped agent name', () => {
  const m = cfg.hooks.SubagentStop[0].matcher;
  const re = new RegExp(m);
  assert.ok(re.test('test-quality:blind-test-writer'));
  assert.ok(!re.test('other:test-quality:blind-test-writer-x'));
  assert.ok(!re.test(''));
});

test('PostToolUse never blocks: no onFailure block on the feedback hook', () => {
  for (const g of cfg.hooks.PostToolUse) for (const h of g.hooks) assert.notEqual(h.onFailure, 'block');
});

test('paths: resolvePath normalizes separators, dots and drive case', () => {
  assert.equal(resolvePath('/repo', 'src/../test/a.spec.ts'), '/repo/test/a.spec.ts');
  assert.equal(resolvePath('C:\\repo', 'src\\a.ts'), 'c:/repo/src/a.ts');
  assert.equal(resolvePath('/x', 'D:\\other\\b.ts'), 'd:/other/b.ts');
  assert.ok(isInside('c:/Repo/src/a.ts', 'C:/repo'));
  assert.ok(!isInside('/repo2/a', '/repo'));
});

test('paths: globs match at any depth, ** spans segments, * stays in one segment', () => {
  assert.ok(globToRegExp('**/src/**').test('/w/bidchex-backend/src/a/b.ts'));
  assert.ok(!globToRegExp('**/src/**').test('/w/resource/a.ts'));
  assert.ok(globToRegExp('**/*.spec.*').test('/a/b/c.service.spec.ts'));
  assert.ok(!globToRegExp('*.spec.ts').test('/a/b.spec.ts/c.ts'));
  assert.ok(globToRegExp('**/*.{dto,interface}.ts').test('/a/x.interface.ts'));
  assert.ok(globToRegExp('/abs/only/**').test('/abs/only/x'));
  assert.ok(!globToRegExp('/abs/only/**').test('/other/abs/only/x'));
});
