// guard.test.mjs: every shipped rule has a deny case, an allow near-miss and a grant case.
// Assertions are on the returned rule id only, so message wording can change freely.

import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { evaluate } from '../engine/evaluate.mjs';
import { junctionNodeModules } from '../engine/context.mjs';
import { EM, agent, bash, cfg, ctx, edit, multiEdit, only, powershell, put, tmp, verdict, write } from './helpers.mjs';

const MAIN = '/repos/main';

const FULL = cfg({
  packs: [
    'core',
    {
      name: 'git',
      params: { mainCheckoutPaths: [MAIN], workspaceTool: 'ws\\.mjs', pushHint: 'the sanctioned push tool' },
    },
    { name: 'workspace', params: { mainCheckoutPaths: [MAIN] } },
    {
      name: 'db',
      params: {
        adminPatterns: ['\\bmaster_admin\\b', 'with-master-env', 'rds!db-'],
        entityPaths: ['**/entities/**', '**/*.entity.ts'],
      },
    },
    { name: 'infra', params: { wrappers: ['tofu-guard\\.sh'], deployScripts: ['deploy-lambda[\\w-]*\\.sh'], wrapperHint: 'the sanctioned wrapper' } },
    {
      name: 'agents',
      params: { allowedModels: ['sonnet'], forbiddenModels: ['opus', 'fable', 'haiku'], forbidTools: [{ name: 'Artifact' }] },
    },
    'text',
  ],
});

/** Run a table of cases against ONE rule. */
function table(id, { deny = [], allow = [], grant = [], c = {} }) {
  const config = only(FULL, id);
  test(`${id}: denies`, async () => {
    for (const input of deny) assert.equal(await verdict(config, input, ctx(c)), id, JSON.stringify(input.tool_input));
  });
  test(`${id}: allows near-misses`, async () => {
    for (const input of allow) assert.equal(await verdict(config, input, ctx(c)), null, JSON.stringify(input.tool_input));
  });
  if (grant.length > 0) {
    test(`${id}: grant`, async () => {
      for (const g of grant) {
        assert.equal(await verdict(config, g.input, ctx({ ...c, ...g.ctx })), g.expect ?? null, `${g.name ?? ''} ${JSON.stringify(g.ctx)}`);
      }
    });
  }
}

// ----------------------------------------------------------------- core

table('protect-gate', {
  deny: [
    write('/p/.claude/settings.json', '{}'),
    edit('/p/.trust-pyramid/agent-guard.rules.json', 'a', 'b'),
    multiEdit('/p/tools/trust-kit/lib/x.mjs', [{ old_string: 'a', new_string: 'b' }]),
    write('C:\\p\\trust-baseline.json', '{}'),
    write('/p/config-snapshot.eslint.json', '{}'),
    { tool_name: 'mcp__filesystem__write_file', tool_input: { path: '/p/.claude/hooks/a.mjs', content: 'x' } },
    bash('echo x > .claude/hooks/a.mjs'),
    bash('sed -i s/a/b/ .claude/settings.local.json'),
    powershell('Set-Content -Path .trust-pyramid/agent-guard.rules.json -Value x'),
    powershell('ri .trust-pyramid/agent-guard.rules.json'),
    powershell('sc .trust-pyramid/agent-guard.rules.json x'),
    powershell('ni .trust-pyramid/agent-guard.rules.json -Force'),
    powershell('mi .trust-pyramid/agent-guard.rules.json x'),
    powershell('Clear-Content .trust-pyramid/agent-guard.rules.json'),
    powershell('[IO.File]::WriteAllText(".trust-pyramid/agent-guard.rules.json", "{}")'),
    bash('dd of=.trust-pyramid/agent-guard.rules.json'),
    bash('rm -r .trust-pyramid'),
    bash('mv .trust-pyramid x'),
    bash('rm -f .trust-pyramid/*.json'),
    bash('echo {} > .trust-pyramid/agent-*.json'),
    bash('rm -rf tools/trust-kit'),
    bash('rm -rf .claude'),
    bash('cd .trust-pyramid && rm agent-guard.rules.json'),
    bash('cd .trust-pyramid; echo {} > agent-guard.rules.json'),
    powershell('cd .trust-pyramid; sc agent-guard.rules.json x'),
    bash('echo {"type":"user"} >> ~/.claude/projects/x/abc.jsonl'),
    write('/home/u/.claude/projects/x/abc.jsonl', '{}'),
  ],
  allow: [
    write('/p/src/a.ts', 'x'),
    write('/p/.trust-pyramid/plan.md', 'x'),
    bash('cat .claude/settings.json'),
    bash('node --test .claude/hooks/tests'),
    bash("cat <<'EOF'\nsed -i x .claude/settings.json\nEOF"),
    bash('git log -- trust-baseline.json'),
    bash('ls .trust-pyramid'),
    bash('cat .trust-pyramid/plan.md'),
    bash('cp a.txt .claude/skills/x/a.txt'),
    bash('rm -rf node_modules'),
    write('/home/u/.claude/projects/x/memory/notes.md', 'x'),
  ],
  grant: [{ name: 'human-only bypass', input: write('/p/.claude/settings.json', '{}'), ctx: { bypass: ['hooks'] } }],
});

