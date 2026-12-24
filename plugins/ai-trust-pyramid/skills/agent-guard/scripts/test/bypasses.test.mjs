// bypasses.test.mjs: shell wrappers, git global options, MCP shell tools, per-segment exemptions,
// aws argument files, negated grants, Workflow model checks and install wrappers (0.2.1 fixes).

import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { nestedCommands, splitSegments } from '../engine/shell-segments.mjs';
import { agent, bash, cfg, ctx, only, powershell, put, tmp, verdict } from './helpers.mjs';

const MAIN = '/repos/main';
const WS = '/repos/ws-x';

const FULL = cfg({
  packs: [
    { name: 'git', params: { mainCheckoutPaths: [MAIN], workspaceTool: 'ws\\.mjs' } },
    { name: 'workspace', params: { mainCheckoutPaths: [MAIN], workspacePaths: ['/repos/ws-'] } },
    { name: 'db', params: { adminPatterns: ['\\bmaster_admin\\b'] } },
    { name: 'infra', params: { wrappers: ['tofu-guard\\.sh'], deployScripts: ['deploy-lambda[\\w-]*\\.sh'] } },
    { name: 'agents', params: { allowedModels: ['sonnet'], forbiddenModels: ['opus', 'fable', 'haiku'] } },
  ],
});

const push = only(FULL, 'git-push');
const deny = async (config, id, command, c = ctx({ cwd: MAIN })) => assert.equal(await verdict(config, bash(command), c), id, command);
const allow = async (config, command, c = ctx({ cwd: MAIN })) => assert.equal(await verdict(config, bash(command), c), null, command);

// ------------------------------------------------------------------ 1. nested shells

test('nested shells: bash, sh, powershell, pwsh, cmd, Start-Process, iex and eval run the inner command', async () => {
  for (const cmd of [
    'bash -c "git push"',
    "sh -c 'git push origin main'",
    'bash -lc "git push"',
    'sudo bash -c "git push"',
    'bash -c git push',
    'powershell -c "git push"',
    'powershell -Command "git push"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command git push',
    'pwsh -c "git push"',
    'pwsh "git push"',
    'cmd /c git push',
    'cmd /c "git push"',
    'cmd.exe /d /s /c "git push"',
    'Start-Process git -ArgumentList push',
    "Start-Process -FilePath git -ArgumentList 'push','origin' -Wait",
    'saps git "push origin"',
    'iex "git push"',
    "Invoke-Expression 'git push'",
    'iex ("git push")',
    'eval "git push"',
    'bash -c "bash -c \\"git push\\""',
    'bash -c "echo hi; git push"',
    "Start-Process powershell -ArgumentList '-c','git push'",
  ]) {
    await deny(push, 'git-push', cmd);
  }
});

test('nested shells: PowerShell -EncodedCommand is decoded', async () => {
  const enc = Buffer.from('git push', 'utf16le').toString('base64');
  await deny(push, 'git-push', `powershell -NoProfile -EncodedCommand ${enc}`);
  await deny(push, 'git-push', `pwsh -enc ${enc}`);
});

test('nested shells: each shell unescapes its own way, so escaped quotes cannot hide a later command', async () => {
  for (const cmd of [
    String.raw`bash -c "echo \"\" && git push"`,
    String.raw`bash -c "bash -c \"bash -c \\\"git push\\\"\""`,
    String.raw`eval "eval \"eval \\\"git push\\\"\""`,
    "bash -c 'git pu''sh'",
    'powershell -Command "echo `"`" ; git push"',
    'powershell -Command "echo """" ; git push"',
    'cmd /c "echo """" & git push"',
  ]) {
    await deny(push, 'git-push', cmd);
  }
});

test('nested shells: wsl runs its command (plain, -e, --exec, --, after -d and -u)', async () => {
  for (const cmd of ['wsl git push', 'wsl -e git push', 'wsl.exe --exec bash -c "git push"', 'wsl -d Ubuntu -u root -- git push']) {
    await deny(push, 'git-push', cmd);
  }
  await allow(push, 'wsl --list --verbose');
  await allow(push, 'wsl -e git status');
});

