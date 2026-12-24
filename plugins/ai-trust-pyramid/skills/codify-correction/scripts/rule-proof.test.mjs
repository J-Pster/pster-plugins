import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadManifest, prove } from './rule-proof.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rule-proof.mjs');

const CHECK = `
import fs from 'node:fs';
import path from 'node:path';
const rule = JSON.parse(fs.readFileSync('rule.json', 'utf8'));
let failed = false;
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (fs.readFileSync(p, 'utf8').includes(rule.pattern)) { console.error('no-raw-timers: ' + p + ' use scheduler.after'); failed = true; }
  }
};
walk('src');
process.exit(failed ? 1 : 0);
`;
const RULE_TEST = `
import fs from 'node:fs';
const rule = JSON.parse(fs.readFileSync('rule.json', 'utf8'));
process.exit('setTimeout(1)'.includes(rule.pattern) ? 0 : 1);
`;

function project() {
  const root = mkdtempSync(path.join(tmpdir(), 'rule-proof-'));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src', 'keep.ts'), 'export const ok = 1;\n');
  writeFileSync(path.join(root, 'check.mjs'), CHECK);
  writeFileSync(path.join(root, 'noop.mjs'), 'process.exit(0);\n');
  writeFileSync(path.join(root, 'crash.mjs'), "console.error('TypeError: boom'); process.exit(1);\n");
  writeFileSync(path.join(root, 'broken.mjs'), "console.error('nothing is fine'); process.exit(1);\n");
  writeFileSync(path.join(root, 'rule.json'), JSON.stringify({ pattern: 'setTimeout(' }));
  writeFileSync(path.join(root, 'rule-test.mjs'), RULE_TEST);
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const snapshot = (dir, rel = '') => readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [`${rel}${e.name}/`, ...snapshot(dir, `${rel}${e.name}/`)] : [`${rel}${e.name}`])).sort();

const entry = (overrides = {}) => ({
  rule: 'no-raw-timers',
  command: ['node', 'check.mjs'],
  bad: { path: 'src/__proof__/bad.ts', content: 'setTimeout(() => {}, 1);\n' },
  good: { path: 'src/__proof__/good.ts', content: 'scheduler.after(1);\n' },
  expectOutputContains: ['no-raw-timers', 'use scheduler.after'],
  ...overrides,
});

test('a working rule is PROVEN, mutation included, and no scratch file or folder is left behind', () => {
  const { root, cleanup } = project();
  try {
    const before = snapshot(root);
    const report = prove({ proofs: [entry({ mutation: { file: 'rule.json', find: 'setTimeout(', replace: 'zzz(', command: ['node', 'rule-test.mjs'] } })] }, root);
    assert.equal(report.failed, 0, JSON.stringify(report));
    assert.deepEqual(report.results[0].steps.map((s) => s.name), ['control', 'bad', 'good', 'mutation']);
    assert.deepEqual(snapshot(root), before, 'scratch fixtures and created folders are removed');
    assert.equal(JSON.parse(readFileSync(path.join(root, 'rule.json'), 'utf8')).pattern, 'setTimeout(', 'mutation restored byte for byte');
  } finally {
    cleanup();
  }
});

test('failure path: a rule that matches nothing (bad fixture exits 0) fails, and cleanup still runs', () => {
  const { root, cleanup } = project();
  try {
    const before = snapshot(root);
    const report = prove({ proofs: [entry({ command: ['node', 'noop.mjs'] })] }, root);
    assert.equal(report.failed, 1);
    const bad = report.results[0].steps.find((s) => s.name === 'bad');
    assert.equal(bad.ok, false);
    assert.match(bad.detail, /matches nothing/);
    assert.deepEqual(snapshot(root), before);
  } finally {
    cleanup();
  }
});

test('failure path: a crash without the rule id is not a proof; a good example that fails is a false positive', () => {
  const { root, cleanup } = project();
  try {
    const crash = prove({ proofs: [entry({ command: ['node', 'crash.mjs'] })] }, root);
    assert.equal(crash.results[0].ok, false);
    assert.equal(crash.results[0].steps[0].name, 'control');
    assert.match(crash.results[0].steps[0].detail, /already fails/);
    const falsePositive = prove({ proofs: [entry({ good: { path: 'src/__proof__/good.ts', content: 'setTimeout(1);\n' } })] }, root);
    const good = falsePositive.results[0].steps.find((s) => s.name === 'good');
    assert.equal(good.ok, false);
    assert.match(good.detail, /false positive/);
  } finally {
    cleanup();
  }
});

test('failure path: a failure that does not name the rule is rejected (message must say what to write instead)', () => {
  const { root, cleanup } = project();
  try {
    const report = prove({ proofs: [entry({ expectOutputContains: ['no-raw-timers', 'a message that is never printed'] })] }, root);
    const bad = report.results[0].steps.find((s) => s.name === 'bad');
    assert.equal(bad.ok, false);
    assert.match(bad.detail, /lacks "a message that is never printed"/);
  } finally {
    cleanup();
  }
});

test('failure path: a test that still passes with the rule body broken fails the mutation step and the file is restored', () => {
  const { root, cleanup } = project();
  try {
    const report = prove({ proofs: [entry({ mutation: { file: 'rule.json', find: 'setTimeout(', replace: 'zzz(', command: ['node', '-e', 'process.exit(0)'] } })] }, root);
    const mutation = report.results[0].steps.find((s) => s.name === 'mutation');
    assert.equal(mutation.ok, false);
    assert.match(mutation.detail, /still pass/);
    assert.equal(JSON.parse(readFileSync(path.join(root, 'rule.json'), 'utf8')).pattern, 'setTimeout(');
  } finally {
    cleanup();
  }
});

test('setup errors exit 2: fixture overwriting a real file, escaping paths, empty expectations, missing manifest, bad JSON', () => {
  const { root, cleanup } = project();
  try {
    assert.throws(() => prove({ proofs: [entry({ bad: { path: 'src/keep.ts', content: 'x' } })] }, root), /already exists/);
    assert.deepEqual(readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8'), 'export const ok = 1;\n', 'the real file survives');
    assert.throws(() => loadManifest({ proofs: [entry({ bad: { path: '../escape.ts', content: 'x' } })] }, root), /inside the root/);
    assert.throws(() => loadManifest({ proofs: [entry({ expectOutputContains: [] })] }, root), /at least the rule id/);
    assert.throws(() => loadManifest({ proofs: [] }, root), /non-empty/);
    assert.throws(() => prove({ proofs: [entry({ command: ['definitely-not-a-real-binary-xyz'] })] }, root), /could not run/);
    assert.throws(() => prove({ proofs: [entry({ mutation: { file: 'rule.json', find: 'nope', replace: 'x', command: ['node', '-e', '1'] } })] }, root), /exactly once/);

    const cli = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', cwd: root });
    assert.equal(cli(['--manifest', 'missing.json']).status, 2);
    writeFileSync(path.join(root, 'bad.json'), '{ nope');
    assert.equal(cli(['--manifest', 'bad.json']).status, 2);
    writeFileSync(path.join(root, 'ok.json'), JSON.stringify({ proofs: [entry()] }));
    const ok = cli(['--manifest', 'ok.json']);
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /1\/1 rules proven/);
    writeFileSync(path.join(root, 'weak.json'), JSON.stringify({ proofs: [entry({ command: ['node', 'noop.mjs'] })] }));
    assert.equal(cli(['--manifest', 'weak.json']).status, 1);
    assert.equal(cli([]).status, 2);
    assert.equal(cli(['--help']).status, 0);
  } finally {
    cleanup();
  }
});