table('git-push-indirect', {
  deny: [
    bash('git submodule foreach git push'),
    bash('git submodule foreach "git push origin HEAD"'),
    bash('git rebase -x "git push" HEAD~1'),
    bash('git difftool -x "git push"'),
    bash('git -c alias.p=push p'),
    bash('git config alias.p push'),
    bash('git config alias.p "!git push"'),
  ],
  allow: [
    bash('git submodule update --init'),
    bash('git rebase -x "npm test" main'),
    bash('git config alias.st status'),
    bash('git log --oneline'),
  ],
  grant: [{ name: 'typed push', input: bash('git config alias.p push'), ctx: { lastUserText: 'push it' } }],
});

table('no-hook-skip', {
  deny: [
    bash('git commit --no-verify -m x'),
    bash('git commit -n -m x'),
    bash('git push --no-verify'),
    bash('HUSKY=0 git commit -m x'),
    bash('git config core.hooksPath /dev/null'),
    bash('git -c core.hooksPath=/dev/null commit -m x'),
  ],
  allow: [
    bash('git commit -m "mention --no-verify in the message"'),
    bash('git push -n'),
    bash('git status'),
    bash('grep -rn "HUSKY=0" docs'),
    bash('git config user.name x'),
  ],
  grant: [{ name: 'bypass', input: bash('git commit --no-verify'), ctx: { bypass: ['hooks'] } }],
});

// ----------------------------------------------------------------- git

table('git-push', {
  deny: [
    bash('git push'),
    bash('git push origin main'),
    bash('git.exe push'),
    bash('git -C /x push'),
    bash('git -c a=b push'),
    bash('git --no-pager push'),
    bash('cd x && git push'),
    bash('echo ok; git push'),
    bash('(git push)'),
    bash('if true; then git push; fi'),
    bash('sudo git push'),
    bash("& 'C:\\Program Files\\Git\\cmd\\git.exe' push"),
    bash('echo "$(git push)"'),
    bash('cat <<EOF\nnotes\nEOF\ngit push'),
    powershell('git push origin HEAD'),
    bash('git "push"'),
    bash("git 'push' origin"),
    bash('git p""ush'),
    bash("g''it push"),
    bash('git pu"sh"'),
    bash('git \\\npush'),
    bash('git send-pack origin'),
    bash("@'\nx\n'@ | Out-Null; git push"),
    bash("@'\nx\n'@; git push"),
    powershell('@"\nx\n"@ | Out-Null; git push'),
    bash('cmd /c git push'),
  ],
  allow: [
    bash('grep -rn "git push" notes.md'),
    bash('echo "push" | cat'),
    bash("@'\nx\n'@ | Out-Null"),
    bash('git commit -m "fix the git push flow"'),
    bash("cat <<'EOF'\ngit push\nEOF"),
    bash('git status'),
    bash('git log --oneline | grep push'),
    bash('echo git push'),
    bash('git pull'),
  ],
  grant: [
    { name: 'typed push', input: bash('git push'), ctx: { lastUserText: 'ok, push it' } },
    { name: 'portuguese', input: bash('git push'), ctx: { lastUserText: 'sobe pro github' } },
    { name: 'slash command', input: bash('git push'), ctx: { lastUserText: '/push-and-watch all' } },
    { name: 'negated', input: bash('git push'), ctx: { lastUserText: "don't push yet" }, expect: 'git-push' },
    { name: 'no message', input: bash('git push'), ctx: { lastUserText: '' }, expect: 'git-push' },
    { name: 'older message does not count', input: bash('git push'), ctx: { lastUserText: 'thanks', sessionTexts: ['push it'] }, expect: 'git-push' },
  ],
});

