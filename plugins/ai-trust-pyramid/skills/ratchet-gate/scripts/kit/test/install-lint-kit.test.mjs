import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { install, main } from '../../install.mjs';
import { proveRepo } from '../../prove-gate.mjs';

function lintKitRepo(t, extra = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-install-lk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  const files = {
    'lint-kit.config.json': { adapter: 'oxlint' },
    'lint-baseline.json': { enabledRules: ['a/one'], violations: {} },
    'tools/lint-kit/VERSION.json': { tag: 'v1.19.1', commit: 'abc', sha256: 'x' },
    'package.json': { scripts: { lint: 'node tools/lint-kit/src/ratchet.mjs --mode=check', 'lint:update': 'node tools/lint-kit/src/ratchet.mjs --mode=update' } },
    'src/index.js': 'export const a = 1;\n',
    ...extra,
  };
  for (const [relative, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), typeof text === 'string' ? text : JSON.stringify(text));
  }
  return dir;
}
const listFiles = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((name) => !name.startsWith('.git')).sort();

test('install on a lint-kit repo reports the existing gate, writes nothing and does not run the freeze', async (t) => {
  const dir = lintKitRepo(t);
  const before = listFiles(dir);
  const result = await install({ repo: dir, adapters: ['pattern'] });
  assert.equal(result.refused, true);
  assert.equal(result.layout, 'lint-kit');
  assert.equal(result.kitVersion, '1.19.1');
  assert.deepEqual(result.actions, []);
  assert.match(result.nextSteps.join('\n'), /already has the lint-kit gate \(kit 1\.19\.1 in tools\/lint-kit\//);
  assert.match(result.nextSteps.join('\n'), /`npm run lint`/);
  assert.match(result.nextSteps.join('\n'), /`npm run lint:update`/);
  assert.deepEqual(listFiles(dir), before);
  assert.equal(existsSync(path.join(dir, 'tools', 'trust-kit')), false);
});

test('the CLI exits 1 with guidance on a lint-kit repo, and --json says ok: false with the layout', async (t) => {
  const dir = lintKitRepo(t);
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    assert.equal(await main(['--repo', dir, '--json']), 1);
  } finally {
    console.log = original;
  }
  const json = JSON.parse(lines.join('\n'));
  assert.equal(json.ok, false);
  assert.equal(json.refused, true);
  assert.equal(json.layout, 'lint-kit');
});

test('a repo with files of both layouts is a setup error (exit 2) naming both', async (t) => {
  const dir = lintKitRepo(t, { 'trust-kit.config.json': { adapter: 'pattern' } });
  await assert.rejects(() => install({ repo: dir }), (error) => error instanceof KitError && error.code === 2 && /two layouts[\s\S]*trust-kit[\s\S]*lint-kit/.test(error.message));
});

test('prove-gate refuses a lint-kit repo with the way to prove that gate by hand, and a both-layouts repo with exit 2', (t) => {
  const dir = lintKitRepo(t);
  assert.throws(() => proveRepo({ repo: dir }), (error) => error instanceof KitError && error.code === 2 && /uses the lint-kit gate[\s\S]*`npm run lint`[\s\S]*guard-baseline\.mjs --mode=ci/.test(error.message));
  const both = lintKitRepo(t, { 'trust-kit.config.json': { adapter: 'pattern' } });
  assert.throws(() => proveRepo({ repo: both }), (error) => error instanceof KitError && error.code === 2 && /two layouts/.test(error.message));
});
