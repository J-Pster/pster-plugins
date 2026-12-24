import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkReport, run } from '../blind-writer-stop-gate.mjs';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'blind-writer-stop-gate.mjs');
const AGENT = 'test-quality:blind-test-writer';

const GOOD = [
  'TESTS WRITTEN',
  '- [B1] src/fees/fee.service.spec.ts:12 "charges 2.9% plus 30 cents on a card payment" | fails if the percentage is applied to the net instead of the gross amount',
  '- [B2] src/fees/fee.service.spec.ts:30 "rejects a negative amount with RangeError" | fails if the amount < 0 guard is removed',
].join('\n');

const input = (msg, extra = {}) => ({
  session_id: 's',
  transcript_path: '/t.jsonl',
  cwd: '/repo',
  hook_event_name: 'SubagentStop',
  stop_hook_active: false,
  agent_id: 'a1',
  agent_type: AGENT,
  agent_transcript_path: '/t/subagents/agent-a1.jsonl',
  last_assistant_message: msg,
  ...extra,
});

describe('checkReport', () => {
  test('a report where every entry names a concrete break passes', () => assert.equal(checkReport(GOOD), null));
  test('numbered entries are accepted too', () => {
    assert.equal(checkReport('1. [B1] a.spec.ts:3 "x" | fails if the tenant filter is dropped from the query'), null);
  });
  test('an entry without "fails if" is blocked and quoted', () => {
    const r = checkReport(`${GOOD}\n- [B3] src/fees/fee.service.spec.ts:50 "returns a fee"`);
    assert.match(r, /1 test entry has no concrete "fails if" clause/);
    assert.match(r, /\[B3\]/);
    assert.doesNotMatch(r, /\[B1\]/);
  });
  test('vague clauses are blocked', () => {
    for (const clause of ['the code breaks', 'it is wrong', 'broken', 'implementation changes']) {
      assert.match(checkReport(`- [B1] a.spec.ts:1 "t" | fails if ${clause}`), /no concrete/, clause);
    }
  });
  test('no entries and no STOP is blocked with the required format', () => {
    assert.match(checkReport('I wrote some tests, all good.'), /required format/);
  });
  test('STOP with no tests passes', () => {
    assert.equal(checkReport('STOP: the spec does not say whether a zero amount is allowed (B4).'), null);
    assert.equal(checkReport('Summary\n**STOP: the DTO and the ticket disagree on the max length.'), null);
  });
  test('STOP does not excuse a listed test without its clause', () => {
    assert.match(checkReport('- [B1] a.spec.ts:1 "t"\nSTOP: B2 unclear'), /no concrete/);
  });
  test('an empty message (report sent through SubagentHandback) passes', () => {
    assert.equal(checkReport(''), null);
    assert.equal(checkReport(undefined), null);
  });
});

describe('run', () => {
  test('blocks once with decision/reason', () => {
    const r = run(JSON.stringify(input('done')));
    const out = JSON.parse(r.stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /required format/);
    assert.equal(r.code, 0);
  });
  test('stop_hook_active means it already blocked once: pass', () => {
    assert.equal(run(JSON.stringify(input('done', { stop_hook_active: true }))).stdout, '');
  });
  test('other agents are never gated', () => {
    for (const agent_type of ['Explore', '', 'test-quality:test-skeptic']) {
      assert.equal(run(JSON.stringify(input('done', { agent_type }))).stdout, '', agent_type);
    }
  });
  test('a good report passes', () => assert.equal(run(JSON.stringify(input(GOOD))).stdout, ''));
  test('garbage stdin passes', () => assert.equal(run('{').stdout, ''));
});

describe('CLI through stdin', () => {
  test('prints the block JSON and exits 0', () => {
    const r = spawnSync(process.execPath, [GATE], { input: JSON.stringify(input('ok')), encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).decision, 'block');
  });
  test('Windows CRLF report lines are parsed', () => {
    const r = spawnSync(process.execPath, [GATE], { input: JSON.stringify(input(GOOD.replace(/\n/g, '\r\n'))), encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });
});
