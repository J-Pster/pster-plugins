import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseRuleTable, referenceTokens, run } from './rule-table-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rule-table-check.mjs');
const HEADER = '| Rule | Source | Level | Enforcement | Status | Reason if prose |\n|---|---|---|---|---|---|\n';

function repo(table, extraFiles = {}, preamble = '# Project\n\nKeep it small.\n\n') {
  const root = mkdtempSync(path.join(tmpdir(), 'rule-table-'));
  const files = {
    'CLAUDE.md': `${preamble}## Rule table\n\n${HEADER}${table}\n## Other\n\nText.\n`,
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .', 'check:money': 'node x.mjs' } }),
    'tools/guard.mjs': 'export const ruleId = "no-raw-cents";\n',
    '.trust-pyramid/agent-guard.rules.json': '{"rules":[{"id":"git-push"}]}\n',
    'tests/gateway-contract.spec.ts': 'export {};\n',
    ...extraFiles,
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('parseRuleTable reads rows by header name and skips placeholders', () => {
  const parsed = parseRuleTable(`## Rule table\n\n${HEADER}| Never push | CLAUDE.md:1 | L2 | \`git-push\` | enforced | - |\n| {{RULE}} | {{S}} | {{L}} | {{E}} | {{ST}} | {{R}} |\n`);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].status, 'enforced');
  assert.equal(parsed.rows[0].enforcement, '`git-push`');
  assert.equal(parseRuleTable('# nothing here\n'), undefined);
});

test('referenceTokens: backticks win, plain cell is one token, dash is none', () => {
  assert.deepEqual(referenceTokens('lint rule `a` plus `b()`'), { tokens: ['a', 'b()'], explicit: true });
  assert.deepEqual(referenceTokens('tools/guard.mjs'), { tokens: ['tools/guard.mjs'], explicit: false });
  assert.deepEqual(referenceTokens('-'), { tokens: [], explicit: false });
});

test('a sound table passes: file, script, rule id, agent-guard id, test basename, prose-by-design with reason', () => {
  const { root, cleanup } = repo([
    '| Never push unless asked | CLAUDE.md:1 | L2 | agent-guard rule `git-push` | enforced | - |',
    '| Money is cents | CLAUDE.md:2 | L2 | `no-raw-cents` | enforced | - |',
    '| Run lint | CLAUDE.md:3 | L2 | `npm run lint` and `tools/guard.mjs` | enforced | - |',
    '| Public routes are open | docs:1 | L3 | `gateway-contract.spec` | enforced | - |',
    '| Name things by domain | CLAUDE.md:4 | L4 | - | prose-by-design | Taste, no observable signature |',
    '| Add a regression test | CONTRIBUTING.md:5 | L3 | - | none | plan step 6 |',
    '| Validate input | CLAUDE.md:7 | L2 | covers controllers, not queue handlers | partial | - |',
    '',
  ].join('\n'));
  try {
    const outcome = run({ root });
    assert.equal(outcome.exitCode, 0, JSON.stringify(outcome.result?.problems));
    assert.equal(outcome.result.debt.length, 2);
    assert.deepEqual(outcome.result.problems, []);
  } finally {
    cleanup();
  }
});

test('failure path: dangling enforcement, missing script, missing reason, unknown status, empty enforced cell exit 1', () => {
  const { root, cleanup } = repo([
    '| A | s | L2 | `tools/missing.mjs` | enforced | - |',
    '| B | s | L2 | `npm run nope` | enforced | - |',
    '| C | s | L4 | - | prose-by-design | - |',
    '| D | s | L2 | x | maybe | - |',
    '| E | s | L2 | - | enforced | - |',
    '| F | s | L2 | - | partial | - |',
    '',
  ].join('\n'));
  try {
    const outcome = run({ root });
    assert.equal(outcome.exitCode, 1);
    const text = outcome.result.problems.join('\n');
    assert.match(text, /dangling enforcement `tools\/missing\.mjs`/);
    assert.match(text, /dangling enforcement `npm run nope`/);
    assert.match(text, /needs a reason/);
    assert.match(text, /unknown status "maybe"/);
    assert.match(text, /enforced row names no enforcement/);
    assert.match(text, /must state the exact gap/);
  } finally {
    cleanup();
  }
});

test('warns on duplicate prose for an enforced rule and on a file over 200 lines', () => {
  const long = `${'filler line\n'.repeat(210)}`;
  const { root, cleanup } = repo(
    '| Never push to the main branch unless asked | CLAUDE.md:1 | L2 | `git-push` | enforced | - |\n',
    {},
    `# Project\n\nNever push to the main branch unless asked by the user.\n${long}`,
  );
  try {
    const outcome = run({ root });
    assert.equal(outcome.exitCode, 0);
    assert.ok(outcome.result.warnings.some((w) => /duplicate prose/.test(w)));
    assert.ok(outcome.result.warnings.some((w) => /over 200/.test(w)));
  } finally {
    cleanup();
  }
});

test('setup errors exit 2: no file, no table, no rows, bad root', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'rule-table-empty-'));
  try {
    assert.equal(run({ root: empty }).exitCode, 2);
    writeFileSync(path.join(empty, 'CLAUDE.md'), '# No table\n');
    assert.match(run({ root: empty }).error, /no "## Rule table"/);
    writeFileSync(path.join(empty, 'CLAUDE.md'), `## Rule table\n\n${HEADER}`);
    assert.match(run({ root: empty }).error, /no rows/);
    assert.equal(run({ root: path.join(empty, 'nope') }).exitCode, 2);
    const cli = spawnSync(process.execPath, [SCRIPT, '--root', empty], { encoding: 'utf8' });
    assert.equal(cli.status, 2);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('CLI exit codes and JSON', () => {
  const { root, cleanup } = repo('| A | s | L2 | `tools/missing.mjs` | enforced | - |\n');
  try {
    const bad = spawnSync(process.execPath, [SCRIPT, '--root', root, '--json'], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /PROBLEM/);
    assert.equal(JSON.parse(bad.stdout).rows.length, 1);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8' }).status, 0);
    assert.equal(spawnSync(process.execPath, [SCRIPT, '--zzz'], { encoding: 'utf8' }).status, 2);
  } finally {
    cleanup();
  }
});
