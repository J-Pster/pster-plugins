// engine.test.mjs: unit tests of the engine modules (normalize, commands, aws-calls, grants, packs, kinds, failMode).

import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCloudPolicy, cloudCalls, DEFAULT_POLICY, resolvePolicy } from '../engine/aws-calls.mjs';
import { GIT_PREFIX, WRITE_VERB, baseName, commandDirs, expandPlaceholders, matchVerb, parseSimple, splitSimpleCommands } from '../engine/commands.mjs';
import { evaluate } from '../engine/evaluate.mjs';
import { DEFAULT_NEGATIONS, grantSatisfied, parseSource, parseWindow, phraseMatches } from '../engine/grants.mjs';
import { compilePathSpec, pathMatches } from '../engine/kinds.mjs';
import { matchKey, normalizeCommand, normalizePath, stripHeredocBodies, stripQuoted } from '../engine/normalize.mjs';
import { PACKS, parseRulesText, resolveRules, validateRule } from '../engine/packs.mjs';
import { bash, cfg, ctx, put, tmp, verdict } from './helpers.mjs';

// ------------------------------------------------------------------ normalize

test('stripHeredocBodies drops bodies, keeps the command and a real command after the terminator', () => {
  assert.equal(stripHeredocBodies("cat <<'EOF'\ngit push\nEOF\necho done"), "cat <<'EOF'\necho done");
  assert.equal(stripHeredocBodies('cat <<-EOF\n\tbody\n\tEOF\ngit push'), 'cat <<-EOF\ngit push');
  assert.equal(stripHeredocBodies('cat <<"A" <<B\nx\nA\ny\nB\nls'), 'cat <<"A" <<B\nls');
  assert.equal(stripHeredocBodies('cat <<EOF\nunterminated body'), 'cat <<EOF');
});

test('stripHeredocBodies does not treat here-strings and shifts as heredocs', () => {
  assert.equal(stripHeredocBodies('cat <<< "x"\ngit push'), 'cat <<< "x"\ngit push');
  assert.equal(stripHeredocBodies('echo $((1<<2))\ngit push'), 'echo $((1<<2))\ngit push');
});

test('stripHeredocBodies drops PowerShell here-string bodies', () => {
  assert.equal(stripHeredocBodies("git commit -m @'\ngit push\n'@\nGet-Date"), "git commit -m @''\nGet-Date");
  assert.equal(stripHeredocBodies('$m = @"\nx\n"@\nls'), '$m = @""\nls');
});

test('stripHeredocBodies keeps code after a PowerShell here-string terminator', () => {
  assert.equal(stripHeredocBodies("@'\nx\n'@ | Out-Null; git push"), "@''\n | Out-Null; git push");
  assert.equal(stripHeredocBodies("@'\nx\n'@; git push"), "@''\n; git push");
  assert.equal(stripHeredocBodies('@"\nx\n"@ | cmd'), '@""\n | cmd');
  assert.equal(stripHeredocBodies("@'\nx\n'@\nls"), "@''\nls");
});

test('stripQuoted removes quote pieces glued to a word and unquotes plain words', () => {
  assert.equal(stripQuoted('git "push"'), 'git push');
  assert.equal(stripQuoted("git 'push'"), 'git push');
  assert.equal(stripQuoted('git p""ush'), 'git push');
  assert.equal(stripQuoted("g''it push"), 'git push');
  assert.equal(stripQuoted('git pu"sh"'), 'git push');
  assert.equal(stripQuoted('echo "two words"'), 'echo ""');
  assert.equal(stripQuoted('echo ""'), 'echo ""');
});

test('normalizeCommand joins backslash-newline continuations', () => {
  assert.equal(normalizeCommand('git \\\npush').code, 'git push');
});

test('parseSimple sees through cmd /c', () => {
  assert.equal(parseSimple('cmd /c git push').program, 'git');
});

