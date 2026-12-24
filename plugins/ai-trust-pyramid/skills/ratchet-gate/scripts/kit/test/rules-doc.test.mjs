import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { describeRulesDocProblem, evaluateRulesDoc, regenerateCommand, renderRulesDoc } from '../lib/rules-doc.mjs';
import { gatedRepo, makeRepo, violations } from './helpers.mjs';

const DOC = 'docs/trust-rules.md';
const gated = (t, options) => {
  const repo = gatedRepo(options);
  t.after(repo.cleanup);
  return repo;
};
const base = () => ({ files: { 'src/a.ts': violations('r/a', 3), 'src/b.ts': 'clean\n' } });

test('update writes the doc: gate summary, one section per config, rows sorted by id with the frozen total', (t) => {
  const repo = gated(t, base());
  const doc = repo.read(DOC);
  assert.match(doc, /^<!-- GENERATED FILE: do not edit by hand\. Regenerate with `node tools\/trust-kit\/rules-doc\.mjs --write`\. -->/);
  assert.match(doc, /Kit version: \d+\.\d+\.\d+/);
  assert.match(doc, /\| \.\/fake-adapter\.mjs \| `trust-kit\.config\.json` \| `trust-baseline\.json` \| 3 \| 3 \|/);
  assert.match(doc, /\| Rule \| What it flags \| Why \| Ticket \| Level \| Frozen \|/);
  const ids = [...doc.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
  assert.deepEqual(ids, ['disable-directive', 'r/a', 'r/b']);
  assert.match(doc, /\| `r\/a` \| Fixture rule r\/a\. \| Test fixture\. \|  \| L2 \| 3 \|/);
  assert.ok(!doc.includes(String.fromCharCode(0x2014)));
});

test('the doc is deterministic: a second write changes nothing and check passes in every mode', (t) => {
  const repo = gated(t, base());
  const before = repo.read(DOC);
  assert.equal(repo.run('rules-doc.mjs', ['--write']).status, 0);
  assert.equal(repo.read(DOC), before);
  for (const mode of ['check', 'pre-push']) assert.equal(repo.ratchet(mode).status, 0, mode);
});

test('check fails with the regenerate command when the doc is missing or stale, and write repairs it', (t) => {
  const repo = gated(t, base());
  repo.remove(DOC);
  const missing = repo.ratchet('check');
  assert.equal(missing.status, 1, missing.out);
  assert.match(missing.stderr, /docs\/trust-rules\.md does not exist/);
  assert.match(missing.stderr, /node tools\/trust-kit\/rules-doc\.mjs --write/);
  assert.equal(repo.run('rules-doc.mjs', ['--check']).status, 1);
  repo.write(DOC, `${repo.read('trust-rules.catalog.json')}\n`);
  assert.match(repo.run('rules-doc.mjs', ['--check']).stderr, /is out of date/);
  assert.equal(repo.ratchet('pre-push').status, 1);
  assert.equal(repo.run('rules-doc.mjs', ['--write']).status, 0);
  assert.equal(repo.ratchet('check').status, 0);
});

test('an enabled rule with no catalog entry fails with the id and where to add it; nothing is written', (t) => {
  const repo = fresh(t);
  const result = repo.ratchet('update');
  assert.equal(result.status, 1, result.out);
  assert.match(result.stderr, /2 enabled rules have no catalog entry/);
  assert.match(result.stderr, /r\/a {2}\(enabled in trust-kit\.config\.json\)/);
  assert.match(result.stderr, /Add one entry per id to trust-rules\.catalog\.json/);
  assert.equal(existsSync(`${repo.dir}/${DOC}`), false);
  const check = repo.run('rules-doc.mjs', ['--check']);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /r\/b/);
});

function fresh(t) {
  const repo = makeRepo(base());
  t.after(repo.cleanup);
  repo.remove('trust-rules.catalog.json');
  return repo;
}

test('a bad catalog, a bad config or no gate config exits 2 and names the problem', (t) => {
  const repo = gated(t, base());
  repo.write('trust-rules.catalog.json', '{ "version": 1, "rules": [ { "id": "r/a" } ] }');
  const bad = repo.run('rules-doc.mjs', ['--check']);
  assert.equal(bad.status, 2, bad.out);
  assert.match(bad.stderr, /trust-rules\.catalog\.json/);
  const usage = repo.run('rules-doc.mjs', []);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /exactly one of --write or --check/);
  const empty = makeRepo();
  t.after(empty.cleanup);
  empty.remove(empty.configName);
  const noConfig = empty.run('rules-doc.mjs', ['--check']);
  assert.equal(noConfig.status, 2);
  assert.match(noConfig.stderr, /no gate config/);
});