test('nested shells: wsl options with =, value options and unknown options do not hide the command', async () => {
  for (const cmd of [
    'wsl --distribution=Ubuntu git push',
    'wsl --cd=/tmp git push',
    'wsl --system git push',
    'wsl --shell-type login git push',
    'wsl --some-new-flag git push',
    'wsl ~ git push',
    'wsl ~ -e git push',
  ]) {
    await deny(push, 'git-push', cmd);
  }
  await allow(push, 'wsl --shell-type login git status');
});

test('nested shells: PowerShell reads \\" as a quote, so cmd /c inside powershell -c is judged', async () => {
  await deny(push, 'git-push', 'powershell -c "cmd /c \\"git push\\""');
  await deny(push, 'git-push', 'bash -c "pwsh -c \\\\\\"cmd /c git push\\\\\\""');
  await allow(push, 'powershell -c "cmd /c \\"git status\\""');
});

test('nested shells: near-misses stay allowed', async () => {
  for (const cmd of [
    'bash -c "echo hi"',
    'bash script.sh',
    'powershell -File build.ps1',
    'cmd /c dir',
    "bash -c 'git status'",
    'echo "bash -c git push"',
    'Start-Process notepad',
    'iex "Get-Date"',
  ]) {
    await allow(push, cmd);
  }
});

test('nested shells: nestedCommands is depth bounded and splitSegments drops comments', () => {
  const deep = 'bash -c "bash -c \\"bash -c \\\\\\"echo x\\\\\\"\\""';
  assert.ok(nestedCommands(deep).length >= 1);
  assert.deepEqual(splitSegments('a && b | c; d # e f\ng'), ['a', 'b', 'c', 'd', 'g']);
  assert.deepEqual(splitSegments('echo "a;b # c" 2>&1'), ['echo "a;b # c" 2>&1']);
});

// ------------------------------------------------------------------ 2. git global options

test('git global options before the subcommand still match the regex rules', async () => {
  const nobranch = only(FULL, 'git-branch');
  const discard = only(FULL, 'git-discard');
  for (const cmd of ['git -p push', 'git --no-pager push', 'git -c k=v push', 'git -C dir push', 'git --git-dir=x push', 'git --git-dir x --bare push', 'git -P -c a.b=c -C d push']) {
    await deny(push, 'git-push', cmd);
  }
  await deny(nobranch, 'git-branch', 'git -p checkout -b topic');
  await deny(nobranch, 'git-branch', 'git --no-pager -C d switch -c topic');
  await deny(discard, 'git-discard', 'git --no-pager reset --hard');
  await allow(push, 'git -p log');
  await allow(push, 'git --no-pager status');
});

// ------------------------------------------------------------------ 3. MCP shell tools

test('MCP shell tools are shell: run_in_terminal, sandbox_exec, execute_command, exec_command', async () => {
  for (const tool of ['mcp__terminal__run_in_terminal', 'mcp__abc__sandbox_exec', 'mcp__x__execute_command', 'mcp__y__exec_command']) {
    const input = { tool_name: tool, tool_input: { command: 'git push' } };
    assert.equal(await verdict(push, input, ctx({ cwd: MAIN })), 'git-push', tool);
    assert.equal(await verdict(push, { tool_name: tool, tool_input: { command: 'git status' } }, ctx({ cwd: MAIN })), null, tool);
  }
  assert.equal(await verdict(push, { tool_name: 'mcp__terminal__read_terminal', tool_input: { command: 'git push' } }, ctx()), null);
});

// ------------------------------------------------------------------ 4. per-segment exemptIf

