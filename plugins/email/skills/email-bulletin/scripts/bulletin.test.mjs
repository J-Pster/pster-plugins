import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, collectRepo, groupOf, parseRepoArg, parseSubject, summarize } from './bulletin.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bulletin.mjs');
const SPARKLES = String.fromCodePoint(0x2728);
const SHIELD = `${String.fromCodePoint(0x1f6e1)}${String.fromCodePoint(0xfe0f)}`;

// ---- parseSubject
test('a plain conventional commit gives type, scope and text', () => {
  assert.deepEqual(parseSubject('fix(bids): let the vendor open its bid'), { type: 'fix', scope: 'bids', breaking: false, text: 'let the vendor open its bid', tickets: [] });
});

test('a ticket id and a gitmoji in front are stripped, in either order', () => {
  const a = parseSubject(`[BID-2314] ${SHIELD} security(auth): harden OTP limits`);
  assert.deepEqual([a.type, a.scope, a.text, a.tickets], ['security', 'auth', 'harden OTP limits', ['BID-2314']]);
  const b = parseSubject(`${SPARKLES} feat(backup): [BID-2309] streamline the card`);
  assert.deepEqual([b.type, b.scope, b.text], ['feat', 'backup', '[BID-2309] streamline the card']);
  assert.equal(parseSubject(':sparkles: feat: add a thing').type, 'feat');
});

test('a breaking mark and a missing scope are kept apart', () => {
  const c = parseSubject('feat!: drop the old route');
  assert.deepEqual([c.type, c.scope, c.breaking], ['feat', null, true]);
  assert.equal(groupOf(c), 'feat');
});

test('a subject that is not a conventional commit lands in "other" with its text intact', () => {
  const c = parseSubject('Merge the telemetry work');
  assert.deepEqual([c.type, c.text], ['other', 'Merge the telemetry work']);
});

// ---- parseRepoArg
test('a repo argument splits path and range only when the part after @ is a range', () => {
  assert.deepEqual(parseRepoArg('/r/backend@abc123..def456'), { dir: '/r/backend', name: 'backend', range: 'abc123..def456' });
  assert.deepEqual(parseRepoArg('/r/back@end'), { dir: '/r/back@end', name: 'back@end', range: null });
});

// ---- collectRepo against a real git repository
function repo(name, subjects) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bulletin-')), name);
  fs.mkdirSync(dir);
  const git = (...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  const shas = subjects.map((subject, i) => {
    fs.writeFileSync(path.join(dir, 'f.txt'), String(i));
    git('add', '-A'); git('commit', '-q', '-m', subject);
    return git('rev-parse', 'HEAD').stdout.trim();
  });
  return { dir, name, shas };
}

test('collect reads only the commits inside the range and marks the internal ones', () => {
  const r = repo('backend', ['chore: base', 'feat(vendor): new screen', 'chore(ci): pin actions', 'fix(bids): open the detail']);
  const commits = collectRepo({ dir: r.dir, name: r.name, range: `${r.shas[0]}..${r.shas[3]}` });
  assert.deepEqual(commits.map((c) => c.text).sort(), ['new screen', 'open the detail', 'pin actions']);
  assert.deepEqual(commits.filter((c) => c.internal).map((c) => c.text), ['pin actions']);
});

test('collect refuses a repo with neither a range nor --since', () => {
  assert.throws(() => collectRepo({ dir: '/nowhere', name: 'x', range: null }, {}), /give a range/);
});

// ---- checkPlan
const commit = (repoName, sha, subject) => {
  const parsed = parseSubject(subject);
  return { repo: repoName, sha, date: '2026-01-01T00:00:00Z', subject, ...parsed, internal: ['chore', 'ci', 'test', 'docs', 'style', 'build', 'refactor'].includes(parsed.type) };
};
const inventory = {
  since: null,
  repos: [{ name: 'backend', range: 'a..b' }, { name: 'mobile', range: 'c..d' }],
  commits: [
    commit('backend', 'aaaaaaa1111', 'fix(bids): open the detail'),
    commit('backend', 'bbbbbbb2222', 'security(auth): harden OTP'),
    commit('backend', 'ccccccc3333', 'chore(seed): local seed'),
    commit('mobile', 'ddddddd4444', 'feat(vendor): parity'),
  ],
};

