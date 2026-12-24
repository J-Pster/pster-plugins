import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, RULES_REL } from './agent-guard-entry.mjs';

// Hermetic: a real ~/.claude/trust-pyramid user rules file must never leak into these tests.
// An empty home with no override: no user layer (a missing TRUST_GUARD_USER_RULES override is a config error).
const EMPTY_HOME = mkdtempSync(join(tmpdir(), 'tp-no-user-home-'));
const NOUSER = { USERPROFILE: EMPTY_HOME, HOME: EMPTY_HOME };
delete process.env.TRUST_GUARD_USER_RULES;
Object.assign(process.env, NOUSER);

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), 'agent-guard-entry.mjs');
const INPUT = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: '' });

function tmp() {
  return mkdtempSync(join(tmpdir(), 'tp-entry-'));
}

function writeRules(dir, content) {
  const p = join(dir, ...RULES_REL.split('/'));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
}

function fakeGuard(dir, body) {
  const p = join(dir, 'fake-guard.mjs');
  writeFileSync(p, body);
  return p;
}

test('inert: no rules file means empty stdout and exit 0 through the real CLI', () => {
  const dir = tmp();
  try {
    for (const input of [INPUT, 'not json at all', '']) {
      const r = spawnSync(process.execPath, [ENTRY], { input, cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('inert: project dir taken from hook input cwd when env is absent', () => {
  const dir = tmp();
  try {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const res = run({ stdin: JSON.stringify({ cwd: dir }), env });
    assert.deepEqual(res, { stdout: '', stderr: '', code: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--help prints usage and exits 0', () => {
  const r = spawnSync(process.execPath, [ENTRY, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /agent-guard-entry/);
});

test('delegates: relays the guard deny JSON verbatim', () => {
  const dir = tmp();
  try {
    writeRules(dir, { version: 1 });
    const deny = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '[agent-guard:x] no' } });
    const guard = fakeGuard(dir, `process.stdout.write(${JSON.stringify(deny)}); process.exit(0);`);
    const res = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: guard });
    assert.equal(res.code, 0);
    assert.equal(res.stdout, deny);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('delegates: guard allow (no output) stays silent and stdin reaches the guard', () => {
  const dir = tmp();
  try {
    writeRules(dir, { version: 1 });
    const marker = join(dir, 'seen.txt');
    const guard = fakeGuard(
      dir,
      `import {readFileSync, writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, readFileSync(0, 'utf8'));`,
    );
    const res = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: guard });
    assert.deepEqual(res, { stdout: '', stderr: '', code: 0 });
    const seen = spawnSync(process.execPath, ['-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(marker)},'utf8'))`], { encoding: 'utf8' });
    assert.equal(seen.stdout, INPUT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failure path: unparsable rules file denies', () => {
  const dir = tmp();
  try {
    writeRules(dir, '{ not json');
    const res = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir } });
    assert.equal(res.code, 0);
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failure path: missing guard denies when closed, allows when failMode is open', () => {
  const dir = tmp();
  try {
    writeRules(dir, { version: 1 });
    const missing = join(dir, 'nope.mjs');
    const closed = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: missing });
    assert.equal(JSON.parse(closed.stdout).hookSpecificOutput.permissionDecision, 'deny');
    writeRules(dir, { version: 1, failMode: 'open' });
    const open = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: missing });
    assert.deepEqual(open, { stdout: '', stderr: '', code: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failure path: guard crash and garbage output deny; exit 2 is relayed', () => {
  const dir = tmp();
  try {
    writeRules(dir, { version: 1 });
    const crash = fakeGuard(dir, 'process.exit(7);');
    const r1 = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: crash });
    assert.equal(JSON.parse(r1.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const garbage = fakeGuard(dir, "process.stdout.write('hello'); process.exit(0);");
    const r2 = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: garbage });
    assert.equal(JSON.parse(r2.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const block = fakeGuard(dir, "process.stderr.write('blocked'); process.exit(2);");
    const r3 = run({ stdin: INPUT, env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir }, guardPath: block });
    assert.equal(r3.code, 2);
    assert.equal(r3.stderr, 'blocked');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('e2e: the real hooks.json matcher fires for a tool-name rule on a non-listed tool and the real guard denies it', () => {
  const hooks = JSON.parse(readFileSync(join(dirname(ENTRY), 'hooks.json'), 'utf8'));
  const matcher = hooks.hooks.PreToolUse[0].matcher;
  const re = new RegExp(matcher);
  for (const tool of ['Artifact', 'mcp__publish__page', 'Bash']) assert.ok(re.test(tool), `${tool} must match ${matcher}`);
  const dir = tmp();
  try {
    writeRules(dir, { version: 1, rules: [{ id: 'no-artifact', message: 'Never publish artifacts; answer in chat instead.', match: { kind: 'tool-name', names: ['Artifact'] } }] });
    const input = (tool) => JSON.stringify({ tool_name: tool, tool_input: {}, cwd: dir });
    const denied = run({ stdin: input('Artifact'), env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir } });
    assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.match(denied.stdout, /no-artifact/);
    const allowed = run({ stdin: input('Read'), env: { ...NOUSER, CLAUDE_PROJECT_DIR: dir } });
    assert.equal(allowed.code, 0);
    assert.equal(allowed.stdout.includes('"deny"'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discovery: a subdirectory cwd without CLAUDE_PROJECT_DIR still finds the rules file and the guard runs', () => {
  const dir = tmp();
  try {
    writeRules(dir, { version: 1, rules: [{ id: 'no-artifact', message: 'Never publish artifacts; answer in chat instead.', match: { kind: 'tool-name', names: ['Artifact'] } }] });
    const sub = join(dir, 'sub', 'deeper');
    mkdirSync(sub, { recursive: true });
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const res = run({ stdin: JSON.stringify({ tool_name: 'Artifact', tool_input: {}, cwd: sub }), env });
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.match(res.stdout, /no-artifact/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failure path: rules file tracked at git HEAD but deleted from the work tree denies; untracked absence stays inert', () => {
  const dir = tmp();
  try {
    const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    writeFileSync(join(dir, 'a.txt'), 'a');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
    assert.deepEqual(run({ stdin: INPUT, env }), { stdout: '', stderr: '', code: 0 });
    writeRules(dir, { version: 1 });
    git('add', '.');
    git('commit', '-q', '-m', 'rules');
    rmSync(join(dir, '.trust-pyramid'), { recursive: true, force: true });
    const res = run({ stdin: INPUT, env });
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.match(res.stdout, /missing from the work tree/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('user layer: a user rules file alone activates the guard end to end through the real CLI', () => {
  const udir = tmp();
  const pdir = tmp();
  try {
    const userFile = join(udir, 'agent-guard.rules.json');
    writeFileSync(userFile, JSON.stringify({ version: 1, rules: [{ id: 'no-push', match: { kind: 'shell-verb', verb: 'git push' }, message: 'Never push from here; ask the user.' }] }));
    const env = { ...process.env, TRUST_GUARD_USER_RULES: userFile, CLAUDE_PROJECT_DIR: pdir };
    const denied = spawnSync(process.execPath, [ENTRY], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: pdir }), encoding: 'utf8', env });
    assert.equal(denied.status, 0);
    assert.match(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecisionReason, /\[agent-guard:no-push\]/);
    const allowed = spawnSync(process.execPath, [ENTRY], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: pdir }), encoding: 'utf8', env });
    assert.equal(allowed.stdout, '');
  } finally {
    rmSync(udir, { recursive: true, force: true });
    rmSync(pdir, { recursive: true, force: true });
  }
});

test('user layer: an unparsable user rules file denies and names the user file', () => {
  const udir = tmp();
  const pdir = tmp();
  try {
    const userFile = join(udir, 'agent-guard.rules.json');
    writeFileSync(userFile, '{ not json');
    const res = run({ stdin: INPUT, env: { ...process.env, TRUST_GUARD_USER_RULES: userFile, CLAUDE_PROJECT_DIR: pdir } });
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.match(res.stdout, /user rules/);
  } finally {
    rmSync(udir, { recursive: true, force: true });
    rmSync(pdir, { recursive: true, force: true });
  }
});

test('user layer: failMode open in the user file lets a broken engine through', () => {
  const udir = tmp();
  const pdir = tmp();
  try {
    const userFile = join(udir, 'agent-guard.rules.json');
    writeFileSync(userFile, JSON.stringify({ version: 1, failMode: 'open' }));
    const res = run({ stdin: INPUT, env: { ...process.env, TRUST_GUARD_USER_RULES: userFile, CLAUDE_PROJECT_DIR: pdir }, guardPath: join(udir, 'nope.mjs') });
    assert.deepEqual(res, { stdout: '', stderr: '', code: 0 });
  } finally {
    rmSync(udir, { recursive: true, force: true });
    rmSync(pdir, { recursive: true, force: true });
  }
});

test('user layer: a project failMode open does not weaken a user file without failMode (broken engine still denies)', () => {
  const udir = tmp();
  const pdir = tmp();
  try {
    const userFile = join(udir, 'agent-guard.rules.json');
    writeFileSync(userFile, JSON.stringify({ version: 1 }));
    mkdirSync(join(pdir, '.trust-pyramid'), { recursive: true });
    writeFileSync(join(pdir, '.trust-pyramid', 'agent-guard.rules.json'), JSON.stringify({ version: 1, failMode: 'open' }));
    const res = run({ stdin: INPUT, env: { ...process.env, TRUST_GUARD_USER_RULES: userFile, CLAUDE_PROJECT_DIR: pdir }, guardPath: join(udir, 'nope.mjs') });
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
  } finally {
    rmSync(udir, { recursive: true, force: true });
    rmSync(pdir, { recursive: true, force: true });
  }
});

test('user layer: TRUST_GUARD_USER_RULES pointing at a missing file denies with a clear message', () => {
  const pdir = tmp();
  try {
    const res = run({ stdin: INPUT, env: { ...process.env, TRUST_GUARD_USER_RULES: join(pdir, 'absent.json'), CLAUDE_PROJECT_DIR: pdir } });
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.match(res.stdout, /TRUST_GUARD_USER_RULES points at .*absent\.json/);
  } finally {
    rmSync(pdir, { recursive: true, force: true });
  }
});
