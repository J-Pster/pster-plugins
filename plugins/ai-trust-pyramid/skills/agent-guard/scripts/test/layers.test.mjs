// layers.test.mjs: the user-level rules layer (~/.claude/trust-pyramid/agent-guard.rules.json,
// override TRUST_GUARD_USER_RULES) merged with the project file. See references/rule-schema.md, "Layers".

import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { findUserRulesFile, loadRules, runGuard } from '../guard.mjs';
import { bash, put, tmp, write } from './helpers.mjs';

const PROJECT_REL = '.trust-pyramid/agent-guard.rules.json';
const NOPUSH = { id: 'no-push', match: { kind: 'shell-verb', verb: 'git push' }, message: 'Never push from here; ask the user to push.' };
const NOCDK = { id: 'no-cdk', match: { kind: 'shell-verb', verb: 'cdk deploy' }, message: 'No CDK deploys; use the IaC wrapper instead.' };

/** A user dir and a project dir; returns the file paths. */
function layers({ user, project }) {
  const udir = tmp('guard-user-');
  const pdir = tmp('guard-project-');
  const out = { udir, pdir, user: join(udir, 'agent-guard.rules.json'), project: join(pdir, PROJECT_REL) };
  if (user !== undefined) put(udir, { 'agent-guard.rules.json': user });
  if (project !== undefined) put(pdir, { [PROJECT_REL]: project });
  return out;
}

const run = (l, input, env = {}) =>
  runGuard(input, { env: { ...env }, cwd: l.pdir, rulesPath: l.project, userRulesPath: l.user });

test('neither layer exists: the guard is inert', async () => {
  const l = layers({});
  assert.equal(loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} }).status, 'none');
  assert.equal((await run(l, bash('git push'))).decision, 'allow');
});

test('user layer alone activates the guard', async () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] } });
  assert.equal((await run(l, bash('git push origin main'))).rule, 'no-push');
  assert.equal((await run(l, bash('git status'))).decision, 'allow');
});

test('project layer alone still works', async () => {
  const l = layers({ project: { version: 1, rules: [NOPUSH] } });
  assert.equal((await run(l, bash('git push'))).rule, 'no-push');
});

test('both layers: user rules and project rules are evaluated, user first', async () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] }, project: { version: 1, rules: [NOCDK] } });
  assert.equal((await run(l, bash('git push'))).rule, 'no-push');
  assert.equal((await run(l, bash('cdk deploy'))).rule, 'no-cdk');
  assert.equal((await run(l, bash('git status'))).decision, 'allow');
});

test('user rules apply even when the project file is in another repo', async () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] }, project: { version: 1, rules: [NOCDK] } });
  const res = await runGuard(bash('git push'), { env: {}, cwd: tmp('guard-elsewhere-'), userRulesPath: l.user });
  assert.equal(res.rule, 'no-push');
});

test('a project may not redefine a user rule id (config error, fails loud)', async () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] }, project: { version: 1, rules: [{ ...NOPUSH, message: 'Weaker copy of the same rule id.', match: { kind: 'shell-verb', verb: 'git nothing' } }] } });
  const loaded = loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} });
  assert.equal(loaded.status, 'invalid');
  assert.match(loaded.errors.join('\n'), /redefines a user rule with the same id/);
  const res = await run(l, bash('git status'));
  assert.equal(res.decision, 'deny');
  assert.equal(res.rule, 'rules-file-invalid');
  assert.match(res.reason, /redefines a user rule/);
});

test('a project may not change bypassEnv or weaken failMode', () => {
  const l = layers({ user: { version: 1, bypassEnv: 'AGENT_GUARD_BYPASS', rules: [NOPUSH] }, project: { version: 1, bypassEnv: 'OTHER_BYPASS', rules: [NOCDK] } });
  const a = loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} });
  assert.equal(a.status, 'invalid');
  assert.match(a.errors.join('\n'), /may not change bypassEnv/);
  const m = layers({ user: { version: 1, rules: [NOPUSH] }, project: { version: 1, failMode: 'open', rules: [NOCDK] } });
  const b = loadRules({ explicit: m.project, explicitUser: m.user, cwd: m.pdir, env: {} });
  assert.equal(b.status, 'invalid');
  assert.match(b.errors.join('\n'), /may not weaken failMode/);
});

test('the user bypassEnv is the one the context reads', async () => {
  const l = layers({ user: { version: 1, bypassEnv: 'MY_GUARD_BYPASS', rules: [{ ...NOPUSH, bypass: 'push' }] } });
  assert.equal((await run(l, bash('git push'))).rule, 'no-push');
  assert.equal((await run(l, bash('git push'), { MY_GUARD_BYPASS: 'push' })).decision, 'allow');
  assert.equal((await run(l, bash('git push'), { TRUST_GUARD_BYPASS: 'push' })).rule, 'no-push');
});