test('a plan that places every commit passes', () => {
  const r = checkPlan(inventory, {
    items: [{ title: 'Vendor', covers: ['mobile:feat(vendor)', 'backend:aaaaaaa'] }, { title: 'Security', covers: ['backend:security'] }],
    left_out: [{ reason: 'local tooling', covers: ['*:internal'] }],
  });
  assert.deepEqual([r.uncovered.length, r.problems.length], [0, 0]);
  assert.deepEqual(r.coverage.map((c) => c.count), [2, 1, 1]);
});

test('a shipped commit in no topic and no left_out entry is reported', () => {
  const r = checkPlan(inventory, { items: [{ title: 'Vendor', covers: ['mobile:feat(vendor)'] }], left_out: [{ reason: 'tooling', covers: ['*:internal'] }] });
  assert.deepEqual(r.uncovered.map((c) => c.sha), ['aaaaaaa1111', 'bbbbbbb2222']);
});

test('the internal selector never swallows a commit a reader would see', () => {
  const r = checkPlan(inventory, { items: [], left_out: [{ reason: 'tooling', covers: ['*:internal'] }] });
  assert.equal(r.uncovered.length, 3);
});

test('a selector that matches nothing, a repo that does not own the commit and a missing reason are problems', () => {
  const r = checkPlan(inventory, {
    items: [{ title: 'Vendor', covers: ['mobile:feat(vendor)', 'mobile:aaaaaaa', 'backend:feat(typo)'] }],
    left_out: [{ covers: ['*:internal'] }],
  });
  assert.equal(r.problems.length, 3);
  assert.match(r.problems.join('\n'), /mobile:aaaaaaa/);
  assert.match(r.problems.join('\n'), /no reason/);
});

test('a malformed selector throws instead of silently matching nothing', () => {
  assert.throws(() => checkPlan(inventory, { items: [{ title: 'x', covers: ['feat(vendor)'] }] }), /must be "<repo>:<what>"/);
});

// ---- summarize and the CLI
test('the summary groups by type and scope and flags internal groups', () => {
  const text = summarize(inventory);
  assert.match(text, /backend \(a\.\.b\): 3 commits, 1 internal/);
  assert.match(text, /chore\(seed\) {2}x1 {2}\[internal\]/);
});

test('the CLI writes the inventory, then check exits 3 until the plan is complete and 0 after', () => {
  const r = repo('app', ['chore: base', 'feat(a): one', 'fix(b): two']);
  const out = path.join(path.dirname(r.dir), 'inventory.json');
  const plan = path.join(path.dirname(r.dir), 'plan.json');
  const collect = spawnSync('node', [CLI, 'collect', '--repo', `${r.dir}@${r.shas[0]}..${r.shas[2]}`, '--out', out], { encoding: 'utf8' });
  assert.equal(collect.status, 0, collect.stderr);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).commits.length, 2);
  fs.writeFileSync(plan, JSON.stringify({ items: [{ title: 'One', covers: ['app:feat(a)'] }] }));
  const failing = spawnSync('node', [CLI, 'check', out, plan], { encoding: 'utf8' });
  assert.equal(failing.status, 3);
  assert.match(failing.stdout, /UNCOVERED app .* fix\(b\): two/);
  fs.writeFileSync(plan, JSON.stringify({ items: [{ title: 'One', covers: ['app:feat(a)', 'app:fix'] }] }));
  const passing = spawnSync('node', [CLI, 'check', out, plan], { encoding: 'utf8' });
  assert.equal(passing.status, 0, passing.stdout);
  assert.match(passing.stdout, /PASS: 2 shipped commits/);
});

test('the CLI exits 2 on a usage error', () => {
  assert.equal(spawnSync('node', [CLI, 'collect'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync('node', [CLI, 'nope'], { encoding: 'utf8' }).status, 2);
});