test('the repo catalog overrides a kit reason and ticket, and pipes and newlines in text are escaped', async (t) => {
  const repo = gated(t, base());
  repo.write('trust-rules.catalog.json', JSON.stringify({
    version: 1,
    rules: [
      { id: 'r/a', summary: 'Flags a | b.', reason: 'Line one.\nLine two.', ticket: 'ABC-42', level: 'L1', docs: 'https://example.test/r-a' },
      { id: 'r/b', summary: 'Flags b.', reason: 'Because b.', level: 'L2' },
      { id: 'disable-directive', reason: 'Local reason for suppressions.', ticket: 'ABC-1' },
    ],
  }));
  const { text } = await renderRulesDoc(repo.dir);
  assert.match(text, /\| `r\/a` \| Flags a \\\| b\. \(\[docs\]\(https:\/\/example\.test\/r-a\)\) \| Line one\.<br>Line two\. \| ABC-42 \| L1 \| 3 \|/);
  assert.match(text, /\| `disable-directive` \| A suppression comment[^|]*\| Local reason for suppressions\. \| ABC-1 \| L2 \| 0 \|/);
});

test('the comment above a kit rule key in a JSONC linter config becomes its reason and ticket; a rule the repo catalog defines keeps its own reason', async (t) => {
  const oxlintrc = ['{', '  "rules": {', '    // Money is integer cents. ABC-3001.', '    "text/no-em-dash": "error",', '    // Ignored: the repo catalog defines r/a with its own reason.', '    "r/a": "error"', '  }', '}', ''].join('\n');
  const repo = makeRepo({
    files: { 'src/a.ts': 'clean\n', '.oxlintrc.json': oxlintrc },
    config: { adapter: 'oxlint', oxlintConfig: '.oxlintrc.json' },
  });
  t.after(repo.cleanup);
  repo.write('trust-baseline.json', `${JSON.stringify({ version: 1, enabledRules: ['r/a', 'text/no-em-dash'], violations: {} })}\n`);
  const { text, gates } = await renderRulesDoc(repo.dir);
  assert.equal(gates[0].adapter, 'oxlint');
  assert.match(text, /\| `text\/no-em-dash` \| An em dash[^|]*\| Money is integer cents\. ABC-3001\. \| ABC-3001 \| L2 \| 0 \|/);
  assert.match(text, /\| `r\/a` \| Fixture rule r\/a\. \| Test fixture\. \|  \| L2 \| 0 \|/);
});

test('several gate configs get one section each and one summary row each; a missing baseline is listed, not hidden', async (t) => {
  const repo = gated(t, base());
  repo.write('trust-kit.second.config.json', JSON.stringify({ adapter: './fake-adapter.mjs', roots: ['src'], extensions: ['.ts'], baseline: 'trust-baseline.second.json' }));
  const { text, gates } = await renderRulesDoc(repo.dir);
  assert.deepEqual(gates.map((gate) => gate.configFile), ['trust-kit.config.json', 'trust-kit.second.config.json']);
  assert.match(text, /\| `trust-baseline\.second\.json` \(missing\) \| 0 \| 0 \|/);
  assert.match(text, /## trust-kit\.second\.config\.json /);
  assert.match(text, /\(missing: run the ratchet update mode\)/);
});

test('pre-commit regenerates and stages the doc when it shrinks the baseline, and only checks it otherwise', (t) => {
  const repo = gated(t, base());
  repo.write('src/a.ts', violations('r/a', 1));
  repo.stage('src/a.ts');
  const shrink = repo.ratchet('pre-commit');
  assert.equal(shrink.status, 0, shrink.out);
  assert.match(repo.read(DOC), /\| `r\/a` \|[^\n]*\| 1 \|$/m);
  assert.match(repo.git('diff', '--cached', '--name-only'), /docs\/trust-rules\.md/);
  repo.commit('shrunk');
  repo.write(DOC, `${repo.read(DOC)}\nhand edit\n`);
  repo.write('src/b.ts', 'still clean\n');
  repo.stage('src/b.ts');
  const stale = repo.ratchet('pre-commit');
  assert.equal(stale.status, 1, stale.out);
  assert.match(stale.stderr, /is out of date/);
});

test('--json reports the doc status, and a config outside the standard names skips the doc gate', (t) => {
  const repo = gated(t, base());
  const result = JSON.parse(repo.ratchet('check', ['--json']).stdout);
  assert.equal(result.rulesDoc.status, 'current');
  const custom = makeRepo({ ...base(), configName: 'custom-gate.json' });
  t.after(custom.cleanup);
  custom.remove('trust-rules.catalog.json');
  assert.equal(custom.ratchet('update').status, 0, 'a non-standard config name is not part of the doc');
  assert.equal(existsSync(`${custom.dir}/${DOC}`), false);
});

test('evaluateRulesDoc statuses and the regenerate command follow the kit directory of the repo', async (t) => {
  const repo = gated(t, base());
  assert.equal((await evaluateRulesDoc(repo.dir)).status, 'current');
  repo.remove(DOC);
  assert.equal((await evaluateRulesDoc(repo.dir)).status, 'missing');
  assert.equal((await evaluateRulesDoc(repo.dir, { write: true })).status, 'written');
  repo.write('.trust-pyramid/config.json', JSON.stringify({ kitDir: 'vendor/gate/' }));
  assert.equal(regenerateCommand(repo.dir), 'node vendor/gate/rules-doc.mjs --write');
  assert.deepEqual(describeRulesDocProblem({ status: 'current', missing: [] }, repo.dir), []);
  repo.write('.trust-pyramid/config.json', '{ nope');
  assert.throws(() => regenerateCommand(repo.dir), /not valid JSON/);
});
