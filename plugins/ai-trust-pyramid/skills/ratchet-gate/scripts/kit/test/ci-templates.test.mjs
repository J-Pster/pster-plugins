import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../templates');

// Pulls the multi-line shell block that follows the `run: |` or `- |` line holding the gate loop.
const gateScript = (file) => {
  const lines = readFileSync(path.join(TEMPLATES, file), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((line, i) => /^\s*(- |run: )\|\s*$/.test(line) && /set -e/.test(lines[i + 1] ?? ''));
  assert.ok(start >= 0, `${file}: gate block not found`);
  const indent = lines[start + 1].match(/^\s*/)[0].length;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && line.match(/^\s*/)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
};

const runGate = (t, file, configs, env = {}, guardSource = '') => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-ci-template-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'tools/trust-kit'), { recursive: true });
  writeFileSync(path.join(dir, 'tools/trust-kit/guard-baseline.mjs'), guardSource);
  writeFileSync(path.join(dir, 'tools/trust-kit/ratchet.mjs'), '');
  for (const name of configs) writeFileSync(path.join(dir, name), '{}');
  return spawnSync('bash', ['-c', gateScript(file)], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, TRUST_BASE_SHA: '', CI_MERGE_REQUEST_DIFF_BASE_SHA: '', CI_COMMIT_BEFORE_SHA: 'a'.repeat(40), ...env },
  });
};

const GUARD_ECHO = "process.stdout.write('BASE=' + (process.env.TRUST_BASE_SHA ?? ''));";

for (const file of ['github-actions-lint.yml', 'gitlab-ci-lint.yml']) {
  test(`${file}: every config deleted fails with exit 2 instead of passing`, (t) => {
    const result = runGate(t, file, []);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /Nothing to run is an error/);
  });

  test(`${file}: only the commit-message config present still exits 2`, (t) => {
    assert.equal(runGate(t, file, ['trust-kit.commit.config.json']).status, 2);
  });

  test(`${file}: a present config runs the guard and ratchet and exits 0`, (t) => {
    const result = runGate(t, file, ['trust-kit.config.json']);
    assert.equal(result.status, 0, result.stderr);
  });
}

test('gitlab-ci-lint.yml: a branch pipeline on the main branch uses the previous tip as base', (t) => {
  const result = runGate(t, 'gitlab-ci-lint.yml', ['trust-kit.config.json'], {}, GUARD_ECHO);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp('BASE=' + 'a'.repeat(40)));
});

test('gitlab-ci-lint.yml: a merge request pipeline prefers the MR diff base', (t) => {
  const env = { CI_MERGE_REQUEST_DIFF_BASE_SHA: 'b'.repeat(40) };
  const result = runGate(t, 'gitlab-ci-lint.yml', ['trust-kit.config.json'], env, GUARD_ECHO);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp('BASE=' + 'b'.repeat(40)));
});

test('gitlab-ci-lint.yml: no base sha at all fails instead of comparing HEAD with itself', (t) => {
  const result = runGate(t, 'gitlab-ci-lint.yml', ['trust-kit.config.json'], { CI_COMMIT_BEFORE_SHA: '' }, GUARD_ECHO);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no base sha for this pipeline/);
});

test('github-actions-lint.yml: only pull requests cancel in-progress runs', () => {
  const text = readFileSync(path.join(TEMPLATES, 'github-actions-lint.yml'), 'utf8');
  assert.ok(text.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
  assert.doesNotMatch(text, /cancel-in-progress: true/);
});

test('github-actions-lint.yml: the job token is read-only', () => {
  const text = readFileSync(path.join(TEMPLATES, 'github-actions-lint.yml'), 'utf8');
  assert.match(text, /^permissions:\r?\n {2}contents: read$/m);
});

test('gitlab-ci-lint.yml: an explicit TRUST_BASE_SHA pipeline variable wins over the automatic base', (t) => {
  const env = { TRUST_BASE_SHA: 'c'.repeat(40), CI_MERGE_REQUEST_DIFF_BASE_SHA: 'b'.repeat(40) };
  const result = runGate(t, 'gitlab-ci-lint.yml', ['trust-kit.config.json'], env, GUARD_ECHO);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp('BASE=' + 'c'.repeat(40)));
});

test('github-actions-lint.yml: a manual run can pass base_sha, and it outranks the event bases', () => {
  const text = readFileSync(path.join(TEMPLATES, 'github-actions-lint.yml'), 'utf8');
  assert.match(text, /workflow_dispatch:\r?\n\s+inputs:\r?\n\s+base_sha:/);
  assert.ok(text.includes('TRUST_BASE_SHA: ${{ inputs.base_sha || github.event.pull_request.base.sha || github.event.before }}'));
  assert.doesNotMatch(text, /Rerun the job with an explicit base \(TRUST_BASE_SHA/);
});

// run.sh pre-push on the main branch: a baseRef equal to HEAD must not make the guard a no-op.
const runPrePush = (t, { withUpstream }) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-run-sh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  mkdirSync(remote);
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  mkdirSync(work);
  for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.email', 'dev@example.test'], ['config', 'user.name', 'Dev'], ['config', 'commit.gpgsign', 'false']]) git(work, ...args);
  mkdirSync(path.join(work, 'tools/trust-kit'), { recursive: true });
  mkdirSync(path.join(work, 'scripts/lint'), { recursive: true });
  writeFileSync(path.join(work, 'tools/trust-kit/guard-baseline.mjs'), "process.stdout.write('BASE=' + (process.env.TRUST_BASE_SHA ?? '') + '\\n');");
  for (const name of ['ratchet.mjs', 'verify-vendor.mjs']) writeFileSync(path.join(work, 'tools/trust-kit', name), '');
  writeFileSync(path.join(work, 'trust-kit.config.json'), '{}');
  writeFileSync(path.join(work, 'scripts/lint/run.sh'), readFileSync(path.join(TEMPLATES, 'run.sh'), 'utf8'));
  chmodSync(path.join(work, 'scripts/lint/run.sh'), 0o755);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'first');
  if (withUpstream) {
    git(work, 'remote', 'add', 'origin', remote);
    git(work, 'push', '-q', '-u', 'origin', 'main');
  }
  const pushed = git(work, 'rev-parse', 'HEAD').stdout.trim();
  writeFileSync(path.join(work, 'later.txt'), 'x');
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'second');
  const result = spawnSync('sh', ['scripts/lint/run.sh', 'pre-push'], { cwd: work, encoding: 'utf8', env: { ...process.env, TRUST_BASE_SHA: '' } });
  return { result, pushed };
};

test('run.sh pre-push uses the upstream tip as the guard base, so main is never compared with itself', (t) => {
  const { result, pushed } = runPrePush(t, { withUpstream: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp('BASE=' + pushed));
});

test('run.sh pre-push without an upstream warns loudly that the configured baseRef decides', (t) => {
  const { result } = runPrePush(t, { withUpstream: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /no upstream branch/);
  assert.match(result.stdout, /BASE=\r?\n/);
});
