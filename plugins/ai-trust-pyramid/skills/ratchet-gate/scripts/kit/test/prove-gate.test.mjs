import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { KitError } from '../lib/cli.mjs';
import { SCENARIO_IDS, buildFixture, deriveProbe, main, neutralLine, proveRepo, sampleFromRegex } from '../../prove-gate.mjs';

const EM = String.fromCharCode(0x2014);
const exits2 = (error) => error instanceof KitError && error.code === 2;

const capture = async (fn) => {
  const lines = [];
  const log = console.log;
  const error = console.error;
  console.log = (...args) => lines.push(args.join(' '));
  console.error = () => {};
  try {
    return { code: await fn(), out: lines.join('\n') };
  } finally {
    console.log = log;
    console.error = error;
  }
};

test('sampleFromRegex produces a string the real regex accepts', () => {
  const patterns = [
    [EM, ''],
    ['\\d{12}', ''],
    ['FOO|BAR', ''],
    ['[A-Z]{3}-\\d+', ''],
    ['\\bpassword\\s*=\\s*"[^"]+"', 'i'],
    ['(?:foo|bar)baz?', ''],
    ['\\u2014', ''],
  ];
  for (const [pattern, flags] of patterns) {
    const sample = sampleFromRegex(pattern, flags);
    assert.notEqual(sample, null, pattern);
    assert.ok(new RegExp(pattern, flags).test(sample), `${pattern} -> ${JSON.stringify(sample)}`);
  }
  assert.equal(sampleFromRegex('\\u2014'), EM);
  assert.match(sampleFromRegex('\\d{12}'), /^\d{12}$/);
});

test('neutralLine uses the comment syntax of the extension and never a violation marker', () => {
  assert.equal(neutralLine('.py', 'x'), '# x');
  assert.equal(neutralLine('.scss', 'x'), '/* x */');
  assert.equal(neutralLine('.md', 'x'), '<!-- x -->');
  assert.equal(neutralLine('.sql', 'x'), '-- x');
  assert.equal(neutralLine('.ts', 'x'), '// x');
  assert.equal(neutralLine('.txt', 'x'), 'x');
});

test('deriveProbe samples the first pattern rule, honours a proof block and gives up on an empty rule list', () => {
  const rule = { id: 'text/no-em-dash', pattern: EM, include: ['**/*.md'] };
  const probe = deriveProbe({ adapter: 'pattern', roots: ['docs'], extensions: [], rules: [rule] });
  assert.equal(probe.rule, 'text/no-em-dash');
  assert.equal(probe.content, EM);
  assert.match(probe.file, /^docs\/trust-probe-a\.md$/);
  const proof = deriveProbe({ adapter: 'depcruise', roots: ['src'], extensions: ['.ts'], proof: { file: 'src/x.ts', content: 'import "./y";', rule: 'no-cycles' } });
  assert.equal(proof.kind, 'proof');
  assert.equal(proof.rule, 'no-cycles');
  assert.equal(deriveProbe({ adapter: 'pattern', roots: ['src'], extensions: [], rules: [] }), null);
});

test('the scenario list covers the acceptance bypasses', () => {
  assert.equal(new Set(SCENARIO_IDS).size, SCENARIO_IDS.length);
  assert.ok(SCENARIO_IDS.length >= 20);
  assert.ok(SCENARIO_IDS.includes('partial-staging'));
});

test('proving a directory with no kit config exits 2: nothing to prove is not a pass', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trust-kit-prove-empty-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => proveRepo({ repo: dir }), exits2);
});

test('main needs exactly one of --repo or --fixture', async () => {
  await assert.rejects(() => main([], process.cwd()), exits2);
  await assert.rejects(() => main(['--repo', '.', '--fixture'], process.cwd()), exits2);
});

test('on a generated fixture repo every applicable scenario passes and none is skipped (acceptance 11.1 item 5)', { timeout: 280000 }, async () => {
  const { code, out } = await capture(() => main(['--fixture', '--json'], process.cwd()));
  const report = JSON.parse(out);
  const all = report.proved.flatMap((entry) => entry.results);
  assert.equal(code, 0, JSON.stringify(all.filter((item) => item.status !== 'PASS' && item.status !== 'N/A')));
  assert.equal(report.ok, true);
  assert.ok(all.filter((item) => item.status === 'PASS').length >= 15);
  assert.deepEqual(all.filter((item) => item.status === 'FAIL' || item.status === 'SKIPPED'), []);
});

test('a gate that freezes but never blocks is caught: the proof reports FAIL and exits 1', { timeout: 280000 }, async (t) => {
  const fixture = await buildFixture();
  t.after(fixture.cleanup);
  const kit = path.join(fixture.dir, 'tools/trust-kit');
  renameSync(path.join(kit, 'ratchet.mjs'), path.join(kit, 'ratchet-real.mjs'));
  writeFileSync(
    path.join(kit, 'ratchet.mjs'),
    [
      "import { spawnSync } from 'node:child_process';",
      "import { fileURLToPath } from 'node:url';",
      'const args = process.argv.slice(2);',
      "const real = fileURLToPath(new URL('./ratchet-real.mjs', import.meta.url));",
      "const result = spawnSync(process.execPath, [real, ...args], { stdio: 'inherit' });",
      "process.exit(args.includes('--mode=update') ? (result.status ?? 2) : 0);",
      '',
    ].join('\n'),
  );
  const proved = proveRepo({ repo: fixture.dir });
  const failed = proved.flatMap((entry) => entry.results).filter((item) => item.status === 'FAIL');
  assert.ok(failed.length > 0, 'at least one scenario must report FAIL');
  const { code } = await capture(() => main(['--repo', fixture.dir], process.cwd()));
  assert.equal(code, 1);
});
