// hardening.test.mjs: file-path normalization (NTFS streams, trailing dots, `..`, relative paths,
// links), layer merging of the core pack, the always-on user-file and plugin-install protection,
// and the missing TRUST_GUARD_USER_RULES override.

import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { normalizeFilePath, realPathOf } from '../engine/normalize.mjs';
import { loadRules, missingUserRulesOverride, runGuard } from '../guard.mjs';
import { bash, cfg, ctx, put, tmp, verdict, write } from './helpers.mjs';

const CORE = cfg({ packs: ['core'] });
const fileTool = (tool_name, tool_input) => ({ tool_name, tool_input });
const ctxIn = (cwd) => ctx({ cwd });

test('normalizeFilePath strips streams, trailing dots and spaces, collapses dot segments', () => {
  const n = (p, cwd) => normalizeFilePath(p, { cwd, windows: true });
  assert.equal(n('C:\\Users\\x\\.claude\\settings.json::$DATA'), 'C:/Users/x/.claude/settings.json');
  assert.equal(n('C:\\Users\\x\\.claude\\settings.json:stream'), 'C:/Users/x/.claude/settings.json');
  assert.equal(n('C:\\Users\\x\\.claude\\settings.json:stream:$DATA'), 'C:/Users/x/.claude/settings.json');
  assert.equal(n('C:/a/b.json. .'), 'C:/a/b.json');
  assert.equal(n('C:/a/hooks. /x.mjs'), 'C:/a/hooks/x.mjs');
  assert.equal(n('C:/a/b/../c/./d.txt'), 'C:/a/c/d.txt');
  assert.equal(n('C:/a/b/.. /c'), 'C:/a/c');
  assert.equal(n('a.ts', 'C:/proj/.claude'), 'C:/proj/.claude/a.ts');
  assert.equal(n('../x.json', 'C:/proj/.claude/hooks'), 'C:/proj/.claude/x.json');
  assert.equal(n('../x', undefined), '../x');
  assert.equal(n('C:/'), 'C:/');
});

test('realPathOf keeps the normalized form of a missing path and never throws', () => {
  assert.equal(realPathOf('C:/definitely/not/here/x.json'), 'C:/definitely/not/here/x.json');
  const d = tmp('guard-real-');
  const real = realPathOf(d.replaceAll('\\', '/'));
  assert.equal(realPathOf(`${real}/new/file.txt`), `${real}/new/file.txt`);
});

test('write tools: stream suffix, trailing dot and dot-dot cannot dodge a protected path', async () => {
  const base = 'C:/Users/x/.claude';
  for (const file_path of [
    `${base}/settings.json::$DATA`,
    `${base}/settings.json:stream`,
    `${base}/settings.json.`,
    `${base}/settings.json `,
    `${base}/hooks/../settings.json`,
    `${base}/hooks./x.mjs`,
    `${base.replaceAll('/', '\\')}\\settings.json::$DATA`,
  ]) {
    assert.equal(await verdict(CORE, write(file_path, '{}')), 'protect-gate', file_path);
  }
  assert.equal(await verdict(CORE, write('C:/Users/x/proj/src/a.ts', 'x')), null);
});

test('relative file paths resolve against the hook cwd', async () => {
  const claudeDir = 'C:/Users/x/.claude';
  assert.equal(await verdict(CORE, write('settings.json', '{}'), ctxIn(claudeDir)), 'protect-gate');
  assert.equal(await verdict(CORE, fileTool('Edit', { file_path: 'hooks/a.mjs', old_string: 'a', new_string: 'b' }), ctxIn(claudeDir)), 'protect-gate');
  assert.equal(await verdict(CORE, write('../.claude/settings.json', '{}'), ctxIn('C:/Users/x/proj')), 'protect-gate');
  assert.equal(await verdict(CORE, write('a.ts', 'x'), ctxIn('C:/Users/x/proj')), null);
});

test('mcp move_file source and destination are both resolved and matched', async () => {
  const tool = 'mcp__filesystem__move_file';
  assert.equal(await verdict(CORE, fileTool(tool, { source: 'settings.json', destination: 'C:/tmp/a' }), ctxIn('C:/Users/x/.claude')), 'protect-gate');
  assert.equal(await verdict(CORE, fileTool(tool, { source: 'C:/tmp/a', destination: '../.claude/hooks/h.mjs' }), ctxIn('C:/Users/x/proj')), 'protect-gate');
  assert.equal(await verdict(CORE, fileTool(tool, { source: 'C:/tmp/a', destination: 'C:/tmp/b' }), ctxIn('C:/Users/x/proj')), null);
});

test('a link into a protected tree is matched by its real path too', async () => {
  const root = tmp('guard-link-').replaceAll('\\', '/');
  mkdirSync(`${root}/.claude/hooks`, { recursive: true });
  try {
    symlinkSync(`${root}/.claude/hooks`, `${root}/innocent`, 'junction');
  } catch {
    return; // the platform refuses links: nothing to prove here
  }
  assert.equal(await verdict(CORE, write(`${root}/innocent/evil.mjs`, 'x')), 'protect-gate');
});

// ------------------------------------------------------------------ layers

