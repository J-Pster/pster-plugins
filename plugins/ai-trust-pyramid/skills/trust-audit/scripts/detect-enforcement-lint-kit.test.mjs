import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectEnforcement } from './detect-enforcement.mjs';

function repo(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'detect-enf-lk-'));
  mkdirSync(path.join(root, '.git', 'hooks'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'config'), '[core]\n');
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const BASELINE = { enabledRules: ['a/one', 'a/two'], violations: { 'src/x.ts': { 'a/one': 3 } } };

test('a lint-kit repo: the gate is named with its version and commands, configs and baselines are L2 evidence, the vendored kit is not', () => {
  const { root, cleanup } = repo({
    'lint-kit.config.json': { adapter: 'oxlint' },
    'lint-baseline.json': BASELINE,
    'tools/lint-kit/VERSION.json': { tag: 'v1.19.1', commit: 'abc123', sha256: 'x' },
    'tools/lint-kit/plugins/property.test.mjs': '// kit-owned test, not the repo\'s verification\n',
    'tools/lint-kit/config/inventory.json': '{}',
    'package.json': { scripts: { lint: 'node tools/lint-kit/src/ratchet.mjs --mode=check', 'lint:update': 'node tools/lint-kit/src/ratchet.mjs --mode=update' } },
  });
  try {
    const result = detectEnforcement(root);
    assert.equal(result.gate.layout, 'lint-kit');
    assert.equal(result.gate.version, '1.19.1');
    assert.equal(result.gate.check, 'npm run lint');
    assert.equal(result.gate.update, 'npm run lint:update');
    assert.equal(result.gate.rulesDoc, null);
    assert.ok(result.levels.L2.some((item) => item.kind === 'lint-config' && item.tool === 'lint-kit' && item.file === 'lint-kit.config.json'));
    const baseline = result.levels.L2.find((item) => item.kind === 'baseline');
    assert.equal(baseline.file, 'lint-baseline.json');
    assert.match(baseline.detail, /2 enabled rules, 3 frozen violations/);
    assert.deepEqual(result.levels.L3, [], 'tests inside the vendored kit are not verification of the repo');
    const vendored = result.levels.state.find((item) => item.kind === 'vendored-kit');
    assert.equal(vendored.file, 'tools/lint-kit/VERSION.json');
    assert.match(vendored.detail, /^lint-kit 1\.19\.1 \(abc123\)$/);
  } finally {
    cleanup();
  }
});

test('a trust-kit repo reports its gate, and a repo with both layouts gets a warning instead of a guess', () => {
  const trust = repo({ 'trust-kit.config.json': { adapter: 'pattern' }, 'trust-baseline.json': BASELINE, 'tools/trust-kit/VERSION.json': { version: '0.2.0', sourceId: 'ai-trust-pyramid@0.2.0', sha256: 'x' }, 'tools/trust-kit/rules-doc.mjs': '// doc' });
  const both = repo({ 'trust-kit.config.json': { adapter: 'pattern' }, 'lint-kit.config.json': { adapter: 'oxlint' } });
  try {
    const result = detectEnforcement(trust.root);
    assert.equal(result.gate.layout, 'trust-kit');
    assert.equal(result.gate.rulesDoc, 'node tools/trust-kit/rules-doc.mjs --check');
    const conflict = detectEnforcement(both.root);
    assert.equal(conflict.gate, null);
    assert.ok(conflict.warnings.some((warning) => /gate layout: .*two layouts/.test(warning)));
  } finally {
    trust.cleanup();
    both.cleanup();
  }
});

test('a repo with no gate has gate null and the existing "no vendored kit" state line', () => {
  const { root, cleanup } = repo({ 'README.md': '# x' });
  try {
    const result = detectEnforcement(root);
    assert.equal(result.gate, null);
    assert.ok(result.levels.state.some((item) => item.kind === 'vendored-kit' && /no vendored kit/.test(item.detail)));
  } finally {
    cleanup();
  }
});
