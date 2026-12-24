import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildReport, hashFiles, readDirFiles, skewOf } from './coverage.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'coverage.mjs');
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (root, rel, content) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content);
};
const tmp = (prefix) => mkdtempSync(path.join(tmpdir(), prefix));

/** A kit source directory (working-tree layout: ratchet.mjs at its root). */
function makeKit(version, body = 'export const v = 1;\n') {
  const dir = tmp('cov-kit-');
  put(dir, 'ratchet.mjs', `// ratchet ${body}`);
  put(dir, 'commit-msg-guard.mjs', '// guard\n');
  put(dir, 'lib/util.mjs', body);
  put(dir, 'kit.json', JSON.stringify({ kitVersion: version }));
  put(dir, 'test/kit.test.mjs', '// source only\n');
  return dir;
}

function vendor(repo, kitDir, version, { tamper = false, selfAttest = true, crlf = false } = {}) {
  const files = readDirFiles(kitDir, { skipTopDirs: ['test'] });
  const sha256 = hashFiles(files);
  for (const [name, content] of files) {
    let text = content.toString('utf8');
    if (crlf) text = text.replace(/\n/g, '\r\n');
    put(repo, `tools/trust-kit/${name}`, text);
  }
  if (tamper) put(repo, 'tools/trust-kit/lib/util.mjs', 'export const v = 666; // edited by an agent\n');
  let recorded = sha256;
  if (tamper && selfAttest) recorded = hashFiles(readDirFiles(path.join(repo, 'tools/trust-kit'), { skipNames: ['VERSION.json'] }));
  put(repo, 'tools/trust-kit/VERSION.json', JSON.stringify({ version, sourceId: `ai-trust-pyramid@${version}`, sha256: recorded }));
}

const BASELINE = JSON.stringify({ version: 1, enabledRules: ['a/one', 'a/two'], violations: { 'src/x.ts': { 'a/one': 3 }, 'src/y.ts': { 'a/one': 2, 'a/two': 4 } } }, null, 2);