test('WRITE_VERB knows PowerShell aliases, .NET writes and dd', () => {
  for (const c of ['ri f', 'sc f x', 'ni f -Force', 'mi f g', 'Remove-Item f', '[System.IO.File]::Delete("f")', 'dd of=f']) {
    assert.ok(WRITE_VERB.test(c), c);
  }
  for (const c of ['cat f', 'git log -- f', 'ls my-sc-dir']) assert.ok(!WRITE_VERB.test(c), c);
});

test('stripQuoted empties quoted strings, handles escapes and unterminated quotes', () => {
  assert.equal(stripQuoted('git commit -m "fix git push"'), 'git commit -m ""');
  assert.equal(stripQuoted("echo 'a \"b\" c' d"), 'echo "" d');
  assert.equal(stripQuoted('echo "a \\" b" c'), 'echo "" c');
  assert.equal(stripQuoted('echo "never closed git push'), 'echo ""');
});

test('stripQuoted keeps an executable path in command position and surfaces substitutions', () => {
  assert.equal(stripQuoted("& 'C:\\Program Files\\Git\\cmd\\git.exe' push"), '& C:\\Program_Files\\Git\\cmd\\git.exe push');
  assert.equal(stripQuoted('"hello world" x'), '"" x');
  assert.match(stripQuoted('echo "a $(git push) b"'), /git push/);
  assert.doesNotMatch(stripQuoted("echo 'a $(git push) b'"), /git push/);
  assert.equal(stripQuoted('git "commit" -m x', { keepCommandPosition: false }), 'git commit -m x');
  assert.equal(stripQuoted('git "commit all" -m x', { keepCommandPosition: false }), 'git "" -m x');
});

test('normalizeCommand builds raw, text and code views', () => {
  const n = normalizeCommand("echo \"x\" <<'E'\nbody\nE");
  assert.equal(n.raw.includes('body'), true);
  assert.equal(n.text.includes('body'), false);
  assert.equal(n.code.includes('"x"'), false);
});

test('normalizePath: slashes, msys drive, trailing slash; case kept, matchKey lowers', () => {
  assert.equal(normalizePath('C:\\a\\b\\', { windows: true }), 'C:/a/b');
  assert.equal(normalizePath('/c/Users/x', { windows: true }), 'c:/Users/x');
  assert.equal(normalizePath('/c/Users/x', { windows: false }), '/c/Users/x');
  assert.equal(normalizePath('/', { windows: true }), '/');
  assert.equal(normalizePath('a//b', { windows: false }), 'a/b');
  assert.equal(matchKey('C:\\Repos\\X', { windows: true }), 'c:/repos/x');
});

// ------------------------------------------------------------------ commands

test('parseSimple skips keywords, assignments and wrappers', () => {
  assert.deepEqual(parseSimple('FOO=1 BAR=2 git push').program, 'git');
  assert.equal(parseSimple('then git push').program, 'git');
  assert.equal(parseSimple('sudo -E env X=1 git push').program, 'git');
  assert.equal(parseSimple('npx --yes cdk deploy').program, 'cdk');
  assert.equal(parseSimple('/usr/bin/git.exe push').program, 'git');
  assert.equal(parseSimple('   '), null);
  assert.equal(baseName('C:\\x\\Git.EXE'), 'git');
});

test('matchVerb skips global options and supports alternatives', () => {
  assert.deepEqual(matchVerb('git -C x -c k=v --no-pager push origin', 'git push'), { rest: 'origin' });
  assert.equal(matchVerb('git push', 'git pull'), null);
  assert.deepEqual(matchVerb('terraform -chdir=x state rm a.b', 'tofu|terraform state rm|mv'), { rest: 'a.b' });
  assert.equal(matchVerb('terraform state list', 'tofu|terraform state rm|mv'), null);
  assert.deepEqual(matchVerb('mytool --opt val go now', 'mytool go', { valueOptions: ['--opt'] }), { rest: 'now' });
  assert.equal(matchVerb('mytool --opt val go', 'mytool go'), null, 'an unknown value option is read as the subcommand');
});