test('exemptIf is judged per segment: a mention in another command or a comment does not exempt', async () => {
  const iac = only(FULL, 'iac-apply-outside-wrapper');
  const cloud = only(FULL, 'cloud-cli-infra');
  const branch = only(FULL, 'git-branch');
  await deny(iac, 'iac-apply-outside-wrapper', 'tofu apply; echo tofu-guard.sh');
  await deny(iac, 'iac-apply-outside-wrapper', 'tofu apply # tofu-guard.sh');
  await deny(iac, 'iac-apply-outside-wrapper', 'echo tofu-guard.sh && tofu apply');
  await deny(iac, 'iac-apply-outside-wrapper', 'tofu apply --note tofu-guard.sh');
  await deny(cloud, 'cloud-cli-infra', 'aws iam create-role # deploy-lambda.sh');
  await deny(cloud, 'cloud-cli-infra', 'echo deploy-lambda.sh | aws iam create-role --role-name r');
  await deny(branch, 'git-branch', 'node ws.mjs create x && git checkout -b y');
  // The wrapper being the command that runs stays exempt.
  await allow(iac, 'scripts/tofu-guard.sh layer apply');
  await allow(iac, 'bash scripts/tofu-guard.sh layer apply');
  await allow(iac, 'AWS_PROFILE=p ./tofu-guard.sh layer apply');
  await allow(cloud, './deploy-lambda-api.sh');
  await allow(branch, 'node tools/ws.mjs create x');
});

// ------------------------------------------------------------------ 5. aws argument files

test('aws: --cli-input-json / yaml and file:// can carry forbidden arguments', async () => {
  const cloud = only(FULL, 'cloud-cli-infra');
  await deny(cloud, 'cloud-cli-infra', 'aws ecs update-service --force-new-deployment --cli-input-json file://x.json');
  await deny(cloud, 'cloud-cli-infra', 'aws ecs update-service --force-new-deployment --cli-input-yaml file://x.yaml');
  await deny(cloud, 'cloud-cli-infra', 'aws --cli-input-json file://x.json ecs update-service --force-new-deployment');
  await deny(cloud, 'cloud-cli-infra', 'aws ecs update-service --force-new-deployment --task-definition file://x');
  await deny(cloud, 'cloud-cli-infra', 'aws ecs update-service --force-new-deployment --cluster c --service fileb://s');
  await allow(cloud, 'aws ecs update-service --cluster c --service s --force-new-deployment');
});

// ------------------------------------------------------------------ 6. grants and negation

test('grants: negation is independent of anchors, and a bare "no" negates', async () => {
  const admin = only(FULL, 'db-admin-user');
  const branch = only(FULL, 'git-branch');
  const cmd = 'psql -U master_admin -h prod';
  const granted = async (config, command, lastUserText) => (await verdict(config, bash(command), ctx({ cwd: MAIN, lastUserText }))) === null;
  assert.equal(await granted(admin, cmd, 'use admin on the prod db'), true);
  assert.equal(await granted(admin, cmd, 'acesse o banco de producao como admin'), true);
  assert.equal(await granted(admin, cmd, 'never use admin on prod db, only claude_ro'), false);
  assert.equal(await granted(admin, cmd, 'nao use o admin no banco'), false);
  assert.equal(await granted(admin, cmd, 'não use o admin no banco de produção'), false);
  assert.equal(await granted(admin, cmd, "don't use the admin user on the production database"), false);
  assert.equal(await granted(push, 'git push', 'push now'), true);
  assert.equal(await granted(push, 'git push', 'no push please'), false);
  assert.equal(await granted(push, 'git push', 'no, push'), false);
  assert.equal(await granted(push, 'git push', 'please do not push yet'), false);
  assert.equal(await granted(push, 'git push', 'nunca faça push'), false);
  assert.equal(await granted(branch, 'git checkout -b x', 'no branch'), false);
  assert.equal(await granted(branch, 'git checkout -b x', 'create a branch for this'), true);
});

// ------------------------------------------------------------------ 7. Workflow model check

const MODEL = only(FULL, 'subagent-model');
const workflow = (tool_input) => agent(tool_input, 'Workflow');
const wf = async (tool_input, c = ctx()) => verdict(MODEL, workflow(tool_input), c);

