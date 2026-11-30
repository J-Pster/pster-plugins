import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ConfigError, expandTokens, findTokens, mergeLocal, parseConfig } from '../skills/local-service-platform/assets/service-platform/lib/config.mjs';

const ASSETS = new URL('../skills/local-service-platform/assets/service-platform/', import.meta.url);

function problemsOf(raw) {
  try {
    parseConfig(raw);
  } catch (err) {
    assert.ok(err instanceof ConfigError, `expected ConfigError, got ${err}`);
    return err.problems;
  }
  assert.fail('expected parseConfig to throw');
}

test('minimal process service gets defaults', () => {
  const cfg = parseConfig({ services: [{ name: 'api', kind: 'process', command: 'node', port: 3000 }] });
  const [api] = cfg.services;
  assert.equal(cfg.root, '../..');
  assert.deepEqual(api.dependsOn, []);
  assert.deepEqual(api.args, []);
  assert.equal(api.cwd, '.');
  assert.equal(api.timeoutSec, 60);
  assert.deepEqual(api.health, [{ type: 'tcp', host: 'localhost', port: 3000 }]);
});

test('defaults per kind: process without port, docker-compose, oneshot', () => {
  const cfg = parseConfig({
    services: [
      { name: 'worker', kind: 'process', command: 'node', args: ['worker.js'] },
      { name: 'db', kind: 'docker-compose' },
      { name: 'seed', kind: 'oneshot', command: 'node' },
    ],
  });
  const [worker, db, seed] = cfg.services;
  assert.deepEqual(worker.health, [{ type: 'process' }]);
  assert.deepEqual(db.health, [{ type: 'docker' }]);
  assert.equal(db.composeFile, 'docker-compose.yml');
  assert.equal(db.timeoutSec, 120);
  assert.equal(seed.timeoutSec, 600);
  assert.equal(seed.health, undefined);
});

test('shipped services.example.json is valid', () => {
  const cfg = parseConfig(JSON.parse(readFileSync(new URL('services.example.json', ASSETS), 'utf8')));
  assert.deepEqual(
    cfg.services.map((s) => s.name),
    ['db', 'migrate', 'api', 'web', 'mobile'],
  );
});

test('reports every problem at once', () => {
  const problems = problemsOf({
    services: [
      { name: 'a', kind: 'process', command: 'node', prot: 1 },
      { name: 'b', kind: 'process', command: 'npm run dev' },
      { name: 'C', kind: 'worker' },
      { name: 'd', kind: 'process', command: 'node', env: { PORT: 3000 } },
    ],
  });
  assert.equal(problems.length, 5);
  assert.match(problems[0], /unknown field\(s\) for kind "process": prot/);
  assert.match(problems[1], /put its arguments in "args"/);
  assert.match(problems[2], /"name" is required/);
  assert.match(problems[3], /"kind" must be one of/);
  assert.match(problems[4], /quote numbers/);
});

test('unknown top-level field, empty services', () => {
  assert.match(problemsOf({ services: [], extra: 1 }).join('\n'), /unknown top-level field\(s\): extra[\s\S]*non-empty array/);
});

test('dependency problems: unknown, self, cycle', () => {
  assert.match(
    problemsOf({ services: [{ name: 'a', kind: 'oneshot', command: 'x', dependsOn: ['ghost'] }] })[0],
    /depends on unknown service "ghost"/,
  );
  assert.match(
    problemsOf({ services: [{ name: 'a', kind: 'oneshot', command: 'x', dependsOn: ['a'] }] })[0],
    /depends on itself/,
  );
  const cycle = problemsOf({
    services: [
      { name: 'a', kind: 'oneshot', command: 'x', dependsOn: ['b'] },
      { name: 'b', kind: 'oneshot', command: 'x', dependsOn: ['a'] },
    ],
  });
  assert.deepEqual(cycle, ['dependency cycle: a -> b -> a']);
});

test('duplicate names are rejected', () => {
  const problems = problemsOf({
    services: [
      { name: 'a', kind: 'oneshot', command: 'x' },
      { name: 'a', kind: 'oneshot', command: 'y' },
    ],
  });
  assert.deepEqual(problems, ['duplicate service name "a"']);
});

test('health is validated against the kind', () => {
  assert.match(
    problemsOf({ services: [{ name: 'a', kind: 'process', command: 'x', health: 'docker' }] })[0],
    /"docker" check only applies to kind "docker-compose"/,
  );
  assert.match(
    problemsOf({ services: [{ name: 'a', kind: 'oneshot', command: 'x', health: 'process' }] })[0],
    /unknown field\(s\) for kind "oneshot": health/,
  );
  assert.match(
    problemsOf({ services: [{ name: 'a', kind: 'process', command: 'x', health: 'tcp:0' }] })[0],
    /port must be 1-65535/,
  );
});

test('unknown placeholders are rejected at load', () => {
  const problems = problemsOf({
    services: [{ name: 'a', kind: 'process', command: 'x', args: ['${HOME}'], env: { U: 'http://${LAN_IP}:1', V: '${NOPE}' } }],
  });
  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /env\.V: unknown placeholder \$\{NOPE\}/);
  assert.match(problems.join('\n'), /args\[0\]: unknown placeholder \$\{HOME\}/);
});

test('findTokens and expandTokens', () => {
  assert.deepEqual(findTokens('http://${LAN_IP}:${PORT}'), ['LAN_IP', 'PORT']);
  let calls = 0;
  const values = { PROJECT_ROOT: '/repo', LAN_IP: () => (calls += 1, '10.0.0.5') };
  assert.equal(expandTokens('${PROJECT_ROOT}/x', values), '/repo/x');
  assert.equal(calls, 0, 'lazy token not evaluated when unused');
  assert.equal(expandTokens('http://${LAN_IP}:8081', values), 'http://10.0.0.5:8081');
  assert.throws(() => expandTokens('${NOPE}', values), /unknown placeholder \$\{NOPE\}/);
});

test('mergeLocal: shallow field merge, env merged by key, new services appended, lanIp', () => {
  const base = {
    services: [{ name: 'api', kind: 'process', command: 'node', args: ['a.js'], env: { A: '1', B: '2' } }],
  };
  const merged = mergeLocal(base, {
    lanIp: '192.168.0.9',
    services: [
      { name: 'api', args: ['b.js'], env: { B: 'local' } },
      { name: 'extra', kind: 'oneshot', command: 'node' },
    ],
  });
  assert.deepEqual(merged.services[0].args, ['b.js']);
  assert.deepEqual(merged.services[0].env, { A: '1', B: 'local' });
  assert.equal(merged.services[1].name, 'extra');
  assert.equal(merged.lanIp, '192.168.0.9');
  assert.deepEqual(base.services[0].env, { A: '1', B: '2' }, 'base is not mutated');
  assert.equal(parseConfig(merged).services.length, 2);
});

test('mergeLocal: a patch for a missing name without kind is a clear error', () => {
  assert.throws(
    () => mergeLocal({ services: [] }, { services: [{ name: 'apii', env: {} }] }),
    /"apii" is not in services\.json.*needs "kind"/,
  );
  assert.throws(() => mergeLocal({ services: [] }, { root: '..' }), /unknown top-level field\(s\): root/);
});