test('splitSimpleCommands splits on separators and keeps redirections inside', () => {
  assert.deepEqual(splitSimpleCommands('a && b || c; (d) | e\nf'), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(splitSimpleCommands('git branch 2>/dev/null'), ['git branch 2>/dev/null']);
});

test('GIT_PREFIX and the {{GIT}} placeholder', () => {
  const re = new RegExp(`${GIT_PREFIX}push`);
  for (const c of ['git push', 'git.exe push', 'git -C x push', 'git -c a=b --no-pager push']) assert.match(c, re, c);
  assert.doesNotMatch('digit push', re);
  assert.equal(expandPlaceholders('{{GIT}}x'), `${GIT_PREFIX}x`);
});

test('WRITE_VERB counts redirects and writers, not 2>&1 or arrows', () => {
  for (const c of ['echo x > f', 'echo x >> f', 'tee f', 'sed -i s/a/b/ f', 'Set-Content f x', 'cp a b', 'rm f', 'node -e "fs.writeFileSync(f)"']) {
    assert.match(c, WRITE_VERB, c);
  }
  for (const c of ['cat f 2>&1', 'cat f', 'ls -la', 'x => y', 'git status']) assert.doesNotMatch(c, WRITE_VERB, c);
});

test('commandDirs tracks cd, pushd, Set-Location and git -C, resolving relative targets', () => {
  const o = { env: { HOME: '/home/u' }, windows: false };
  assert.deepEqual(commandDirs('cd /a/b && git status', '/w', o), ['/w', '/a/b']);
  assert.deepEqual(commandDirs('cd sub && cd ../other', '/w/x', o), ['/w/x', '/w/x/sub', '/w/x/other']);
  assert.deepEqual(commandDirs('git -C ../m -c a=b status', '/w/x', o), ['/w/x', '/w/m']);
  assert.deepEqual(commandDirs('cd ~/proj', '/w', o), ['/w', '/home/u/proj']);
  assert.deepEqual(commandDirs('Set-Location -Path "D:\\repos\\x"', 'C:/w', { env: {}, windows: true }), ['C:/w', 'D:/repos/x']);
  assert.deepEqual(commandDirs('pushd /a', '/w', o), ['/w', '/a']);
  assert.deepEqual(commandDirs('echo hi', '/w', o), ['/w']);
});

// ------------------------------------------------------------------ aws-calls

test('cloudCalls skips global options that consume a value and finds service and verb', () => {
  const calls = cloudCalls('aws --profile p --region r --output json ec2 create-vpc --cidr 10.0.0.0/16', DEFAULT_POLICY);
  assert.deepEqual(calls, [{ service: 'ec2', verb: 'create-vpc', args: '--cidr 10.0.0.0/16' }]);
  assert.equal(cloudCalls('aws', DEFAULT_POLICY).length, 0);
  assert.equal(cloudCalls('aws.exe s3 ls; /bin/aws iam list-users', DEFAULT_POLICY).length, 2);
  assert.equal(cloudCalls('echo aws', DEFAULT_POLICY).length, 0);
});

test('checkCloudPolicy: infra mutation denied, operations allowed, specials honoured', () => {
  const call = (service, verb, args = '') => ({ service, verb, args });
  assert.ok(checkCloudPolicy([call('ec2', 'create-vpc')]));
  assert.equal(checkCloudPolicy([call('ec2', 'describe-vpcs')]), null);
  assert.equal(checkCloudPolicy([call('sqs', 'send-message')]), null);
  assert.ok(checkCloudPolicy([call('sqs', 'create-queue')]));
  assert.ok(checkCloudPolicy([call('s3', 'mb')]));
  assert.ok(checkCloudPolicy([call('cloudformation', 'update-stack')]));
  assert.ok(checkCloudPolicy([call('ecs', 'update-service', '--cluster c')]));
  assert.equal(checkCloudPolicy([call('ecs', 'update-service', '--force-new-deployment')]), null);
  assert.ok(checkCloudPolicy([call('ecs', 'update-service', '--force-new-deployment --desired-count 3')]));
  assert.equal(checkCloudPolicy([call('unknownsvc', 'delete-thing')]), null, 'a service outside the infra list is not judged');
});

test('a policy for another cloud is data only', () => {
  const policy = resolvePolicy({
    cli: 'gcloud',
    infraServices: ['compute'],
    allowedPairs: ['compute reset'],
    alwaysDeny: [],
    strictServices: [],
    conditionalAllow: [],
    mutatingVerbs: '^(?:create|delete|reset)(?:-|$)',
  });
  const run = (c) => checkCloudPolicy(cloudCalls(c, policy), policy);
  assert.ok(run('gcloud compute create vm1'));
  assert.equal(run('gcloud compute reset vm1'), null);
  assert.equal(run('gcloud compute list'), null);
  assert.equal(run('aws ec2 create-vpc'), null, 'the other cli is not this policy');
});

// ------------------------------------------------------------------ grants

test('parseWindow and parseSource validate loudly', () => {
  assert.deepEqual(parseWindow(), { kind: 'last-message' });
  assert.deepEqual(parseWindow('ttl:2h'), { kind: 'ttl', ms: 7_200_000 });
  assert.deepEqual(parseWindow('ttl:30m'), { kind: 'ttl', ms: 1_800_000 });
  assert.throws(() => parseWindow('forever'), /invalid grant window/);
  assert.throws(() => parseWindow('ttl:2'), /invalid grant window/);
  assert.deepEqual(parseSource(), { type: 'typed' });
  assert.deepEqual(parseSource('answer:table|schema=Approve as proposed'), { type: 'answer', question: 'table|schema', value: 'Approve as proposed' });
  assert.throws(() => parseSource('answer:nothing'), /invalid grant source/);
});

test('phraseMatches is negation aware in English and Portuguese', () => {
  const p = ['\\bcommit\\b'];
  assert.equal(phraseMatches('please commit', p), true);
  assert.equal(phraseMatches("don't commit", p), false);
  assert.equal(phraseMatches('do not please commit', p), false, 'two words between');
  assert.equal(phraseMatches('nunca faça commit', p), false);
  assert.equal(phraseMatches('sem commit por enquanto', p), false);
  assert.equal(phraseMatches('no. commit now', p), true, 'a sentence break ends the negation');
  assert.equal(phraseMatches("don't stop, commit", p), true, 'negation too far away');
  assert.equal(phraseMatches('do not commit. later: commit', p), true, 'a later, un-negated hit counts');
  assert.ok(DEFAULT_NEGATIONS.includes('não'));
});

test('grantSatisfied: windows, sources and alternatives', () => {
  const c = ctx({ lastUserText: 'push now', sessionTexts: ['commit please'], answers: [{ question: 'Approve table x?', value: 'Approve as proposed' }] });
  assert.equal(grantSatisfied({ window: 'last-message', phrase: ['push'] }, c), true);
  assert.equal(grantSatisfied({ window: 'none', phrase: ['push'] }, c), false);
  assert.equal(grantSatisfied({ window: 'session', phrase: ['commit'] }, c), true);
  assert.equal(grantSatisfied({ window: 'last-message', phrase: [] }, c), false);
  assert.equal(grantSatisfied({ window: 'ttl:2h', source: 'answer:table=Approve as proposed' }, c), true);
  assert.equal(grantSatisfied({ window: 'ttl:2h', source: 'answer:docs=Approve as proposed' }, c), false);
  assert.equal(grantSatisfied([{ window: 'none' }, { phrase: ['push'] }], c), true);
  assert.equal(grantSatisfied(undefined, c), false);
});

// ------------------------------------------------------------------ path specs

test('compilePathSpec: globs, directories, regexes, mentions', () => {
  const m = (spec, path) => pathMatches([spec], path);
  assert.equal(m('**/.claude/hooks/**', '/h/.claude/hooks/a/b.mjs'), true);
  assert.equal(m('**/.claude/hooks/**', '/h/.claude/hooksx/a.mjs'), false);
  assert.equal(m('**/trust-baseline*.json', 'C:\\r\\trust-baseline.eslint.json'), true);
  assert.equal(m('**/trust-baseline*.json', '/r/src/trust-baseline.json.bak'), false);
  assert.equal(m('re:/migrations?/.+\\.sql$', '/r/db/migrations/1.sql'), true);
  assert.equal(m('/abs/only/**', '/abs/only/x'), true);
  assert.equal(m('/abs/only/**', '/other/abs/only/x'), false);
  assert.equal(m('**', '/anything/at/all'), true);
  const { mention } = compilePathSpec('**/.claude/settings.json');
  assert.equal(mention.test('cat .claude/settings.json'), true);
  assert.equal(mention.test('cat x.claude/settings.json'), false);
  assert.equal(mention.test('cat .claude/settings.jsonl'), false);
});

// ------------------------------------------------------------------ packs and validation

const base = (extra) => ({ version: 1, ...extra });
const errorsOf = (raw) => {
  const r = resolveRules(raw);
  assert.equal(r.ok, false);
  return r.errors.join('\n');
};

test('resolveRules fails loud: unknown pack, parameter, key, version, failMode', () => {
  assert.match(errorsOf(base({ packs: ['nope'] })), /unknown pack "nope"/);
  assert.match(errorsOf(base({ packs: [{ name: 'git', params: { pushPhrasez: ['x'] } }] })), /unknown parameter "pushPhrasez"/);
  assert.match(errorsOf(base({ rulez: [] })), /unknown top-level key "rulez"/);
  assert.match(errorsOf({ version: 2 }), /version must be 1/);
  assert.match(errorsOf(base({ failMode: 'maybe' })), /failMode/);
  assert.match(errorsOf(base({ bypassEnv: 'not valid' })), /bypassEnv/);
  assert.match(errorsOf(base({ packs: 'core' })), /packs must be a list/);
});

test('packs with required parameters or no effect are refused', () => {
  assert.match(errorsOf(base({ packs: ['workspace'] })), /"mainCheckoutPaths" is required/);
  assert.match(errorsOf(base({ packs: ['agents'] })), /at least one of allowedModels, forbidTools/);
  assert.match(errorsOf(base({ packs: [{ name: 'workspace', params: { mainCheckoutPaths: ['/m'] } }, { name: 'text', params: { characters: [] } }] })), /produced no rules/);
});

test('project rule validation: id, message, kind, regexes, grants, scope, tools', () => {
  const bad = (rule) => validateRule(rule).join('\n');
  const ok = { id: 'x', message: 'Do the other thing instead.', match: { kind: 'shell-verb', verb: 'git push' } };
  assert.deepEqual(validateRule(ok), []);
  assert.match(bad({ ...ok, id: 'Bad Id' }), /kebab-case/);
  assert.match(bad({ ...ok, message: '' }), /message is required/);
  assert.match(bad({ ...ok, match: { kind: 'telepathy' } }), /match.kind must be one of/);
  assert.match(bad({ ...ok, match: { kind: 'shell-regex', pattern: '(' } }), /not a valid regex/);
  assert.match(bad({ ...ok, match: { kind: 'shell-verb' } }), /needs match.verb/);
  assert.match(bad({ ...ok, extra: 1 }), /unknown key "extra"/);
  assert.match(bad({ ...ok, grant: { window: 'soon', phrase: ['x'] } }), /invalid grant window/);
  assert.match(bad({ ...ok, grant: { window: 'session' } }), /non-empty phrase list/);
  assert.match(bad({ ...ok, grant: { phrase: ['('] } }), /not a valid regex/);
  assert.match(bad({ ...ok, grant: { source: 'answer:(=x' } }), /not a valid regex/);
  assert.match(bad({ ...ok, scope: { pathsMatch: ['('] } }), /not a valid regex/);
  assert.match(bad({ ...ok, scope: { other: [] } }), /scope must be/);
  assert.match(bad({ ...ok, tools: ['@everything'] }), /unknown tool group/);
  assert.match(bad({ ...ok, exemptIf: ['('] }), /not a valid regex/);
  assert.match(bad({ ...ok, match: { kind: 'custom', builtin: 'nope' } }), /unknown builtin/);
  assert.match(bad({ ...ok, match: { kind: 'custom' } }), /exactly one of/);
  assert.match(bad({ ...ok, match: { kind: 'path-write', paths: [] } }), /non-empty list/);
  assert.match(bad({ ...ok, match: { kind: 'agent-model' } }), /allowedModels/);
  assert.match(bad({ ...ok, match: { kind: 'text-growth', pattern: '(' } }), /not a valid regex/);
  assert.match(bad({ ...ok, match: { kind: 'tool-name', names: [] } }), /names/);
});

test('duplicate ids are refused; a project rule replaces the pack rule with the same id', () => {
  assert.match(errorsOf(base({ rules: [{ id: 'a', message: 'Use something else.', match: { kind: 'tool-name', names: ['X'] } }, { id: 'a', message: 'Use something else.', match: { kind: 'tool-name', names: ['Y'] } }] })), /duplicate rule id "a"/);
  const r = resolveRules(base({ packs: ['git'], rules: [{ id: 'git-stash', message: 'Never stash here.', match: { kind: 'shell-verb', verb: 'git stash' } }] }));
  assert.equal(r.ok, true);
  assert.equal(r.config.rules[0].id, 'git-stash');
  assert.equal(r.config.rules.filter((x) => x.id === 'git-stash').length, 1);
});

test('every shipped pack, with its parameters, yields valid rules that carry a message', () => {
  const params = {
    workspace: { mainCheckoutPaths: ['/m'], workspacePaths: ['/ws-'] },
    agents: { allowedModels: ['sonnet'], forbidTools: [{ name: 'Some Tool' }] },
    db: { adminPatterns: ['admin_user'], entityPaths: ['**/entities/**'] },
    git: { pushWrappers: ['push-repo\\.sh'] },
  };
  for (const name of Object.keys(PACKS)) {
    const r = resolveRules(base({ packs: [{ name, params: params[name] ?? {} }] }));
    assert.equal(r.ok, true, `${name}: ${r.ok ? '' : r.errors.join('; ')}`);
    assert.ok(r.config.rules.length > 0, name);
    for (const rule of r.config.rules) assert.ok(rule.message.length >= 10, `${name}/${rule.id}`);
  }
});

test('parseRulesText rejects non-objects and bad JSON', () => {
  assert.throws(() => parseRulesText('{nope'), /not valid JSON/);
  assert.throws(() => parseRulesText('[]'), /top level must be a JSON object/);
  assert.deepEqual(parseRulesText('{"version":1}'), { version: 1 });
});

test('protectedPaths of the file feed path-write rules through $protected', async () => {
  const config = cfg({
    protectedPaths: ['**/secrets/**'],
    rules: [{ id: 'protect-mine', message: 'Do not touch the protected files; ask the owner.', match: { kind: 'path-write', paths: ['$protected'] } }],
  });
  assert.equal(await verdict(config, { tool_name: 'Write', tool_input: { file_path: '/r/secrets/a', content: 'x' } }), 'protect-mine');
  assert.equal(await verdict(config, { tool_name: 'Write', tool_input: { file_path: '/r/src/a', content: 'x' } }), null);
});

// ------------------------------------------------------------------ custom kind and fail modes

function customProject(body) {
  const dir = tmp();
  put(dir, { 'guards/check.mjs': body });
  return dir;
}

const customRule = (extra = {}) => ({
  id: 'custom-check',
  message: 'The custom check refused this call; read its message.',
  match: { kind: 'custom', module: 'guards/check.mjs' },
  ...extra,
});

test('custom module: truthy denies (string becomes detail), falsy allows', async () => {
  const dir = customProject("export default (input) => (input.tool_input.command === 'boom' ? 'because boom' : null);");
  const config = cfg({ rules: [customRule()] }, { projectRoot: dir });
  const v = await evaluate(bash('boom'), ctx(), config);
  assert.equal(v.rule, 'custom-check');
  assert.match(v.reason, /because boom/);
  assert.equal(await evaluate(bash('fine'), ctx(), config), null);
});

test('custom module must exist and stay inside the project root', () => {
  const dir = tmp();
  assert.match(String(resolveRules(base({ rules: [customRule()] }), { projectRoot: dir }).errors), /does not exist/);
  assert.match(String(resolveRules(base({ rules: [customRule({ match: { kind: 'custom', module: '../escape.mjs' } })] }), { projectRoot: dir }).errors), /inside the project root/);
});

test('failMode: a critical rule fails closed, a normal one fails open, an explicit failMode wins', async () => {
  const dir = customProject("export default () => { throw new Error('module bug'); };");
  const run = async (raw) => evaluate(bash('x'), ctx(), cfg(raw, { projectRoot: dir }));
  const critical = await run({ rules: [customRule({ critical: true })] });
  assert.equal(critical.rule, 'custom-check');
  assert.match(critical.reason, /fails closed/);
  assert.equal(await run({ rules: [customRule()] }), null);
  assert.equal((await run({ failMode: 'closed', rules: [customRule()] })).rule, 'custom-check');
  assert.equal(await run({ failMode: 'open', rules: [customRule({ critical: true })] }), null);
  const warnings = [];
  await evaluate(bash('x'), ctx(), cfg({ rules: [customRule()] }, { projectRoot: dir }), { warn: (m) => warnings.push(m) });
  assert.match(warnings.join(), /internal error in rule custom-check/);
  assert.doesNotMatch(warnings.join(), /module bug.*module bug/);
});

test('a bypass name from the human environment skips only the rule that names it', async () => {
  const config = cfg({
    rules: [
      { id: 'a', bypass: 'one', message: 'Rule a says do something else.', match: { kind: 'shell-verb', verb: 'danger' } },
      { id: 'b', message: 'Rule b says do something else.', match: { kind: 'shell-verb', verb: 'danger' } },
    ],
  });
  assert.equal(await verdict(config, bash('danger'), ctx({ bypass: ['one'] })), 'b');
  assert.equal(await verdict(config, bash('danger'), ctx()), 'a');
});

test('exemptIf looks at the command text with quotes kept, not at heredoc bodies', async () => {
  const config = cfg({ rules: [{ id: 'x', message: 'Use the wrapper instead of raw danger.', match: { kind: 'shell-verb', verb: 'danger' }, exemptIf: ['wrapper\\.sh'] }] });
  assert.equal(await verdict(config, bash('wrapper.sh'), ctx()), null);
  assert.equal(await verdict(config, bash('wrapper.sh && danger'), ctx()), 'x', 'the wrapper is another command, not an exemption');
  assert.equal(await verdict(config, bash("danger\ncat <<'E'\nwrapper.sh\nE"), ctx()), 'x');
});

test('worked example from rule-schema.md: raw dev servers denied, sanctioned CLI exempt, phrase grant lifts', async () => {
  const config = cfg({ rules: [{
    id: 'dev-server-outside-platform',
    message: 'Start, stop and check local services with tools/svc.mjs, not raw dev server, tunnel or compose commands.',
    match: { kind: 'shell-regex', pattern: String.raw`\b(?:npm\s+(?:run\s+)?(?:start|dev)|ng\s+serve|ngrok\s+http|docker[\s-]+compose\s+up)\b` },
    exemptIf: [String.raw`tools/svc\.mjs`],
    grant: { window: 'last-message', source: 'typed', phrase: [String.raw`\b(?:intercom|rig|docker)\b`] },
  }] });
  assert.equal(await verdict(config, bash('npm run start'), ctx()), 'dev-server-outside-platform');
  assert.equal(await verdict(config, bash('docker compose up -d'), ctx()), 'dev-server-outside-platform');
  assert.equal(await verdict(config, bash('npm test'), ctx()), null);
  assert.equal(await verdict(config, bash('node tools/svc.mjs start backend'), ctx()), null);
  assert.equal(await verdict(config, bash('docker compose up -d'), ctx({ lastUserText: 'bring up the docker stack' })), null);
});
