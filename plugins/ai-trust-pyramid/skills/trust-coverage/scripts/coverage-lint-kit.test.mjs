import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildReport, rulesDocStatus } from './coverage.mjs';
import { findBaselines } from './baseline-history.mjs';
import { detectLayout } from '../../ratchet-gate/scripts/layout.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'coverage.mjs');
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (root, rel, content) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
};

const BASELINE = { enabledRules: ['acme/a', 'acme/b'], violations: { 'src/x.ts': { 'acme/a': 3 }, 'src/y.ts': { 'acme/a': 2, 'acme/b': 4 } } };
const DOC_SCRIPTS = {
  current: "console.log('OK lint-rules-doc: docs/trust-rules.md is current.');",
  stale: "console.error('FAIL docs/trust-rules.md is out of date.'); process.exit(1);",
  broken: "console.error('lint-kit: bad catalog'); process.exit(2);",
};

/** A fully wired repo on the lint-kit layout; `doc` picks the vendored rules-doc.mjs behaviour (or none). */
function lintKitRepo(root, name, { doc, version = 'v1.19.1' } = {}) {
  const repo = path.join(root, name);
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q');
  put(repo, 'lint-kit.config.json', { adapter: 'oxlint' });
  put(repo, 'lint-baseline.json', BASELINE);
  put(repo, 'tools/lint-kit/VERSION.json', { tag: version, commit: 'abc123', sha256: 'f'.repeat(64) });
  put(repo, 'tools/lint-kit/src/ratchet.mjs', '// ratchet\n');
  if (doc) put(repo, 'tools/lint-kit/src/rules-doc.mjs', DOC_SCRIPTS[doc]);
  put(repo, '.husky/pre-commit', '#!/bin/sh\nnode tools/lint-kit/src/ratchet.mjs --mode=pre-commit\n');
  put(repo, '.husky/pre-push', '#!/bin/sh\nnpm run lint\n');
  put(repo, '.husky/commit-msg', '#!/bin/sh\nnode tools/lint-kit/src/commit-msg-guard.mjs "$1"\n');
  put(repo, 'package.json', { scripts: { lint: 'node tools/lint-kit/src/ratchet.mjs --mode=check' } });
  put(repo, '.github/workflows/ci.yml', 'name: ci\non:\n  push:\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run lint\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

const tmp = () => mkdtempSync(path.join(tmpdir(), 'cov-lint-kit-'));

test('a lint-kit repo is covered: layout, tag version, baselines, hooks and CI read, integrity delegated to the kit coverage', () => {
  const root = tmp();
  try {
    lintKitRepo(root, 'api', { doc: 'current' });
    const report = buildReport({ root });
    const [repo] = report.repos;
    assert.equal(repo.covered, true);
    assert.equal(repo.layout, 'lint-kit');
    assert.equal(repo.version, '1.19.1');
    assert.equal(repo.integrity, 'NOT CHECKED HERE');
    assert.match(repo.integrityDetail, /coverage\.mjs/);
    assert.equal(repo.hooks['pre-push'].wired, true, 'hook reaches the kit through npm run lint');
    assert.equal(repo.commitMsg.wired, true);
    assert.equal(repo.ciLint.present, true);
    assert.equal(repo.enabledRules, 2);
    assert.equal(repo.frozenTotal, 9);
    assert.deepEqual(repo.problems, []);
    assert.ok(repo.warnings.some((warning) => /anchor the vendored copy/.test(warning)));
    assert.equal(repo.rulesDoc.status, 'current');
    assert.equal(report.exit, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the rules doc status comes from the vendored rules-doc.mjs --check: absent is not available, stale warns, broken is a problem', () => {
  const root = tmp();
  try {
    const none = lintKitRepo(root, 'none');
    assert.deepEqual(rulesDocStatus(none, detectLayout(none)), { status: 'not available', detail: 'no tools/lint-kit/src/rules-doc.mjs in the vendored kit' });
    const stale = lintKitRepo(root, 'stale', { doc: 'stale' });
    const staleStatus = rulesDocStatus(stale, detectLayout(stale));
    assert.equal(staleStatus.status, 'needs regeneration');
    assert.match(staleStatus.detail, /out of date\. Fix: node tools\/lint-kit\/src\/rules-doc\.mjs --write/);
    lintKitRepo(root, 'broken', { doc: 'broken' });
    const report = buildReport({ root });
    const byName = Object.fromEntries(report.repos.map((repo) => [repo.name, repo]));
    assert.equal(byName.none.rulesDoc.status, 'not available');
    assert.equal(byName.none.problems.length, 0, 'absence is not an error');
    assert.equal(byName.stale.problems.length, 0);
    assert.ok(byName.stale.warnings.some((warning) => /rules doc: /.test(warning)));
    assert.equal(byName.broken.rulesDoc.status, 'error');
    assert.ok(byName.broken.problems.some((problem) => /rules doc check failed/.test(problem)));
    assert.equal(report.exit, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a repo with files of both layouts is reported as a problem, not guessed, and the CLI exits 1 naming it', () => {
  const root = tmp();
  try {
    const repo = lintKitRepo(root, 'half-migrated', { doc: 'current' });
    put(repo, 'trust-kit.config.json', { adapter: 'pattern' });
    const result = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /COVERAGE FAIL half-migrated: gate layout: .*two layouts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('version skew is computed inside one layout: a lint-kit tag is never compared with a trust-kit version', () => {
  const root = tmp();
  try {
    lintKitRepo(root, 'a', { doc: 'current', version: 'v1.19.1' });
    lintKitRepo(root, 'b', { doc: 'current', version: 'v1.18.1' });
    const report = buildReport({ root, maxSkew: 0 });
    const byName = Object.fromEntries(report.repos.map((repo) => [repo.name, repo]));
    assert.equal(byName.a.skew, 0);
    assert.equal(byName.b.skew, 1);
    assert.ok(byName.b.warnings.some((warning) => /version skew 1 behind 1\.19\.1/.test(warning)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('baseline history finds lint-baseline files, and a repo with both layouts is a HistoryError', () => {
  const root = tmp();
  try {
    const repo = lintKitRepo(root, 'api');
    put(repo, 'lint-baseline.text.json', BASELINE);
    assert.deepEqual(findBaselines(repo), ['lint-baseline.json', 'lint-baseline.text.json']);
    put(repo, 'trust-baseline.json', BASELINE);
    assert.throws(() => findBaselines(repo), /two layouts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
