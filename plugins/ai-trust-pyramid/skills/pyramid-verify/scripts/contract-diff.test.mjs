import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { diffContract, makeNormalizer, openApiKeys, validateAllowlist } from './contract-diff.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'contract-diff.mjs');
const entry = (direction, key, extra = {}) => ({ direction, key, reason: 'reviewed internal machine route', addedAt: '2026-01-15', ...extra });

function fixture({ left = ['GET /a', 'POST /b'], right = ['GET /a', 'POST /b'], allowlist = [], config = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'contract-test-'));
  const write = (relative, value) => {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), typeof value === 'string' ? value : JSON.stringify(value));
  };
  write('left.json', left);
  write('right.json', right);
  write('allow.json', allowlist);
  write('contract.json', { name: 'routes', left: { file: 'left.json', label: 'app' }, right: { file: 'right.json', label: 'gateway' }, allowlist: 'allow.json', ...config });
  return {
    dir,
    write,
    run: (extra = [], env = {}) => {
      const result = spawnSync(process.execPath, [SCRIPT, '--config=contract.json', ...extra], { cwd: dir, encoding: 'utf8', env: { ...process.env, TRUST_CONTRACT_SKIP: '', ...env } });
      return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout, stderr: result.stderr };
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('two equal sources pass', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /app 2 keys, gateway 2 keys/);
});

test('an asymmetric difference in either direction is an unlisted regression with a fix instruction', (t) => {
  const f = fixture({ left: ['GET /a', 'POST /b', 'GET /only-app'], right: ['GET /a', 'POST /b', 'GET /only-gw'] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /GET \/only-app {2}is in app but NOT in gateway/);
  assert.match(result.out, /GET \/only-gw {2}is in gateway but NOT in app/);
  assert.match(result.out, /make the two sources agree/);
});

test('a reviewed exception passes; the same entry goes stale when the difference is fixed', (t) => {
  const f = fixture({ left: ['GET /a', 'GET /only-app'], right: ['GET /a'], allowlist: [entry('left-only', 'GET /only-app')] });
  t.after(f.cleanup);
  assert.equal(f.run().status, 0);
  f.write('right.json', ['GET /a', 'GET /only-app']);
  const stale = f.run();
  assert.equal(stale.status, 1);
  assert.match(stale.out, /FAIL stale \(1\)/);
  assert.match(stale.out, /delete these entries/);
});

test('an allowlist entry with the wrong direction does not cover the difference', (t) => {
  const f = fixture({ left: ['GET /a', 'GET /x'], right: ['GET /a'], allowlist: [entry('right-only', 'GET /x')] });
  t.after(f.cleanup);
  const result = f.run(['--json']);
  const parsed = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.equal(parsed.unlisted.length, 1);
  assert.equal(parsed.stale.length, 1);
});

test('verb-path normalization makes gateway and framework spellings equal', () => {
  const normalize = makeNormalizer('verb-path', { stripPrefix: '/api' });
  assert.equal(normalize('get /api/users/{id}/'), 'GET /users/:p');
  assert.equal(normalize('GET /users/:userId?x=1'), 'GET /users/:p');
  assert.equal(normalize('ANY /files/{proxy+}'), 'ANY /files/*');
  assert.equal(normalize('POST /api'), 'POST /');
  assert.equal(makeNormalizer('lowercase')(' A/B '), 'a/b');
  assert.throws(() => makeNormalizer('nope'), /unknown normalizer/);
});

test('openapi-no-security reads the effective security and skips OPTIONS', () => {
  const document = {
    security: [{ authorizer: [] }],
    paths: {
      '/open': { get: { security: [] }, options: { security: [] } },
      '/closed': { get: {}, post: { security: [] } },
    },
  };
  assert.deepEqual(openApiKeys(document, { onlyOpen: true }).sort(), ['GET /open', 'POST /closed']);
  assert.equal(openApiKeys(document, { onlyOpen: false }).length, 3);
  assert.throws(() => openApiKeys({}, { onlyOpen: true }), /no "paths"/);
});

test('end to end with an OpenAPI export and verb-path normalization', (t) => {
  const f = fixture({
    left: ['GET /api/public/:id', 'POST /api/login'],
    config: { right: { file: 'gateway.json', format: 'openapi-no-security', label: 'gateway' }, normalize: 'verb-path', normalizeOptions: { stripPrefix: '/api' } },
  });
  t.after(f.cleanup);
  f.write('gateway.json', { paths: { '/public/{id}': { get: { security: [] } }, '/login': { post: { security: [] } }, '/private': { get: { security: [{ a: [] }] } } } });
  const result = f.run();
  assert.equal(result.status, 0, result.out);
});

test('a missing source file is a setup error unless TRUST_CONTRACT_SKIP names the contract, which warns', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  rmSync(path.join(f.dir, 'right.json'));
  const loud = f.run();
  assert.equal(loud.status, 2);
  assert.match(loud.out, /never read as a pass/);
  const wrong = f.run([], { TRUST_CONTRACT_SKIP: 'another-contract' });
  assert.equal(wrong.status, 2);
  const skipped = f.run([], { TRUST_CONTRACT_SKIP: 'routes' });
  assert.equal(skipped.status, 0);
  assert.match(skipped.stderr, /WARNING contract "routes" SKIPPED/);
});

test('an empty side, a failing command and a malformed allowlist exit 2', (t) => {
  const empty = fixture({ left: [] });
  t.after(empty.cleanup);
  const none = empty.run();
  assert.equal(none.status, 2);
  assert.match(none.out, /produced no keys/);
  const crash = fixture({ config: { left: { command: 'node missing-script.mjs' } } });
  t.after(crash.cleanup);
  assert.equal(crash.run().status, 2);
  const bad = fixture({ allowlist: [{ direction: 'sideways', key: 'x', reason: 'long enough reason', addedAt: '2026-01-01' }] });
  t.after(bad.cleanup);
  const malformed = bad.run();
  assert.equal(malformed.status, 2);
  assert.match(malformed.out, /direction/);
});

test('allowlist validation: short reason, bad date, duplicates', () => {
  const identity = (key) => key;
  assert.throws(() => validateAllowlist([entry('left-only', 'a', { reason: 'short' })], identity), /reason/);
  assert.throws(() => validateAllowlist([entry('left-only', 'a', { addedAt: '15/01/2026' })], identity), /addedAt/);
  assert.throws(() => validateAllowlist([entry('left-only', 'a'), entry('left-only', 'a')], identity), /duplicate/);
  assert.throws(() => validateAllowlist({}, identity), /array/);
  assert.equal(validateAllowlist({ entries: [{ direction: 'left-only', route: 'r', reason: 'a legacy alias kept on purpose', addedAt: '2026-02-01' }] }, identity)[0].key, 'r');
});

test('diffContract is exact and sorted', () => {
  const result = diffContract(['a', 'b', 'c'], ['b', 'c', 'd'], [{ direction: 'left-only', key: 'a' }, { direction: 'right-only', key: 'zzz' }]);
  assert.deepEqual(result.unlisted, [{ direction: 'right-only', key: 'd' }]);
  assert.deepEqual(result.stale, [{ direction: 'right-only', key: 'zzz' }]);
  assert.equal(result.allowed, 1);
});

test('config typos exit 2', (t) => {
  const f = fixture({ config: { alowlist: 'x' } });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 2);
  assert.match(result.out, /unknown key/);
});