table('git-commit', {
  deny: [bash('git commit -m x'), bash('git -C y commit -am x'), bash('git commit')],
  allow: [bash('git commit-tree abc'), bash('git status'), bash('git log --grep commit')],
  grant: [
    { name: 'session wide', input: bash('git commit -m x'), ctx: { lastUserText: 'thanks', sessionTexts: ['please commit this'] } },
    { name: 'portuguese', input: bash('git commit -m x'), ctx: { sessionTexts: ['commita o que voce fez'] } },
    { name: 'negated', input: bash('git commit -m x'), ctx: { sessionTexts: ['do not commit anything'] }, expect: 'git-commit' },
    { name: 'negated portuguese', input: bash('git commit -m x'), ctx: { sessionTexts: ['nao commita nada'] }, expect: 'git-commit' },
    { name: 'none', input: bash('git commit -m x'), ctx: { sessionTexts: ['hello'] }, expect: 'git-commit' },
  ],
});

table('git-branch', {
  deny: [
    bash('git checkout -b x'),
    bash('node tools/ws.mjs create x && git checkout -b y'),
    bash('git switch -c x'),
    bash('git switch --create x'),
    bash('git worktree add ../w'),
    bash('git branch feature'),
    bash('git checkout --orphan x'),
    bash('git branch -c old new'),
  ],
  allow: [
    bash('git branch'),
    bash('git branch --show-current'),
    bash('git branch -d x'),
    bash('git branch -a'),
    bash('git branch 2>/dev/null'),
    bash('git checkout main'),
  ],
  grant: [
    { name: 'asked', input: bash('git checkout -b x'), ctx: { lastUserText: 'create a branch called x' } },
    { name: 'not asked', input: bash('git checkout -b x'), ctx: { lastUserText: 'go on' }, expect: 'git-branch' },
  ],
});

table('git-stash', {
  deny: [
    bash('git stash'),
    bash('git stash pop'),
    bash('git stash clear'),
    bash('git stash;'),
    bash('git stash push'),
    bash('git stash -u'),
    bash('git stash save wip'),
  ],
  allow: [
    bash('git stash list'),
    bash('git stash list; echo done'),
    bash('(git stash list)'),
    bash('git stash show -p'),
    bash('git stash apply stash@{0}'),
    bash('git stash drop'),
    bash('git stash push -m "tag-1"'),
    bash('git stash push -u --message tag-2'),
    bash('echo "git stash"'),
  ],
});

table('git-discard', {
  c: { cwd: MAIN },
  deny: [
    bash('git restore .'),
    bash('git checkout -- x'),
    bash('git checkout .'),
    bash('git reset --hard'),
    bash('git reset --hard HEAD~1'),
    bash('git clean -fd'),
    bash('git clean -d -f'),
    bash('git restore --staged --worktree x'),
  ],
  allow: [
    bash('git restore --staged x'),
    bash('git checkout main'),
    bash('git reset --soft HEAD~1'),
    bash('git clean -n'),
    bash('git status'),
  ],
  grant: [
    { name: 'asked', input: bash('git restore .'), ctx: { lastUserText: 'discard those changes' } },
    { name: 'portuguese', input: bash('git reset --hard'), ctx: { lastUserText: 'pode descartar tudo' } },
    { name: 'outside the main checkout', input: bash('git restore .'), ctx: { cwd: '/ws/a' } },
    { name: 'git -C into the main checkout', input: bash('git -C /repos/main restore x'), ctx: { cwd: '/ws/a' }, expect: 'git-discard' },
    { name: 'cd into the main checkout', input: bash('cd /repos/main && git restore .'), ctx: { cwd: '/ws/a' }, expect: 'git-discard' },
    { name: 'relative cd', input: bash('cd ../main && git restore .'), ctx: { cwd: '/repos/ws-a' }, expect: 'git-discard' },
  ],
});