function makeRepo(parent, name, kitDir, version, options = {}) {
  const repo = path.join(parent, name);
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q');
  vendor(repo, kitDir, version, options);
  put(repo, '.husky/pre-commit', '#!/bin/sh\nnode tools/trust-kit/ratchet.mjs --mode=pre-commit\n');
  put(repo, '.husky/pre-push', '#!/bin/sh\nnpm run gate\n');
  put(repo, 'package.json', JSON.stringify({ scripts: { gate: 'node tools/trust-kit/ratchet.mjs --mode=pre-push' } }));
  put(repo, '.husky/commit-msg', '#!/bin/sh\nnode tools/trust-kit/commit-msg-guard.mjs "$1"\n');
  put(repo, '.github/workflows/ci.yml', 'name: ci\non:\n  push:\n  pull_request:\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node tools/trust-kit/ratchet.mjs --mode=check\n');
  put(repo, 'trust-baseline.json', `${BASELINE}\n`);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

const fixture = () => {
  const root = tmp('cov-root-');
  const kit = makeKit('1.0.0');
  return { root, kit, cleanup: () => { rmSync(root, { recursive: true, force: true }); rmSync(kit, { recursive: true, force: true }); } };
};
const cli = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('hashFiles is stable across CRLF and sensitive to the file set', () => {
  const lf = new Map([['a.mjs', Buffer.from('x\ny\n')]]);
  const crlf = new Map([['a.mjs', Buffer.from('x\r\ny\r\n')]]);
  assert.equal(hashFiles(lf), hashFiles(crlf));
  assert.notEqual(hashFiles(lf), hashFiles(new Map([...lf, ['b.mjs', Buffer.from('')]])));
});

test('skewOf counts minors behind, majors as 100, never negative', () => {
  assert.equal(skewOf('1.0.0', '1.3.2'), 3);
  assert.equal(skewOf('1.9.0', '2.0.0'), 100);
  assert.equal(skewOf('2.0.0', '1.0.0'), 0);
  assert.equal(skewOf('garbage', '1.0.0'), 0);
});

test('a fully wired repo anchored to the kit source is OK and exits 0 (CRLF checkout included)', () => {
  const { root, kit, cleanup } = fixture();
  try {
    makeRepo(root, 'api', kit, '1.0.0', { crlf: true });
    const result = cli(['--root', root, '--kit', kit, '--json']);
    assert.equal(result.status, 0, result.stderr);
    const [repo] = JSON.parse(result.stdout).repos;
    assert.equal(repo.integrity, 'OK');
    assert.equal(repo.hooks['pre-push'].wired, true, 'hook reaches the kit through an npm script');
    assert.equal(repo.commitMsg.wired, true);
    assert.equal(repo.ciLint.present, true);
    assert.equal(repo.enabledRules, 2);
    assert.equal(repo.frozenTotal, 9);
    assert.deepEqual(Object.keys(repo.frozenByRule), ['a/one', 'a/two']);
    assert.equal(repo.frozenByRule['a/one'], 5);
  } finally {
    cleanup();
  }
});

test('failure path: an edited vendored file is TAMPERED even when VERSION.json was rewritten to match (anchor beats self-attestation)', () => {
  const { root, kit, cleanup } = fixture();
  try {
    makeRepo(root, 'api', kit, '1.0.0', { tamper: true, selfAttest: true });
    const anchored = cli(['--root', root, '--kit', kit]);
    assert.equal(anchored.status, 1);
    assert.match(anchored.stderr, /COVERAGE FAIL api: TAMPERED/);
    assert.match(anchored.stderr, /changed: lib\/util\.mjs/);
    const selfOnly = buildReport({ root, kit: undefined });
    assert.equal(selfOnly.repos[0].integrity, 'SELF-ATTESTED', 'without an anchor the rewrite passes: that is why --kit exists');
    assert.ok(selfOnly.repos[0].warnings.some((w) => /self-attested/.test(w)));
  } finally {
    cleanup();
  }
});

test('failure path: a version the source does not know is TAMPERED', () => {
  const { root, kit, cleanup } = fixture();
  try {
    makeRepo(root, 'api', kit, '9.9.9');
    const result = cli(['--root', root, '--kit', kit]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /9\.9\.9 is not known/);
  } finally {
    cleanup();
  }
});

test('integrity reads the kit at a release tag when the working tree moved on', () => {
  const { root, kit, cleanup } = fixture();
  const source = tmp('cov-kit-git-');
  try {
    git(source, 'init', '-q');
    for (const [name, content] of readDirFiles(kit)) put(source, name, content);
    git(source, 'add', '-A');
    git(source, 'commit', '-q', '-m', 'release 1.0.0');
    git(source, 'tag', 'v1.0.0');
    put(source, 'kit.json', JSON.stringify({ kitVersion: '2.0.0' }));
    put(source, 'lib/util.mjs', 'export const v = 2;\n');
    makeRepo(root, 'api', kit, '1.0.0');
    const report = buildReport({ root, kit: source });
    assert.equal(report.repos[0].integrity, 'OK');
    assert.match(report.repos[0].integrityDetail, /tag v1\.0\.0/);
  } finally {
    rmSync(source, { recursive: true, force: true });
    cleanup();
  }
});

test('failure path: missing CI Lint job, missing commit-msg and unwired hooks each exit 1 and name the repo', () => {
  const { root, kit, cleanup } = fixture();
  try {
    const repo = makeRepo(root, 'svc', kit, '1.0.0');
    rmSync(path.join(repo, '.github'), { recursive: true });
    rmSync(path.join(repo, '.husky', 'commit-msg'));
    put(repo, '.husky/pre-commit', '#!/bin/sh\necho nothing\n');
    const result = cli(['--root', root, '--kit', kit]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /COVERAGE FAIL svc: CI Lint job MISSING/);
    assert.match(result.stderr, /COVERAGE FAIL svc: commit-msg NOT wired/);
    assert.match(result.stderr, /COVERAGE FAIL svc: hooks NOT wired: pre-commit/);
  } finally {
    cleanup();
  }
});

test('committed hooks outside .husky count only when core.hooksPath points there', () => {
  const { root, kit, cleanup } = fixture();
  try {
    const repo = makeRepo(root, 'svc', kit, '1.0.0');
    for (const name of ['pre-commit', 'pre-push']) {
      put(repo, `.githooks/${name}`, '#!/bin/sh\nnode tools/trust-kit/ratchet.mjs\n');
      rmSync(path.join(repo, '.husky', name));
    }
    let report = buildReport({ root, kit });
    assert.equal(report.repos[0].hooks['pre-commit'].wired, false);
    assert.match(report.repos[0].hooks['pre-commit'].detail, /core\.hooksPath is unset/);
    git(repo, 'config', 'core.hooksPath', '.githooks');
    report = buildReport({ root, kit });
    assert.equal(report.repos[0].hooks['pre-commit'].wired, true);
    assert.equal(report.repos[0].hooks['pre-push'].wired, true);
  } finally {
    cleanup();
  }
});

test('uncovered repos and non-git folders are listed and only warn; skew warns with --max-skew', () => {
  const { root, kit, cleanup } = fixture();
  const newer = makeKit('1.3.0', 'export const v = 3;\n');
  try {
    makeRepo(root, 'old', kit, '1.0.0');
    makeRepo(root, 'new', newer, '1.3.0');
    const bare = path.join(root, 'bare');
    mkdirSync(bare);
    git(bare, 'init', '-q');
    mkdirSync(path.join(root, 'mirror'));
    const result = cli(['--root', root, '--kit', newer, '--max-skew', '1', '--json']);
    const report = JSON.parse(result.stdout);
    const old = report.repos.find((r) => r.name === 'old');
    assert.equal(old.skew, 3);
    assert.equal(old.integrity, 'TAMPERED', 'the newer source does not know 1.0.0');
    assert.deepEqual(report.uncovered, ['bare']);
    assert.deepEqual(report.notScannable, ['mirror']);
    const warn = buildReport({ root, kit: undefined, maxSkew: 1 });
    assert.ok(warn.repos.find((r) => r.name === 'old').warnings.some((w) => /version skew 3 behind 1\.3\.0/.test(w)));
    assert.equal(warn.exit, 0, 'skew and uncovered warn, they do not fail');
  } finally {
    rmSync(newer, { recursive: true, force: true });
    cleanup();
  }
});

test('--history adds the like-for-like trend', () => {
  const { root, kit, cleanup } = fixture();
  try {
    const repo = makeRepo(root, 'api', kit, '1.0.0');
    const shrunk = JSON.stringify({ version: 1, enabledRules: ['a/one', 'a/two'], violations: { 'src/y.ts': { 'a/one': 2, 'a/two': 4 } } }, null, 2);
    put(repo, 'trust-baseline.json', `${shrunk}\n`);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'burn down');
    const report = JSON.parse(cli(['--root', root, '--kit', kit, '--history', '--json']).stdout);
    assert.deepEqual(report.repos[0].history[0].entries.map((e) => e.kind), ['baseline', 'shrink']);
    assert.equal(readFileSync(path.join(repo, 'trust-baseline.json'), 'utf8').includes('a/two'), true);
  } finally {
    cleanup();
  }
});

