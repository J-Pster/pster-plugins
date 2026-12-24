import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BurnError, delegateToLintKit } from './lib/burn-report-data.mjs';
import { main as burnDown } from './burn-down.mjs';
import { main as burnReport } from './burn-report.mjs';

function lintKitRepo(t, { withTools = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'burn-lk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const put = (relative, text) => {
    mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    writeFileSync(path.join(dir, relative), text);
  };
  put('lint-kit.config.json', '{ "adapter": "oxlint" }');
  put('lint-baseline.json', '{ "enabledRules": [], "violations": {} }');
  put('tools/lint-kit/VERSION.json', '{ "tag": "v1.19.1", "commit": "abc", "sha256": "x" }');
  if (withTools) {
    // The vendored tools echo their arguments to a file and exit with the code in --exit=<n>, so the test sees exactly what was delegated.
    const body = "import fs from 'node:fs';\nconst args = process.argv.slice(2);\nfs.writeFileSync('delegated.json', JSON.stringify({ tool: process.argv[1].split(/[\\\\/]/).pop(), args }));\nconst code = args.find((a) => a.startsWith('--exit='));\nprocess.exit(code ? Number(code.slice(7)) : 0);\n";
    put('tools/lint-kit/src/burn-down.mjs', body);
    put('tools/lint-kit/src/burn-report.mjs', body);
  }
  return dir;
}

const readDelegated = (dir) => JSON.parse(readFileSync(path.join(dir, 'delegated.json'), 'utf8'));

test('on a lint-kit repo burn-down and burn-report run the vendored tools with the caller arguments, minus --kit-dir', async (t) => {
  const dir = lintKitRepo(t);
  assert.equal(await burnDown(['src/meetings', '--dry-run', '--kit-dir=ignored', '--config=lint-kit.text.json'], dir), 0);
  assert.deepEqual(readDelegated(dir), { tool: 'burn-down.mjs', args: ['src/meetings', '--dry-run', '--config=lint-kit.text.json'] });
  assert.equal(await burnReport(['--top=5', '--kit-dir', 'ignored', '--exit=3'], dir), 3, 'the exit code of the vendored tool is the exit code');
  assert.deepEqual(readDelegated(dir), { tool: 'burn-report.mjs', args: ['--top=5', '--exit=3'] });
});

test('a lint-kit repo whose vendored kit lacks the tool fails loud with exit 2 and never falls back to the plugin copy', async (t) => {
  const dir = lintKitRepo(t, { withTools: false });
  await assert.rejects(() => burnReport([], dir), (error) => error instanceof BurnError && error.code === 2 && /no burn-report\.mjs[\s\S]*only works on a trust-kit repo/.test(error.message));
});

test('delegateToLintKit returns null for a trust-kit repo and for a repo with no gate, and --help is not delegated', async (t) => {
  const none = mkdtempSync(path.join(tmpdir(), 'burn-none-'));
  t.after(() => rmSync(none, { recursive: true, force: true }));
  assert.equal(delegateToLintKit({ cwd: none, tool: 'burn-report', argv: [] }), null);
  writeFileSync(path.join(none, 'trust-kit.config.json'), '{}');
  assert.equal(delegateToLintKit({ cwd: none, tool: 'burn-report', argv: [] }), null);
  const dir = lintKitRepo(t);
  assert.equal(await burnReport(['--help'], dir), 0);
  assert.throws(() => delegateToLintKit({ cwd: (writeFileSync(path.join(dir, 'trust-kit.config.json'), '{}'), dir), tool: 'burn-report', argv: [] }), (error) => error instanceof BurnError && /two layouts/.test(error.message));
});