// ----------------------------------------------------------------- workspace

table('edit-in-main-checkout', {
  deny: [write(`${MAIN}/src/a.ts`, 'x'), edit(`${MAIN}/src/a.ts`, 'a', 'b'), write('C:\\repos\\main\\src\\a.ts', 'x')],
  allow: [write('/ws/a/src/a.ts', 'x'), bash(`echo x > ${MAIN}/a.txt`)],
  grant: [
    { name: 'asked', input: write(`${MAIN}/src/a.ts`, 'x'), ctx: { lastUserText: 'edit the main checkout directly' } },
    { name: 'not asked', input: write(`${MAIN}/src/a.ts`, 'x'), ctx: { lastUserText: 'go' }, expect: 'edit-in-main-checkout' },
  ],
});

test('install-in-linked-workspace: denies only through a linked node_modules', async () => {
  const root = tmp();
  const target = join(root, 'main', 'node_modules');
  mkdirSync(target, { recursive: true });
  put(join(root, 'main'), { 'package.json': '{}' });
  put(join(root, 'ws-linked'), { 'package.json': '{}' });
  put(join(root, 'ws-real', 'node_modules', 'x'), { 'f.txt': 'x' });
  put(join(root, 'ws-real'), { 'package.json': '{}' });
  symlinkSync(target, join(root, 'ws-linked', 'node_modules'), 'junction');
  assert.equal(junctionNodeModules(join(root, 'ws-linked')), true);
  assert.equal(junctionNodeModules(join(root, 'ws-linked', 'src')), true, 'walks up to the package.json');
  assert.equal(junctionNodeModules(join(root, 'ws-real')), false);
  const config = cfg({ packs: [{ name: 'workspace', params: { mainCheckoutPaths: ['/nowhere'], workspacePaths: ['/ws-'] } }] });
  const one = only(config, 'install-in-linked-workspace');
  const real = { ...ctx({ cwd: join(root, 'ws-linked') }), hasJunctionNodeModules: junctionNodeModules };
  for (const cmd of ['npm install', 'pnpm add x', 'yarn add x', 'npm ci', 'npm --prefix . install', 'cd . && npm i left-pad']) {
    assert.equal(await verdict(one, bash(cmd), real), 'install-in-linked-workspace', cmd);
  }
  for (const cmd of ['npm run build', 'npm test', 'yarn', 'git status', 'echo "npm install"']) {
    assert.equal(await verdict(one, bash(cmd), real), null, cmd);
  }
  assert.equal(await verdict(one, bash('npm install'), { ...real, cwd: join(root, 'ws-real') }), null, 'real node_modules is fine');
});

// ----------------------------------------------------------------- db

const APPROVAL = (question = 'Approve the new table `x` (schema)?', value = 'Approve as proposed') => [{ question, value }];

table('db-admin-user', {
  deny: [
    bash('psql -U master_admin -h db'),
    bash('./with-master-env.sh psql'),
    bash('PGUSER="master_admin" psql'),
    bash('aws secretsmanager get-secret-value --secret-id "rds!db-abc"'),
  ],
  allow: [bash('psql -U readonly_user -h db'), bash("cat <<'EOF'\nmaster_admin\nEOF"), bash('git status')],
  grant: [
    { name: 'asked', input: bash('psql -U master_admin'), ctx: { lastUserText: 'acessa o banco de producao como admin' } },
    { name: 'admin alone', input: bash('psql -U master_admin'), ctx: { lastUserText: 'admin' }, expect: 'db-admin-user' },
    { name: 'db alone', input: bash('psql -U master_admin'), ctx: { lastUserText: 'use the database' }, expect: 'db-admin-user' },
  ],
});

