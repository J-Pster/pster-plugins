/**
 * Runs the skeleton rule with a hand-built AST and a fake context, so it needs no ESLint install. Replace the builders
 * with RuleTester once the rule lives in a project that has ESLint (see the header of eslint-plugin-skeleton.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import plugin, { DEFAULT_FORBIDDEN, forbiddenNameOf, propertyName, rule, unwrap } from './eslint-plugin-skeleton.mjs';

const id = (name) => ({ type: 'Identifier', name });
const str = (value) => ({ type: 'Literal', value });
const member = (object, property, computed = false) => ({ type: 'MemberExpression', object, property, computed });
const call = (callee) => ({ type: 'CallExpression', callee, arguments: [] });
const asExpr = (expression) => ({ type: 'TSAsExpression', expression });
const chain = (expression) => ({ type: 'ChainExpression', expression });
const seq = (...expressions) => ({ type: 'SequenceExpression', expressions });
const template = (cooked) => ({ type: 'TemplateLiteral', expressions: [], quasis: [{ value: { cooked } }] });

/** Runs the rule on one node and returns the reports it made. */
function lint(node, options) {
  const reports = [];
  const visitors = rule.create({ options: options ? [options] : [], report: (r) => reports.push(r) });
  visitors[node.type](node);
  return reports;
}

test('valid: other calls, local objects with the same method name, dynamic access, unrelated constructors', () => {
  assert.equal(lint(call(id('fetch'))).length, 0);
  assert.equal(lint(call(member(id('scheduler'), id('setTimeout')))).length, 0, 'scheduler.setTimeout is not the global');
  assert.equal(lint(call(member(id('window'), id('open')))).length, 0);
  assert.equal(lint(call(member(id('window'), id('name'), true))).length, 0, 'dynamic key is not resolvable');
  assert.equal(lint(call(id('toString'))).length, 0, 'prototype keys are not forbidden names');
});

test('invalid: bare call, alias member, computed literal and template keys, wrappers, optional chain, sequence', () => {
  const cases = {
    bare: call(id('setTimeout')),
    windowMember: call(member(id('window'), id('setTimeout'))),
    globalThisComputed: call(member(id('globalThis'), str('setTimeout'), true)),
    templateKey: call(member(id('self'), template('setInterval'), true)),
    asWrapped: call(asExpr(id('setTimeout'))),
    aliasWrapped: call(member(asExpr(id('window')), id('setTimeout'))),
    optionalChain: call(chain(member(id('window'), id('setTimeout')))),
    sequence: call(seq(str(0), member(id('window'), id('setTimeout')))),
  };
  for (const [label, node] of Object.entries(cases)) {
    const reports = lint(node);
    assert.equal(reports.length, 1, label);
    assert.equal(reports[0].messageId, 'forbidden', label);
  }
});

test('the message carries the replacement reason, and custom options replace the defaults', () => {
  const [report] = lint(call(id('setTimeout')));
  assert.equal(report.data.name, 'setTimeout');
  assert.equal(report.data.reason, DEFAULT_FORBIDDEN.setTimeout);
  assert.match(rule.meta.messages.forbidden, /Replace the call; do not add a disable comment/);
  const custom = { forbidden: { alert: 'use the notification service (notify.show)' } };
  assert.equal(lint(call(id('setTimeout')), custom).length, 0, 'options replace the defaults');
  assert.equal(lint(call(id('alert')), custom)[0].data.reason, 'use the notification service (notify.show)');
  assert.equal(lint({ type: 'NewExpression', callee: id('alert'), arguments: [] }, custom).length, 1, 'new-expressions are checked too');
});

test('helpers: unwrap and propertyName see through syntax variants', () => {
  assert.equal(unwrap(asExpr(asExpr(id('x')))).name, 'x');
  assert.equal(unwrap(seq(str(0), id('y'))).name, 'y');
  assert.equal(propertyName(member(id('o'), id('p'))), 'p');
  assert.equal(propertyName(member(id('o'), str('q'), true)), 'q');
  assert.equal(propertyName(member(id('o'), id('dyn'), true)), undefined);
  assert.equal(forbiddenNameOf(id('nope'), DEFAULT_FORBIDDEN), undefined);
});

test('failure path: a rule whose report is removed would fail every invalid case (mutation check by hand)', () => {
  const reports = [];
  const mutated = { create: () => ({ CallExpression: () => {} }) };
  mutated.create({ report: (r) => reports.push(r) }).CallExpression(call(id('setTimeout')));
  assert.equal(reports.length, 0, 'the mutated rule reports nothing, so the invalid assertions above would catch it');
  assert.equal(typeof plugin.rules['no-forbidden-global-call'].create, 'function');
});