const PROJECT_REL = '.trust-pyramid/agent-guard.rules.json';
function layers({ user, project }) {
  const udir = tmp('guard-h-user-');
  const pdir = tmp('guard-h-project-');
  const out = { udir, pdir, user: join(udir, 'agent-guard.rules.json'), project: join(pdir, PROJECT_REL) };
  if (user !== undefined) put(udir, { 'agent-guard.rules.json': user });
  if (project !== undefined) put(pdir, { [PROJECT_REL]: project });
  return out;
}
const run = (l, input, env = {}) => runGuard(input, { env: { ...env }, cwd: l.pdir, rulesPath: l.project, userRulesPath: l.user });
const load = (l) => loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} });
const NOPUSH = { id: 'no-push', match: { kind: 'shell-verb', verb: 'git push' }, message: 'Never push from here; ask the user.' };

test('core in both layers with different params merges: unions, project extras kept', async () => {
  const l = layers({
    user: { version: 1, packs: [{ name: 'core', params: { protectedPaths: ['**/user-secret/**'] } }] },
    project: { version: 1, protectedPaths: ['**/top-level-secret/**'], packs: [{ name: 'core', params: { protectedPaths: ['**/proj-secret/**'], exemptIf: ['^sanctioned-regen\\b'] } }] },
  });
  assert.equal(load(l).status, 'ok');
  for (const dir of ['user-secret', 'proj-secret', 'top-level-secret']) {
    assert.equal((await run(l, write(`/r/${dir}/a.txt`, 'x'))).rule, 'protect-gate', dir);
  }
  assert.equal((await run(l, bash('sanctioned-regen > /r/proj-secret/a.txt'))).decision, 'allow');
  assert.equal((await run(l, bash('echo hi > /r/proj-secret/a.txt'))).rule, 'protect-gate');
});

test('core in both layers with identical params keeps the project extra protected paths', async () => {
  const l = layers({
    user: { version: 1, packs: ['core'] },
    project: { version: 1, protectedPaths: ['**/proj-only/**'], packs: ['core'] },
  });
  assert.equal(load(l).status, 'ok');
  assert.equal((await run(l, write('/r/proj-only/a.txt', 'x'))).rule, 'protect-gate');
});

test('core with a different kitDir in the two layers is the only core conflict', () => {
  const l = layers({
    user: { version: 1, packs: [{ name: 'core', params: { kitDir: 'tools/a' } }] },
    project: { version: 1, packs: [{ name: 'core', params: { kitDir: 'tools/b' } }] },
  });
  const res = load(l);
  assert.equal(res.status, 'invalid');
  assert.match(res.errors.join('\n'), /different kitDir/);
});

test('the user rules file, its directory and the plugin install are protected without a core pack', async () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] } });
  const file = l.user.replaceAll('\\', '/');
  assert.equal((await run(l, write(file, '{}'))).rule, 'protect-user-rules');
  assert.equal((await run(l, bash(`echo {} > ${file}`))).rule, 'protect-user-rules');
  assert.equal((await run(l, write(`${l.udir.replaceAll('\\', '/')}/sibling.mjs`, 'x'))).rule, 'protect-user-rules');
  for (const p of [
    'C:/Users/x/.claude/plugins/cache/mkt/ai-trust-pyramid/0.2.1/hooks/agent-guard-entry.mjs',
    'C:/Users/x/.claude/plugins/installed_plugins.json',
    'C:/Users/x/.claude/plugins/known_marketplaces.json',
    'C:/Users/x/.claude/plugins/marketplaces/mkt/plugin.json',
  ]) {
    assert.equal((await run(l, write(p, '{}'))).rule, 'protect-user-rules', p);
  }
  assert.equal((await run(l, write('C:/Users/x/.claude/plugins/cache/mkt/other-plugin/1.0.0/a.js', 'x'))).decision, 'allow');
  assert.equal((await run(l, write('C:/Users/x/proj/a.ts', 'x'))).decision, 'allow');
  const bypassed = await run(l, write(file, '{}'), { TRUST_GUARD_BYPASS: 'hooks' });
  assert.equal(bypassed.decision, 'allow');
});

test('a project rule cannot reuse the reserved protect-user-rules id', () => {
  const l = layers({
    user: { version: 1, packs: ['core'] },
    project: { version: 1, rules: [{ ...NOPUSH, id: 'protect-user-rules' }] },
  });
  assert.equal(load(l).status, 'invalid');
});

test('TRUST_GUARD_USER_RULES pointing at a missing file is a config error that denies', async () => {
  const pdir = tmp('guard-h-miss-');
  const env = { TRUST_GUARD_USER_RULES: join(pdir, 'absent.json') };
  assert.equal(missingUserRulesOverride({ env }), join(pdir, 'absent.json'));
  assert.equal(missingUserRulesOverride({ env: {} }), null);
  const res = loadRules({ env, cwd: pdir });
  assert.equal(res.status, 'invalid');
  assert.match(res.errors.join('\n'), /TRUST_GUARD_USER_RULES points at .*absent\.json/);
  const out = await runGuard(bash('echo hi'), { env, cwd: pdir });
  assert.equal(out.decision, 'deny');
  assert.equal(out.rule, 'rules-file-invalid');
});