table('schema-change-command', {
  deny: [
    bash('npm run typeorm:generate -- X'),
    bash('npx prisma migrate dev'),
    bash('alembic revision --autogenerate'),
    bash('python manage.py makemigrations'),
    bash('npm run typeorm:revert'),
  ],
  allow: [bash('npm test'), bash('echo "typeorm:generate"'), bash('npm run typeorm:run')],
  grant: [
    { name: 'approved', input: bash('npm run typeorm:generate'), ctx: { answers: APPROVAL() } },
    { name: 'unrelated question', input: bash('npm run typeorm:generate'), ctx: { answers: APPROVAL('Approve the plan for the docs?') }, expect: 'schema-change-command' },
    { name: 'other answer', input: bash('npm run typeorm:generate'), ctx: { answers: APPROVAL(undefined, 'Change names') }, expect: 'schema-change-command' },
    { name: 'typed text is not an answer', input: bash('npm run typeorm:generate'), ctx: { lastUserText: 'Approve as proposed' }, expect: 'schema-change-command' },
  ],
});

table('schema-entity-edit', {
  deny: [
    edit('/p/src/entities/user.entity.ts', '@Column() a: string;', '@Column() b: string;'),
    write('/p/src/entities/user.entity.ts', '@Entity()\nclass A {}'),
    multiEdit('/p/src/x.entity.ts', [{ old_string: 'x', new_string: '@Index()\nx' }]),
  ],
  allow: [
    edit('/p/src/entities/user.entity.ts', '// @Column() a', '// @Column() b'),
    edit('/p/src/entities/user.entity.ts', 'const x = 1;', 'const x = 2;'),
    edit('/p/src/service.ts', '@Column() a', '@Column() b'),
    edit('/p/src/entities/user.entity.ts', '@Column() a: string;', '@Column()   a: string;'.replace(/\s+/g, ' ')),
  ],
  grant: [{ name: 'approved', input: edit('/p/src/entities/u.entity.ts', '@Column() a', '@Column() b'), ctx: { answers: APPROVAL('Approve changing column `a`?') } }],
});

// ----------------------------------------------------------------- infra

table('iac-apply-outside-wrapper', {
  deny: [
    bash('tofu apply'),
    bash('bash tofu-guard.sh plan && tofu apply'),
    bash('terraform -chdir=infra apply'),
    bash('tofu -chdir=x destroy -auto-approve'),
    bash('terraform state rm a.b'),
    bash('terraform import a.b id'),
    bash('pulumi up'),
    bash('cd infra && terraform apply'),
  ],
  allow: [
    bash('tofu plan'),
    bash('tofu validate'),
    bash('terraform fmt -check'),
    bash('scripts/tofu-guard.sh layer apply'),
    bash('echo "tofu apply"'),
  ],
  grant: [{ name: 'human bypass', input: bash('tofu apply'), ctx: { bypass: ['infra'] } }],
});

table('iac-cdk-deploy', {
  deny: [bash('cdk deploy'), bash('npx cdk deploy --all'), bash('cdk destroy X')],
  allow: [bash('cdk synth'), bash('cdk diff'), bash('echo cdk deploy-notes')],
  grant: [{ name: 'human bypass', input: bash('cdk deploy'), ctx: { bypass: ['infra'] } }],
});

table('cloud-cli-infra', {
  deny: [
    bash('aws ec2 create-vpc --cidr-block 10.0.0.0/16'),
    bash('./deploy-lambda-api.sh && aws lambda update-function-code --function-name f'),
    bash('aws --profile p --region r iam attach-role-policy --role-name x'),
    bash('aws s3 mb s3://bucket'),
    bash('aws cloudformation deploy --template-file t'),
    bash('aws lambda update-function-code --function-name f'),
    bash('aws ecs update-service --cluster c --service s --desired-count 2'),
    bash('aws ecs update-service --cluster c --service s'),
    bash('aws.exe rds delete-db-instance --db-instance-identifier x'),
    bash('/usr/local/bin/aws iam create-user --user-name u'),
    bash('echo ok; aws kms disable-key --key-id k'),
  ],
  allow: [
    bash('aws ec2 describe-instances'),
    bash('aws s3 ls'),
    bash('aws logs tail /x'),
    bash('aws ecs update-service --cluster c --service s --force-new-deployment'),
    bash('aws ecs execute-command --cluster c'),
    bash('aws cloudfront create-invalidation --paths /x'),
    bash('aws s3api put-object --bucket b --key k'),
    bash('aws sqs send-message --queue-url q'),
    bash('aws sts get-caller-identity'),
    bash('aws lambda invoke --function-name f out.json'),
    bash('grep "aws ec2 create-vpc" notes.md'),
    bash('git commit -m "aws iam create-user"'),
  ],
  grant: [{ name: 'human bypass', input: bash('aws ec2 create-vpc'), ctx: { bypass: ['infra'] } }],
});