test('failure path: setup errors exit 2 (no root, no repos, bad flags)', () => {
  const empty = tmp('cov-empty-');
  try {
    assert.equal(cli([]).status, 2);
    const none = cli(['--root', empty]);
    assert.equal(none.status, 2);
    assert.match(none.stderr, /no git repositories found/);
    assert.equal(cli(['--root', path.join(empty, 'nope')]).status, 2);
    assert.equal(cli(['--root', empty, '--max-skew', 'x']).status, 2);
    assert.equal(cli(['--root', empty, '--since', '7d']).status, 2);
    assert.equal(cli(['--bogus']).status, 2);
    assert.equal(cli(['--help']).status, 0);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('without --kit the report labels the bundled default kit instead of claiming --kit; with --kit it says so', () => {
  const { root, kit, cleanup } = fixture();
  try {
    makeRepo(root, 'api', kit, '1.0.0');
    const report = JSON.parse(cli(['--root', root, '--json']).stdout);
    assert.equal(report.anchored, true);
    assert.equal(report.kitOrigin, 'default');
    assert.ok(report.kitPath.endsWith('ratchet-gate/scripts/kit'), report.kitPath);
    const text = cli(['--root', root]).stdout;
    assert.match(text, /anchored to the bundled default kit [(].+[)], no --kit given/);
    assert.ok(text.includes('ratchet-gate/scripts/kit'));
    const explicit = cli(['--root', root, '--kit', kit]);
    assert.match(explicit.stdout, /anchored to --kit/);
    assert.doesNotMatch(explicit.stdout, /bundled default/);
    assert.equal(JSON.parse(cli(['--root', root, '--kit', kit, '--json']).stdout).kitOrigin, 'explicit');
  } finally {
    cleanup();
  }
});

test('real bundled kit: a fresh install passes integrity, and a real kit.json with the old "version" key is not trusted', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const gateDir = path.resolve(here, '../../ratchet-gate');
  const installer = path.join(gateDir, 'scripts/install.mjs');
  const bundledKit = path.join(gateDir, 'scripts/kit');
  const { root, cleanup } = fixture();
  try {
    const repo = path.join(root, 'real');
    mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q');
    put(repo, 'package.json', JSON.stringify({ name: 'real', scripts: {} }));
    put(repo, 'src/a.js', 'export const a = 1;\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'init');
    const installed = spawnSync(process.execPath, [installer, '--repo', repo, '--adapter', 'pattern'], { encoding: 'utf8' });
    assert.equal(installed.status, 0, installed.stderr);
    const report = buildReport({ root, kit: bundledKit });
    assert.equal(report.repos[0].integrity, 'OK', report.repos[0].integrityDetail);
  } finally {
    cleanup();
  }
});

test('failure path: a kit source whose kit.json only has the legacy "version" key is unknown', () => {
  const { root, kit, cleanup } = fixture();
  try {
    put(kit, 'kit.json', JSON.stringify({ version: '1.0.0' }));
    makeRepo(root, 'api', kit, '1.0.0');
    const report = buildReport({ root, kit });
    assert.equal(report.repos[0].integrity, 'TAMPERED');
    assert.match(report.repos[0].integrityDetail, /not known/);
  } finally {
    cleanup();
  }
});
