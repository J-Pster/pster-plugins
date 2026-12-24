import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, editedRange, selectFindings, formatFeedback, SCANNER_REL } from '../spec-edit-feedback.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, '..', 'spec-edit-feedback.mjs');
const REAL_SCANNER = join(HERE, '..', '..', ...SCANNER_REL);

let work;
let spec;
const SPEC_BODY = [
  "describe('fees', () => {", // 1
  "  it('returns the fee', () => {", // 2
  '    const r = svc.fee(100);', // 3
  '    expect(r).toBeDefined();', // 4
  '  });', // 5
  "  it('rejects negative amounts', () => {", // 6
  '    expect(() => svc.fee(-1)).toThrow(RangeError);', // 7
  '  });', // 8
  "  it('echoes', async () => {", // 9
  '    repo.find.mockResolvedValue(row);', // 10
  '    expect(await svc.get()).toBe(row);', // 11
  '  });', // 12
  '});', // 13
].join('\n');

const REPORT = (file) => ({
  tests: [
    { file, line: 2, title: 'returns the fee', class: 'WEAK_ONLY', flags: [] },
    { file, line: 6, title: 'rejects negative amounts', class: 'HAS_INDEPENDENT_ORACLE', flags: [] },
    { file, line: 9, title: 'echoes', class: 'ECHO_ONLY', flags: ['MOCKS_SUT'] },
  ],
});

/** A plugin root whose scanner behaves as `mode` says. */
function fakeRoot(mode) {
  const root = mkdtempSync(join(work, `root-${mode}-`));
  const p = join(root, ...SCANNER_REL);
  mkdirSync(dirname(p), { recursive: true });
  const bodies = {
    ok: `import { writeFileSync } from 'node:fs';
const a = process.argv.slice(2); const out = a[a.indexOf('--json') + 1];
writeFileSync(${JSON.stringify(join(root, 'argv.json'))}, JSON.stringify(a));
writeFileSync(out, JSON.stringify(${JSON.stringify(REPORT('__FILE__'))}).replaceAll('__FILE__', a[0].replace(/\\\\/g, '/')));
process.exit(1);`,
    clean: `import { writeFileSync } from 'node:fs';
const a = process.argv.slice(2); const out = a[a.indexOf('--json') + 1];
writeFileSync(out, JSON.stringify({ tests: [{ file: a[0], line: 2, title: 't', class: 'HAS_INDEPENDENT_ORACLE', flags: [] }, { file: a[0], line: 6, title: 'u', class: 'INTERACTION_ONLY', flags: [] }] }));`,
    crash: `throw new Error('boom');`,
    garbage: `import { writeFileSync } from 'node:fs';
const a = process.argv.slice(2); writeFileSync(a[a.indexOf('--json') + 1], '{oops');`,
    hang: `setInterval(() => {}, 1000);`,
  };
  writeFileSync(p, bodies[mode]);
  return root;
}

before(() => {
  work = mkdtempSync(join(tmpdir(), 'tq-fb-'));
  spec = join(work, 'fee.service.spec.ts');
  writeFileSync(spec, SPEC_BODY);
});
after(() => rmSync(work, { recursive: true, force: true }));

const edit = (file, extra = {}) =>
  JSON.stringify({
    session_id: 's',
    cwd: work,
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: file, old_string: 'x', new_string: '    expect(r).toBeDefined();', replace_all: false },
    tool_response: { filePath: file, success: true },
    tool_use_id: 't1',
    ...extra,
  });

describe('silent paths (never block, never noise)', () => {
  test('missing scanner: silent', () => {
    const root = mkdtempSync(join(work, 'empty-'));
    assert.deepEqual(run(edit(spec), { CLAUDE_PLUGIN_ROOT: root }), { stdout: '', code: 0 });
  });
  test('scanner crashes: silent', () => {
    assert.deepEqual(run(edit(spec), { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('crash') }), { stdout: '', code: 0 });
  });
  test('scanner writes invalid JSON: silent', () => {
    assert.deepEqual(run(edit(spec), { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('garbage') }), { stdout: '', code: 0 });
  });
  test('scanner hangs past the timeout: silent', () => {
    const t0 = Date.now();
    const r = run(edit(spec), { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('hang'), TQ_SCAN_TIMEOUT_MS: '500' });
    assert.deepEqual(r, { stdout: '', code: 0 });
    assert.ok(Date.now() - t0 < 5000);
  });
  test('only clean classes: silent', () => {
    const input = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: spec, content: SPEC_BODY } });
    assert.deepEqual(run(input, { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('clean') }), { stdout: '', code: 0 });
  });
  test('non-test file: scanner never spawned', () => {
    const prod = join(work, 'fee.service.ts');
    writeFileSync(prod, 'export const a = 1;');
    let spawned = 0;
    const r = run(edit(prod), { CLAUDE_PLUGIN_ROOT: fakeRoot('ok') }, { spawn: () => { spawned += 1; return {}; } });
    assert.equal(r.stdout, '');
    assert.equal(spawned, 0);
  });
  test('other tools and garbage stdin: silent', () => {
    assert.equal(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: spec } }), {}).stdout, '');
    assert.equal(run('nope', {}).stdout, '');
  });
  test('deleted file: silent', () => {
    assert.equal(run(edit(join(work, 'gone.spec.ts')), { CLAUDE_PLUGIN_ROOT: fakeRoot('ok') }).stdout, '');
  });
});