// ----------------------------------------------------------------- agents and text

table('subagent-model', {
  deny: [
    agent({ prompt: 'x' }),
    agent({ prompt: 'x', model: 'opus' }),
    agent({ prompt: 'x', model: 'haiku' }, 'Task'),
    agent({ prompt: 'x', subagent_type: 'fork' }),
    agent({ script: "agent({prompt: 'x'})" }, 'Workflow'),
    agent({ script: "agent({prompt: 'x', model: 'opus'})" }, 'Workflow'),
  ],
  allow: [
    agent({ prompt: 'x', model: 'sonnet' }),
    agent({ prompt: 'x', model: 'sonnet' }, 'Task'),
    agent({ script: "agent({prompt: 'x', model: 'sonnet'})" }, 'Workflow'),
    agent({ script: 'const x = 1' }, 'Workflow'),
    { tool_name: 'Read', tool_input: { file_path: '/x' } },
  ],
  grant: [
    { name: 'fork on a non-allowed session', input: agent({ subagent_type: 'fork' }), ctx: { sessionModel: 'claude-opus-4' }, expect: 'subagent-model' },
    { name: 'fork on an allowed session', input: agent({ subagent_type: 'fork' }), ctx: { sessionModel: 'claude-sonnet-4-5' } },
    { name: 'user names the model', input: agent({ prompt: 'x', model: 'opus' }), ctx: { lastUserText: 'use opus for this one' } },
    { name: 'user did not', input: agent({ prompt: 'x', model: 'opus' }), ctx: { lastUserText: 'go on' }, expect: 'subagent-model' },
  ],
});

table('no-tool-artifact', {
  deny: [{ tool_name: 'Artifact', tool_input: { file_path: '/x.html' } }],
  allow: [{ tool_name: 'Read', tool_input: { file_path: '/x.html' } }, write('/x.html', 'hi')],
});

table('no-em-dash', {
  deny: [
    write('/p/a.md', `a ${EM} b`),
    edit('/p/a.md', 'a', `a ${EM}`),
    edit('/p/a.md', `x ${EM}`, `x ${EM} ${EM}`),
    multiEdit('/p/a.md', [{ old_string: 'a', new_string: `a${EM}` }, { old_string: 'b', new_string: 'b' }]),
    { tool_name: 'mcp__filesystem__edit_file', tool_input: { path: '/p/a.md', edits: [{ oldText: 'a', newText: `a${EM}` }] } },
    { tool_name: 'mcp__filesystem__write_file', tool_input: { path: '/p/a.md', content: EM } },
    { tool_name: 'NotebookEdit', tool_input: { notebook_path: '/p/a.ipynb', new_source: EM } },
  ],
  allow: [
    edit('/p/a.md', `x ${EM} y`, `x ${EM} z`),
    edit('/p/a.md', `${EM}${EM}`, EM),
    write('/p/a.md', 'plain'),
    multiEdit('/p/a.md', [{ old_string: `a${EM}`, new_string: 'a,' }]),
  ],
  grant: [
    { name: 'write over a file that already has the same count', input: write('/proj/old.md', `a ${EM} b ${EM}`), c: {}, ctx: { existing: { '/proj/old.md': `x ${EM} y ${EM}` } } },
    { name: 'write that adds one', input: write('/proj/old.md', `a ${EM} b ${EM} c ${EM}`), ctx: { existing: { '/proj/old.md': `x ${EM} y ${EM}` } }, expect: 'no-em-dash' },
  ],
});

// ----------------------------------------------------------------- integration

test('first matching rule wins and a granted rule does not stop later rules', async () => {
  const input = bash('git push --no-verify');
  assert.equal(await verdict(FULL, input, ctx({ lastUserText: 'push it' })), 'no-hook-skip', 'push granted, hook skip still denied');
  assert.equal(await verdict(FULL, bash('git push'), ctx({ lastUserText: 'push it' })), null);
  assert.equal(await verdict(FULL, bash('git push'), ctx()), 'git-push');
});

