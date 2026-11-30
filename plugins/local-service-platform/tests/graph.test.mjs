import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dependentsOf, findCycle, startPlan, stopOrder, topoOrder } from '../skills/local-service-platform/assets/service-platform/lib/graph.mjs';

const svc = (name, ...dependsOn) => ({ name, dependsOn });

// web -> api -> migrate -> db ; mobile -> api ; worker -> db
const SERVICES = [
  svc('web', 'api'),
  svc('mobile', 'api'),
  svc('api', 'migrate', 'db'),
  svc('migrate', 'db'),
  svc('db'),
  svc('worker', 'db'),
];

test('topoOrder puts dependencies first and is stable', () => {
  const order = topoOrder(SERVICES);
  assert.deepEqual(order, ['db', 'migrate', 'api', 'web', 'mobile', 'worker']);
  for (const s of SERVICES) {
    for (const d of s.dependsOn) assert.ok(order.indexOf(d) < order.indexOf(s.name), `${d} before ${s.name}`);
  }
});

test('startPlan is the dependency closure of the request, in order', () => {
  assert.deepEqual(startPlan(SERVICES, ['web']), ['db', 'migrate', 'api', 'web']);
  assert.deepEqual(startPlan(SERVICES, ['worker']), ['db', 'worker']);
  assert.deepEqual(startPlan(SERVICES, ['mobile', 'worker']), ['db', 'migrate', 'api', 'mobile', 'worker']);
  assert.throws(() => startPlan(SERVICES, ['ghost']), /unknown service\(s\): ghost/);
});

test('stopOrder stops dependents before dependencies', () => {
  assert.deepEqual(stopOrder(SERVICES, ['db', 'api', 'web']), ['web', 'api', 'db']);
});

test('dependentsOf is transitive', () => {
  assert.deepEqual(dependentsOf(SERVICES, 'db').sort(), ['api', 'migrate', 'mobile', 'web', 'worker']);
  assert.deepEqual(dependentsOf(SERVICES, 'api').sort(), ['mobile', 'web']);
  assert.deepEqual(dependentsOf(SERVICES, 'web'), []);
});

test('findCycle returns the cycle path, or null', () => {
  assert.equal(findCycle(SERVICES), null);
  assert.deepEqual(findCycle([svc('a', 'b'), svc('b', 'c'), svc('c', 'a')]), ['a', 'b', 'c', 'a']);
  assert.deepEqual(findCycle([svc('ok'), svc('x', 'y'), svc('y', 'x')]), ['x', 'y', 'x']);
  assert.deepEqual(findCycle([svc('self', 'self')]), ['self', 'self']);
});

test('topoOrder throws on a cycle with the path', () => {
  assert.throws(() => topoOrder([svc('a', 'b'), svc('b', 'a')]), /dependency cycle: a -> b -> a/);
});
