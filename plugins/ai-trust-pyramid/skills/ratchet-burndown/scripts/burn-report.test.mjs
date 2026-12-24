import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { buildReport, likeForLike, moduleOf, parseChurn, perRuleDelta, sumByRule } from './lib/burn-report-data.mjs';
import { gatedRepo } from './lib/fixture-repo.mjs';

const baseline = {
  enabledRules: ['r/safe', 'r/hand'],
  violations: {
    'src/chat/a.ts': { 'r/safe': 5 },
    'src/chat/b.ts': { 'r/safe': 2, 'r/hand': 1 },
    'src/pay/c.ts': { 'r/hand': 30 },
    'src/pay/d.ts': { 'r/safe': 1 },
    'top.ts': { 'r/hand': 1 },
  },
};

test('moduleOf groups by the folder under a module root, falls back to the first segment, and flags files outside', () => {
  assert.equal(moduleOf('src/chat/a.ts', ['src']), 'src/chat');
  assert.equal(moduleOf('src/index.ts', ['src']), 'src');
  assert.equal(moduleOf('lib/x.ts', ['src']), '(other)');
  assert.equal(moduleOf('src/chat/a.ts', null), 'src');
  assert.equal(moduleOf('top.ts', null), '(root)');
  assert.equal(moduleOf('src/modules/chat/a.ts', ['src', 'src/modules']), 'src/modules/chat');
});

test('buildReport ranks modules by safe-fix yield, then total, and finds the safe-fix pool', () => {
  const report = buildReport({ baseline, safeFixRules: ['r/safe'], moduleRoots: ['src'], churn: new Map([['src/pay/c.ts', 9], ['src/chat/a.ts', 1]]) });
  assert.equal(report.total, 40);
  assert.deepEqual(report.modules.map((row) => row.module), ['src/chat', 'src/pay', '(other)']);
  const chat = report.modules[0];
  assert.equal(chat.safeFixViolations, 7);
  assert.equal(chat.safeFixFiles, 1, 'a.ts has only allowlisted rules, b.ts also has a hand rule');
  assert.equal(chat.churn, 1);
  assert.equal(report.modules[1].churn, 9);
  assert.deepEqual(report.safeFixPool.files, ['src/chat/a.ts', 'src/pay/d.ts']);
  assert.equal(report.safeFixPool.violations, 6);
  assert.equal(report.rules[0].rule, 'r/hand');
  assert.equal(report.topFiles[0].file, 'src/pay/c.ts');
});

test('an empty allowlist yields an empty pool, never a crash', () => {
  const report = buildReport({ baseline, safeFixRules: [] });
  assert.equal(report.safeFixPool.violations, 0);
  assert.equal(report.modules.length > 0, true);
});

test('likeForLike compares over the intersection of enabled rules and reports widening separately', () => {
  const older = { enabledRules: ['r/a'], violations: { 'x.ts': { 'r/a': 10 } } };
  const newer = { enabledRules: ['r/a', 'r/new'], violations: { 'x.ts': { 'r/a': 7 }, 'y.ts': { 'r/new': 500 } } };
  const trend = likeForLike(older, newer);
  assert.equal(trend.before, 10);
  assert.equal(trend.after, 7);
  assert.equal(trend.delta, -3);
  assert.equal(trend.rawAfter, 507);
  assert.deepEqual(trend.widening, { rules: ['r/new'], violations: 500 });
  const dropped = likeForLike(newer, older);
  assert.deepEqual(dropped.removedRules, ['r/new']);
});

test('perRuleDelta and sumByRule are exact', () => {
  assert.deepEqual(sumByRule(baseline.violations), { 'r/safe': 8, 'r/hand': 32 });
  const delta = perRuleDelta({ 'a.ts': { 'r/x': 3 } }, { 'a.ts': { 'r/x': 1 }, 'b.ts': { 'r/y': 2 } });
  assert.deepEqual(delta, [{ rule: 'r/x', before: 3, after: 1, delta: -2 }, { rule: 'r/y', before: 0, after: 2, delta: 2 }]);
});

test('parseChurn counts commits per file and ignores blank lines', () => {
  const churn = parseChurn('a.ts\nb.ts\n\na.ts\r\nc\\d.ts\n');
  assert.equal(churn.get('a.ts'), 2);
  assert.equal(churn.get('c/d.ts'), 1);
});

test('the CLI prints the report, emits JSON, and a trend against HEAD', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  const text = repo.script('burn-report.mjs');
  assert.equal(text.status, 0, text.out);
  assert.match(text.stdout, /Frozen debt: 5 violations across 2 rules/);
  assert.match(text.stdout, /Safe-fix pool: 3 violations in 2 files/);
  assert.match(text.stdout, /Next:/);
  const json = JSON.parse(repo.script('burn-report.mjs', ['--json', '--since=HEAD']).stdout);
  assert.equal(json.total, 5);
  assert.equal(json.trend.delta, 0);
  assert.equal(json.modules[0].module, 'src');
});

test('the report is read-only: it never changes the tree', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  repo.script('burn-report.mjs');
  assert.equal(repo.git('status', '--porcelain'), '');
});

test('failure paths exit 2: missing baseline, unknown revision, bad option, bad number', (t) => {
  const repo = gatedRepo();
  t.after(repo.cleanup);
  const revision = repo.script('burn-report.mjs', ['--since=nope-nope']);
  assert.equal(revision.status, 2);
  assert.match(revision.out, /cannot read trust-baseline\.json at revision/);
  assert.equal(repo.script('burn-report.mjs', ['--top=zero']).status, 2);
  assert.equal(repo.script('burn-report.mjs', ['--nope']).status, 2);
  rmSync(path.join(repo.dir, 'trust-baseline.json'));
  const missing = repo.script('burn-report.mjs');
  assert.equal(missing.status, 2, missing.out);
});