test('project rules come first and override a pack rule with the same id', async () => {
  const config = cfg({
    packs: ['git'],
    rules: [{ id: 'git-push', match: { kind: 'shell-verb', verb: 'git push' }, message: 'Never push from this repository, no grant exists.' }],
  });
  assert.equal(config.rules.filter((r) => r.id === 'git-push').length, 1);
  assert.equal(await verdict(config, bash('git push'), ctx({ lastUserText: 'push it' })), 'git-push');
});

test('a rule without a match for the tool group is skipped', async () => {
  assert.equal(await verdict(FULL, write('/p/ok.txt', 'plain'), ctx()), null);
  assert.equal(await verdict(FULL, { tool_name: 'Read', tool_input: {} }, ctx()), null);
  assert.equal(await verdict(FULL, { tool_input: {} }, ctx()), null);
});

test('deny reason names the rule and says what to do instead', async () => {
  const v = await evaluate(bash('git push'), ctx(), FULL);
  assert.equal(v.rule, 'git-push');
  assert.match(v.reason, /sanctioned push tool/);
  assert.match(v.reason, /\[matched: git push\]/);
});

// ----------------------------------------------------------------- review fixes (regression locks)

test('review fixes: P61 quoted and heredoc text is never a command', async () => {
  const push = only(FULL, 'git-push');
  for (const cmd of ['grep -rn "git push" a.md', "git commit -m 'git push later'", "cat > n.md <<'EOF'\ngit push\nEOF", 'echo "git push"']) {
    assert.equal(await verdict(push, bash(cmd)), null, cmd);
  }
});

test('review fixes: P62 every shell rule uses the same normalization (heredoc mentioning protected paths)', async () => {
  const gate = only(FULL, 'protect-gate');
  const cmd = "cat > /tmp/notes.md <<'EOF'\nthe file .claude/settings.json and .claude/hooks/x are protected; cp a b\nEOF";
  assert.equal(await verdict(gate, bash(cmd)), null);
});

test('review fixes: P63 prefix forms, bare branch, stash list, clean flag order, tofu -chdir', async () => {
  const cases = [
    ['git-push', 'git.exe push', 'git pull'],
    ['git-push', 'git -C repo -c x=y --no-pager push', 'git -C repo log'],
    ['git-branch', 'git branch topic', 'git branch'],
    ['git-stash', 'git stash;', 'git stash list; echo x'],
    ['git-discard', 'git clean -d -f', 'git clean -d -n'],
    ['iac-apply-outside-wrapper', 'tofu -chdir=infra/x apply', 'tofu -chdir=infra/x plan'],
  ];
  for (const [id, deny, allow] of cases) {
    const c = only(FULL, id);
    assert.equal(await verdict(c, bash(deny), ctx({ cwd: MAIN })), id, deny);
    assert.equal(await verdict(c, bash(allow), ctx({ cwd: MAIN })), null, allow);
  }
});

test('review fixes: P64 MultiEdit edits[] cannot bypass text-growth or entity checks', async () => {
  assert.equal(await verdict(only(FULL, 'no-em-dash'), multiEdit('/p/a.md', [{ old_string: 'a', new_string: 'a' }, { old_string: 'b', new_string: `b${EM}` }])), 'no-em-dash');
  assert.equal(await verdict(only(FULL, 'schema-entity-edit'), multiEdit('/p/entities/a.ts', [{ old_string: 'a', new_string: 'a' }, { old_string: 'b', new_string: '@Column() b' }])), 'schema-entity-edit');
});

test('review fixes: command substitution inside double quotes still executes', async () => {
  const push = only(FULL, 'git-push');
  assert.equal(await verdict(push, bash('git commit -m "x $(git push)"')), 'git-push');
  assert.equal(await verdict(push, bash('echo "`git push`"')), 'git-push');
  assert.equal(await verdict(push, bash("echo '$(git push)'")), null, 'single quotes do not substitute');
});

test('review fixes: P75 documented residual holes are really holes (locks the honest list)', async () => {
  const push = only(FULL, 'git-push');
  assert.equal(await verdict(push, bash('G=git; $G push')), null);
  assert.equal(await verdict(push, bash('node push-script.js')), null);
});