describe('feedback', () => {
  test('Edit reports only tests overlapping the edited lines, with file:line, class and fix', () => {
    const root = fakeRoot('ok');
    const r = run(edit(spec), { ...process.env, CLAUDE_PLUGIN_ROOT: root });
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
    const ctx = out.hookSpecificOutput.additionalContext;
    assert.match(ctx, /fee\.service\.spec\.ts:2 "returns the fee" WEAK_ONLY: existence-only oracle/);
    assert.doesNotMatch(ctx, /echoes/);
    assert.doesNotMatch(ctx, /rejects negative/);
    assert.match(ctx, /do not delete or skip/);
    // the scanner got exactly <file> --json <out>
    const argv = JSON.parse(readFileSync(join(root, 'argv.json'), 'utf8'));
    assert.equal(argv[0], spec);
    assert.equal(argv[1], '--json');
    assert.equal(argv.length, 3);
  });
  test('Write reports every flagged test, flags included', () => {
    const input = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: spec, content: SPEC_BODY } });
    const ctx = JSON.parse(run(input, { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('ok') }).stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /:2 "returns the fee" WEAK_ONLY/);
    assert.match(ctx, /:9 "echoes" ECHO_ONLY: .*; MOCKS_SUT: /);
    assert.doesNotMatch(ctx, /rejects negative/);
  });
  test('CLI through stdin prints one JSON object and exits 0', () => {
    const r = spawnSync(process.execPath, [HOOK], { input: edit(spec), encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: fakeRoot('ok') } });
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /WEAK_ONLY/);
  });
  test('CLI with a missing scanner exits 0 with no output', () => {
    const r = spawnSync(process.execPath, [HOOK], { input: edit(spec), encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: mkdtempSync(join(work, 'none-')) } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
  });
});

describe('helpers', () => {
  test('editedRange finds the new_string lines; ambiguous or replace_all means whole file', () => {
    assert.deepEqual(editedRange('Edit', { new_string: '    expect(r).toBeDefined();' }, SPEC_BODY), [4, 4]);
    assert.deepEqual(editedRange('Edit', { new_string: "  it('rejects negative amounts', () => {\n    expect" }, SPEC_BODY), [6, 7]);
    assert.equal(editedRange('Edit', { new_string: '  });' }, SPEC_BODY), null);
    assert.equal(editedRange('Edit', { new_string: '    expect(r).toBeDefined();', replace_all: true }, SPEC_BODY), null);
    assert.equal(editedRange('Write', { content: SPEC_BODY }, SPEC_BODY), null);
  });
  test('selectFindings matches Windows report paths against a Windows file path', () => {
    const report = { tests: [{ file: 'C:\\repo\\src\\a.spec.ts', line: 3, title: 't', class: 'INERT', flags: [] }] };
    assert.equal(selectFindings(report, 'c:\\repo\\src\\a.spec.ts', null).length, 1);
    assert.equal(selectFindings(report, 'C:\\repo\\src\\b.spec.ts', null).length, 0);
  });
  test('selectFindings accepts a report path relative to the file', () => {
    const report = { tests: [{ file: 'src/a.spec.ts', line: 3, title: 't', class: 'INERT', flags: [] }] };
    assert.equal(selectFindings(report, '/repo/src/a.spec.ts', null).length, 1);
  });
  test('PROD_IN_EXPECT on an otherwise clean test is reported', () => {
    const report = { tests: [{ file: '/r/a.spec.ts', line: 1, title: 't', class: 'HAS_INDEPENDENT_ORACLE', flags: ['PROD_IN_EXPECT'] }] };
    const f = selectFindings(report, '/r/a.spec.ts', null);
    assert.deepEqual(f[0].reasons, ['PROD_IN_EXPECT']);
    assert.match(formatFeedback('/r/a.spec.ts', f), /literal from the spec/);
  });
  test('feedback is capped at 8 lines plus a pointer', () => {
    const findings = Array.from({ length: 11 }, (_, i) => ({ line: i + 1, title: `t${i}`, reasons: ['INERT'] }));
    const text = formatFeedback('/r/a.spec.ts', findings);
    assert.equal((text.match(/^- \/r\/a\.spec\.ts:/gm) || []).length, 8);
    assert.match(text, /and 3 more/);
  });
});

describe('contract with the real hollow-scan.mjs (needs TS_MODULE)', () => {
  const skip = (!existsSync(REAL_SCANNER) && 'hollow-scan.mjs not present') || (!process.env.TS_MODULE && 'TS_MODULE not set');
  test('an inert test in a spec file produces INERT feedback', { skip }, () => {
    const f = join(work, 'inert.spec.ts');
    writeFileSync(f, "describe('a', () => {\n  it('does nothing', () => {\n    const x = 1 + 1;\n  });\n});\n");
    const input = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: f, content: '' } });
    const r = run(input, { ...process.env, CLAUDE_PLUGIN_ROOT: join(HERE, '..', '..') });
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /inert\.spec\.ts:2 "a > does nothing" INERT: cannot fail/);
  });
});