test('the same pack in both layers merges only with identical parameters', async () => {
  const same = layers({ user: { version: 1, packs: [{ name: 'git' }] }, project: { version: 1, packs: ['git'] } });
  const ok = loadRules({ explicit: same.project, explicitUser: same.user, cwd: same.pdir, env: {} });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.config.rules.filter((r) => r.id === 'git-push').length, 1, 'rules are not duplicated');
  assert.equal((await run(same, bash('git push'))).rule, 'git-push');

  const diff = layers({ user: { version: 1, packs: [{ name: 'git', params: { pushHint: 'tool A' } }] }, project: { version: 1, packs: [{ name: 'git', params: { pushHint: 'tool B' } }] } });
  const bad = loadRules({ explicit: diff.project, explicitUser: diff.user, cwd: diff.pdir, env: {} });
  assert.equal(bad.status, 'invalid');
  assert.match(bad.errors.join('\n'), /pack "git" is in both the user and project rules with different parameters/);
});

test('parameter order does not matter when comparing pack parameters', () => {
  const l = layers({
    user: { version: 1, packs: [{ name: 'git', params: { pushHint: 'x', workspaceTool: 'ws' } }] },
    project: { version: 1, packs: [{ name: 'git', params: { workspaceTool: 'ws', pushHint: 'x' } }] },
  });
  assert.equal(loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} }).status, 'ok');
});

test('core protect-gate also protects the user rules file and its directory', async () => {
  const l = layers({ user: { version: 1, packs: ['core'] } });
  const file = l.user.replaceAll('\\', '/');
  const denyWrite = await run(l, write(file, '{}'));
  assert.equal(denyWrite.rule, 'protect-gate');
  assert.equal((await run(l, bash(`echo {} > ${file}`))).rule, 'protect-gate');
  const inDir = join(l.udir, 'sibling.mjs').replaceAll('\\', '/');
  assert.equal((await run(l, write(inDir, 'x'))).rule, 'protect-gate');
  assert.equal((await run(l, write(join(l.pdir, 'src', 'a.ts').replaceAll('\\', '/'), 'x'))).decision, 'allow');
});

test('custom module paths in the user file resolve against the user file directory', async () => {
  const l = layers({
    user: { version: 1, rules: [{ id: 'custom-user', match: { kind: 'custom', module: 'mods/rule.mjs' }, message: 'Blocked by the user-level custom module.' }] },
  });
  put(l.udir, { 'mods/rule.mjs': "export default (input) => (JSON.stringify(input).includes('forbidden') ? 'hit' : null);\n" });
  assert.equal((await run(l, bash('echo forbidden'))).rule, 'custom-user');
  assert.equal((await run(l, bash('echo fine'))).decision, 'allow');
});

test('a missing user custom module is a config error naming the user file', () => {
  const l = layers({ user: { version: 1, rules: [{ id: 'custom-user', match: { kind: 'custom', module: 'mods/missing.mjs' }, message: 'Blocked by a custom module.' }] } });
  const loaded = loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} });
  assert.equal(loaded.status, 'invalid');
  assert.match(loaded.errors.join('\n'), /user rules .*does not exist/);
});

test('an invalid user file denies shell, file and agent tools but not read tools', async () => {
  const l = layers({ user: '{ not json' });
  const res = await run(l, bash('ls'));
  assert.equal(res.decision, 'deny');
  assert.equal(res.rule, 'rules-file-invalid');
  assert.match(res.reason, /user rules/);
  assert.equal((await run(l, { tool_name: 'Read', tool_input: { file_path: 'x' } })).decision, 'allow');
});

test('both layers are validated with the same schema', () => {
  const l = layers({ user: { version: 1, rules: [{ id: 'Bad Id', match: { kind: 'shell-verb', verb: 'x' }, message: 'long enough message here' }] }, project: { version: 2 } });
  const loaded = loadRules({ explicit: l.project, explicitUser: l.user, cwd: l.pdir, env: {} });
  assert.equal(loaded.status, 'invalid');
  const text = loaded.errors.join('\n');
  assert.match(text, /user rules/);
  assert.match(text, /project rules/);
});

test('TRUST_GUARD_USER_RULES overrides the default location; a missing override means no user layer', () => {
  const l = layers({ user: { version: 1, rules: [NOPUSH] } });
  assert.equal(findUserRulesFile({ env: { TRUST_GUARD_USER_RULES: l.user } }), l.user);
  assert.equal(findUserRulesFile({ env: { TRUST_GUARD_USER_RULES: join(l.udir, 'absent.json') } }), null);
});