test('workflow: inline scripts need one allowed model literal per agent() call', async () => {
  assert.equal(await wf({ script: 'await agent({prompt:"x", model:"sonnet"})' }), null);
  assert.equal(await wf({ script: 'await agent({prompt:"x", model:"sonnet"}); await agent({prompt:"y", model:"sonnet"})' }), null);
  assert.equal(await wf({ script: 'const r = 1' }), null);
  assert.equal(await wf({ script: 'await agent({prompt:"the agent should plan"}); // agent(' }), 'subagent-model');
  assert.equal(await wf({ script: 'await agent({prompt:"x", model:"sonnet"}); await agent({prompt:"y"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'await agent({prompt:"x", model:"sonnet"}); await agent({prompt:"y", model:"opus"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'await agent({prompt:"x", model:pick()})' }), 'subagent-model');
  assert.equal(await wf({ script: '// model: "sonnet"\nawait agent({prompt:"x"})' }), 'subagent-model');
});

test('workflow: aliasing agent, passing it as a value and hidden code fail closed', async () => {
  assert.equal(await wf({ script: 'const a = agent; await a({model:"opus"}); agent({model:"sonnet"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'run(agent); agent({model:"sonnet"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'agent.call(null, {model:"opus"}); agent({model:"sonnet"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'const {agent: a} = globalThis; agent({model:"sonnet"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'eval("agent({model:1})"); agent({model:"sonnet"})' }), 'subagent-model');
  assert.equal(await wf({ script: 'const m = await import("./x.js"); agent({model:"sonnet"})' }), 'subagent-model');
});

test('workflow: scriptPath and script_path are read from disk (unreadable denies)', async () => {
  const dir = tmp();
  put(dir, {
    'ok.js': 'await agent({prompt:"x", model:"sonnet"})',
    'bad.js': 'await agent({prompt:"x", model:"opus"})',
    'alias.js': 'const a = agent; await a({model:"opus"})',
    'two.js': 'await agent({model:"sonnet"}); await agent({prompt:"no model"})',
  });
  const c = ctx({ cwd: dir });
  assert.equal(await wf({ scriptPath: join(dir, 'ok.js') }, c), null);
  assert.equal(await wf({ script_path: 'ok.js' }, c), null);
  assert.equal(await wf({ scriptPath: join(dir, 'bad.js') }, c), 'subagent-model');
  assert.equal(await wf({ script_path: join(dir, 'alias.js') }, c), 'subagent-model');
  assert.equal(await wf({ scriptPath: join(dir, 'two.js') }, c), 'subagent-model');
  assert.equal(await wf({ scriptPath: join(dir, 'missing.js') }, c), 'subagent-model');
});

// ------------------------------------------------------------------ 8. install wrappers

test('npm install wrappers: subshell parentheses and corepack/npx prefixes are unwrapped', async () => {
  const install = only(FULL, 'install-in-linked-workspace');
  const linked = ctx({ cwd: MAIN, junction: (d) => d.toLowerCase().startsWith(WS) });
  for (const cmd of [
    `(cd ${WS}; npm i)`,
    `(cd ${WS} && npm install)`,
    `cd ${WS} && corepack pnpm install`,
    `cd ${WS} && npx pnpm install`,
    `cd ${WS} && npx --yes pnpm@9 add left-pad`,
    `cd ${WS} && corepack yarn add x`,
    `{ cd ${WS}; npm ci; }`,
    `(cd ${WS}) ; npm i`,
  ]) {
    await deny(install, 'install-in-linked-workspace', cmd, linked);
  }
  await allow(install, `(cd ${WS}; npm test)`, linked);
  await allow(install, `(cd ${MAIN}; npm i)`, linked);
  await allow(install, `cd ${WS} && corepack pnpm test`, linked);
});

test('PowerShell tool sees nested commands too', async () => {
  assert.equal(await verdict(push, powershell('cmd /c "git push"'), ctx({ cwd: MAIN })), 'git-push');
});

test('protected paths: a redirect into a null sink is a read, a real redirect is a write', async () => {
  const protect = cfg({ rules: [{ id: 'protect', message: 'The rules folder is protected.', match: { kind: 'path-write', paths: ['**/.trust-pyramid/**'] } }] });
  for (const cmd of ['cat .trust-pyramid/agent-guard.rules.json > /dev/null', 'type .trust-pyramid\\x.json 2>NUL', 'Get-Content .trust-pyramid/x.json >$null', 'cat .trust-pyramid/x.json 2>/dev/null | head']) {
    await allow(protect, cmd);
  }
  for (const cmd of ['echo {} > .trust-pyramid/agent-guard.rules.json', 'cat a > /dev/null; cp b .trust-pyramid/x.json', 'echo x > /dev/nullx .trust-pyramid/y']) {
    await deny(protect, 'protect', cmd);
  }
});
