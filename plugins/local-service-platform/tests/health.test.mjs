import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import {
  checkTcp,
  defaultHealth,
  httpUrlVariants,
  loopbackHosts,
  parseHealth,
  statusMatches,
} from '../skills/local-service-platform/assets/service-platform/lib/health.mjs';

test('string shorthands', () => {
  assert.deepEqual(parseHealth('http://localhost:3000/health'), {
    ok: true,
    checks: [{ type: 'http', url: 'http://localhost:3000/health', expectStatus: null }],
  });
  assert.deepEqual(parseHealth('tcp:5432').checks, [{ type: 'tcp', host: 'localhost', port: 5432 }]);
  assert.deepEqual(parseHealth('tcp:db.local:5432').checks, [{ type: 'tcp', host: 'db.local', port: 5432 }]);
  assert.deepEqual(parseHealth('process').checks, [{ type: 'process' }]);
  assert.deepEqual(parseHealth('docker').checks, [{ type: 'docker' }]);
});

test('object form and arrays (all must pass)', () => {
  const r = parseHealth(['docker', { type: 'tcp', port: 6379 }, { type: 'http', url: 'https://x.test/', expectStatus: 204 }]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.checks, [
    { type: 'docker' },
    { type: 'tcp', host: 'localhost', port: 6379 },
    { type: 'http', url: 'https://x.test/', expectStatus: 204 },
  ]);
});

test('invalid specs return an error, never throw', () => {
  const cases = [
    ['tcp:70000', /port must be 1-65535/],
    ['ftp://x', /not a health check/],
    ['', /not a health check/],
    [[], /empty array/],
    [42, /must be a string or an object/],
    [{ type: 'http', url: 'localhost:3000' }, /must start with http/],
    [{ type: 'http', url: 'http://x', expectStatus: 999 }, /expectStatus/],
    [{ type: 'http', url: 'http://x', timeout: 5 }, /unknown field\(s\) timeout/],
    [{ type: 'tcp', port: '5432' }, /integer 1-65535/],
    [{ type: 'grpc' }, /unknown health check type "grpc"/],
  ];
  for (const [spec, re] of cases) {
    const r = parseHealth(spec);
    assert.equal(r.ok, false, JSON.stringify(spec));
    assert.match(r.error, re);
  }
});

test('defaultHealth per kind', () => {
  assert.deepEqual(defaultHealth('process', 3000), [{ type: 'tcp', host: 'localhost', port: 3000 }]);
  assert.deepEqual(defaultHealth('process', null), [{ type: 'process' }]);
  assert.deepEqual(defaultHealth('docker-compose', null), [{ type: 'docker' }]);
  assert.deepEqual(defaultHealth('oneshot', null), []);
});

test('localhost is probed on both loopback families', () => {
  assert.deepEqual(loopbackHosts('localhost'), ['127.0.0.1', '::1']);
  assert.deepEqual(loopbackHosts('10.0.0.2'), ['10.0.0.2']);
  assert.deepEqual(httpUrlVariants('http://localhost:5173/a?b=1'), ['http://127.0.0.1:5173/a?b=1', 'http://[::1]:5173/a?b=1']);
  assert.deepEqual(httpUrlVariants('http://example.test/'), ['http://example.test/']);
});

test('statusMatches: default accepts 2xx and 3xx, explicit is exact', () => {
  assert.equal(statusMatches(200, null), true);
  assert.equal(statusMatches(302, null), true);
  assert.equal(statusMatches(404, null), false);
  assert.equal(statusMatches(204, 204), true);
  assert.equal(statusMatches(200, 204), false);
});

test('checkTcp sees an open and a closed port', async () => {
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  assert.equal((await checkTcp('localhost', port)).ok, true);
  await new Promise((r) => server.close(r));
  const closed = await checkTcp('localhost', port);
  assert.equal(closed.ok, false);
  assert.match(closed.detail, /closed/);
});
