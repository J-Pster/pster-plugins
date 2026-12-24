import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, run, rootTouchesSource, DEFAULTS, CONFIG_REL, PACK_MARKER } from '../blind-writer-guard.mjs';
import { toPosix } from '../lib/paths.mjs';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), '..', 'blind-writer-guard.mjs');
const AGENT = 'test-quality:blind-test-writer';

let proj; // POSIX form of the fixture project
let nativeProj;
let pack;
let outside;

function touch(rel, body = '') {
  const p = join(nativeProj, ...rel.split('/'));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
  return toPosix(p);
}

before(() => {
  nativeProj = realpathSync(mkdtempSync(join(tmpdir(), 'tq-guard-')));
  proj = toPosix(nativeProj);
  touch('package.json', '{}');
  touch('src/fees/fee.service.ts', 'export class FeeService { compute() { return 42; } }');
  touch('src/fees/fee.service.spec.ts', "it('x', () => {});");
  touch('src/fees/dto/create-fee.dto.ts', 'export class CreateFeeDto {}');
  touch('src/fees/fee.interface.ts', 'export interface Fee {}');
  touch('src/fees/fee.types.d.ts', 'export declare type X = 1;');
  touch('src/fees/testing/fee.builder.ts', 'export const b = 1;');
  touch('src/app/app.component.ts', 'x');
  touch('test/app.e2e-spec.ts', 'x');
  touch('test/jest-e2e.json', '{}');
  touch('test/helpers/db.ts', 'x');
  touch('docs/notes.md', 'x');
  touch('node_modules/lib/src/index.d.ts', 'x');
  const nativeOutside = realpathSync(mkdtempSync(join(tmpdir(), 'tq-pack-')));
  outside = toPosix(nativeOutside);
  pack = `${outside}/pack`;
  mkdirSync(join(nativeOutside, 'pack', 'src', 'fees'), { recursive: true });
  writeFileSync(join(nativeOutside, 'pack', PACK_MARKER), '{}');
  writeFileSync(join(nativeOutside, 'pack', 'src', 'fees', 'fee.service.ts'), 'export declare class FeeService {}');
});

after(() => {
  rmSync(nativeProj, { recursive: true, force: true });
  rmSync(dirname(pack), { recursive: true, force: true });
});

const env = () => ({ CLAUDE_PROJECT_DIR: nativeProj });
const call = (tool, tool_input, extra = {}) =>
  decide({ agent_type: AGENT, tool_name: tool, tool_input, cwd: proj, hook_event_name: 'PreToolUse', ...extra }, env());

describe('agent scoping', () => {
  test('main agent (no agent_type) is never touched, even on production source', () => {
    const r = run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: `${proj}/src/fees/fee.service.ts` }, cwd: proj }), env());
    assert.deepEqual(r, { stdout: '', code: 0 });
  });
  test('another subagent type is never touched', () => {
    for (const agent_type of ['Explore', 'general-purpose', 'test-quality:test-skeptic', 'blind-test-writer-helper']) {
      const r = run(JSON.stringify({ agent_type, tool_name: 'Write', tool_input: { file_path: `${proj}/src/x.ts` }, cwd: proj }), env());
      assert.equal(r.stdout, '', agent_type);
    }
  });
  test('decide() itself returns null for other agents', () => {
    const d = decide({ agent_type: 'Explore', tool_name: 'Read', tool_input: { file_path: `${proj}/src/fees/fee.service.ts` }, cwd: proj }, env());
    assert.equal(d, null);
  });
  test('a project-level copy named blind-test-writer is also guarded', () => {
    const r = decide({ agent_type: 'blind-test-writer', tool_name: 'Read', tool_input: { file_path: `${proj}/src/fees/fee.service.ts` }, cwd: proj }, env());
    assert.match(r, /production source/);
  });
});

describe('Read matrix', () => {
  const deny = ['src/fees/fee.service.ts', 'src/app/app.component.ts'];
  const allow = [
    'src/fees/fee.service.spec.ts',
    'src/fees/dto/create-fee.dto.ts',
    'src/fees/fee.interface.ts',
    'src/fees/fee.types.d.ts',
    'src/fees/testing/fee.builder.ts',
    'test/app.e2e-spec.ts',
    'test/helpers/db.ts',
    'docs/notes.md',
    'package.json',
    'node_modules/lib/src/index.d.ts',
  ];
  for (const rel of deny) {
    test(`denies ${rel}`, () => {
      const r = call('Read', { file_path: `${proj}/${rel}` });
      assert.match(r, /production source/);
      assert.match(r, /STOP:/);
    });
  }
  for (const rel of allow) {
    test(`allows ${rel}`, () => assert.equal(call('Read', { file_path: `${proj}/${rel}` }), null));
  }
  test('allows a file inside an interface pack even under a src/ segment', () => {
    assert.equal(call('Read', { file_path: `${pack}/src/fees/fee.service.ts` }), null);
  });
  test('a relative path is resolved against cwd before matching', () => {
    assert.match(call('Read', { file_path: 'src/fees/../fees/fee.service.ts' }), /production source/);
  });
});

describe('Grep and Glob', () => {
  test('Grep without path is denied', () => assert.match(call('Grep', { pattern: 'compute' }), /without a "path"/));
  test('Glob without path is denied', () => assert.match(call('Glob', { pattern: '**/*.ts' }), /without a "path"/));
  test('Grep on the project root (ancestor of src) is denied', () => {
    assert.match(call('Grep', { pattern: 'compute', path: proj }), /would search production source/);
  });
  test('Grep on a parent of the project is denied', () => {
    assert.match(call('Grep', { pattern: 'compute', path: dirname(proj) }), /would search production source/);
  });
  test('Grep inside src without a filter is denied', () => {
    assert.match(call('Grep', { pattern: 'compute', path: `${proj}/src/fees` }), /production source/);
  });
  test('Grep on one production file is denied', () => {
    assert.match(call('Grep', { pattern: 'compute', path: `${proj}/src/fees/fee.service.ts`, glob: '*.spec.ts' }), /production source/);
  });
  test('Grep on the test folder is allowed', () => assert.equal(call('Grep', { pattern: 'x', path: `${proj}/test` }), null));
  test('Grep on the interface pack is allowed', () => assert.equal(call('Grep', { pattern: 'x', path: pack }), null));
  test('Grep on a folder with no source below it is allowed', () => assert.equal(call('Grep', { pattern: 'x', path: `${proj}/docs` }), null));
  test('Grep from the root filtered to spec files is allowed', () => {
    assert.equal(call('Grep', { pattern: 'describe', path: proj, glob: '*.spec.ts' }), null);
    assert.equal(call('Grep', { pattern: 'describe', path: proj, glob: '**/*.{spec,test}.ts' }), null);
    assert.equal(call('Grep', { pattern: 'class', path: proj, glob: '*.dto.ts' }), null);
  });
  test('Grep from the root filtered to all .ts files is denied', () => {
    assert.match(call('Grep', { pattern: 'x', path: proj, glob: '*.ts' }), /production source/);
    assert.match(call('Grep', { pattern: 'x', path: proj, glob: '*.{ts,spec.ts}' }), /production source/);
  });
  test('Glob with a src pattern from the root is denied, a spec pattern is allowed', () => {
    assert.match(call('Glob', { pattern: 'src/**/*.ts', path: proj }), /production source/);
    assert.equal(call('Glob', { pattern: '**/*.spec.ts', path: proj }), null);
  });
  test('Glob with an absolute pattern into src is denied even without path', () => {
    assert.match(call('Glob', { pattern: `${proj}/src/**/*.ts` }), /production source/);
  });
  test('Glob with an absolute pattern into the test folder is allowed', () => {
    assert.equal(call('Glob', { pattern: `${proj}/test/**/*.ts` }), null);
  });
  test('relative Grep path resolves against cwd', () => {
    assert.match(call('Grep', { pattern: 'x', path: 'src' }), /production source/);
    assert.equal(call('Grep', { pattern: 'x', path: 'test' }), null);
  });
});

describe('bounded walk', () => {
  test('a tree larger than the walk limit counts as touching source (fail closed)', () => {
    const cfg = { ...DEFAULTS };
    assert.equal(rootTouchesSource(`${proj}/docs`, cfg, proj, '', true, { maxDirs: 0 }), false); // docs has no subfolders
    assert.equal(rootTouchesSource(`${proj}/test`, cfg, proj, '', true), false);
    assert.equal(rootTouchesSource(`${proj}/test`, cfg, proj, '', true, { maxDirs: 0 }), true);
  });
  test('source deeper than the depth limit is not seen; the default depth reaches src/ two levels down', () => {
    const cfg = { ...DEFAULTS };
    mkdirSync(join(dirname(pack), 'deep', 'repo', 'src'), { recursive: true });
    const root = `${outside}/deep`;
    assert.equal(rootTouchesSource(root, cfg, root, '', true, { maxDepth: 1 }), false);
    assert.equal(rootTouchesSource(root, cfg, root, '', true), true);
  });
});

describe('Edit and Write matrix', () => {
  const allow = [
    'src/fees/fee.service.spec.ts',
    'src/fees/new-rule.spec.ts',
    'test/app.e2e-spec.ts',
    'test/helpers/db.ts',
    'src/fees/testing/fee.builder.ts',
    'src/__tests__/screen.test.tsx',
    'src/fees/fee.fixture.ts',
  ];
  const deny = [
    'src/fees/fee.service.ts',
    'src/fees/dto/create-fee.dto.ts',
    'docs/notes.md',
    'package.json',
    'test/jest-e2e.json',
    'jest.config.ts',
    'src/setupTests.ts',
    'tsconfig.spec.json',
    'stryker.conf.mjs',
    CONFIG_REL,
  ];
  for (const tool of ['Edit', 'Write']) {
    for (const rel of allow) {
      test(`${tool} allows ${rel}`, () => assert.equal(call(tool, { file_path: `${proj}/${rel}` }), null));
    }
    for (const rel of deny) {
      test(`${tool} denies ${rel}`, () => assert.match(call(tool, { file_path: `${proj}/${rel}` }), /may only create or edit test files/));
    }
  }
  test('writing into the interface pack is denied', () => {
    assert.match(call('Write', { file_path: `${pack}/new.spec.ts` }), /interface pack/);
  });
});

describe('Windows-style paths', () => {
  const win = (tool, tool_input) =>
    decide({ agent_type: AGENT, tool_name: tool, tool_input, cwd: 'C:\\repo' }, { CLAUDE_PROJECT_DIR: 'C:\\repo' }, { fsOk: false });
  test('Read of C:\\repo\\src\\x.service.ts is denied', () => {
    assert.match(win('Read', { file_path: 'C:\\repo\\src\\fees\\fee.service.ts' }), /production source/);
  });
  test('Read of a spec with backslashes is allowed', () => {
    assert.equal(win('Read', { file_path: 'C:\\repo\\src\\fees\\fee.service.spec.ts' }), null);
  });
  test('drive letter and folder case do not bypass the guard', () => {
    assert.match(win('Read', { file_path: 'c:\\REPO\\SRC\\fees\\fee.service.ts' }), /production source/);
  });
  test('Write to a production file with backslashes is denied, to a spec is allowed', () => {
    assert.match(win('Write', { file_path: 'C:\\repo\\src\\fees\\fee.service.ts' }), /may only/);
    assert.equal(win('Write', { file_path: 'C:\\repo\\src\\fees\\fee.service.spec.ts' }), null);
  });
  test('Grep on the repo root given with backslashes is denied', () => {
    assert.match(win('Grep', { pattern: 'x', path: 'C:\\repo' }), /production source/);
  });
  test('Grep on C:\\repo\\test is allowed', () => {
    assert.equal(win('Grep', { pattern: 'x', path: 'C:\\repo\\test' }), null);
  });
  test('relative Windows path resolves against a Windows cwd', () => {
    assert.match(win('Read', { file_path: 'src\\fees\\fee.service.ts' }), /production source/);
  });
});

describe('config', () => {
  test('custom sourceGlobs replace the defaults and extraReadAllowGlobs extend them', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tq-guard-cfg-')));
    try {
      mkdirSync(join(dir, '.test-quality'));
      writeFileSync(
        join(dir, ...CONFIG_REL.split('/')),
        JSON.stringify({ sourceGlobs: ['**/server/**'], extraReadAllowGlobs: ['**/*.schema.ts'] }),
      );
      const d = (p) => decide({ agent_type: AGENT, tool_name: 'Read', tool_input: { file_path: p }, cwd: toPosix(dir) }, { CLAUDE_PROJECT_DIR: dir });
      assert.match(d(`${toPosix(dir)}/server/a.ts`), /production source/);
      assert.equal(d(`${toPosix(dir)}/server/a.schema.ts`), null);
      assert.equal(d(`${toPosix(dir)}/src/a.ts`), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('a malformed config fails closed for the blind writer only', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tq-guard-bad-')));
    try {
      mkdirSync(join(dir, '.test-quality'));
      writeFileSync(join(dir, ...CONFIG_REL.split('/')), '{not json');
      const blind = run(JSON.stringify({ agent_type: AGENT, tool_name: 'Read', tool_input: { file_path: `${toPosix(dir)}/docs/a.md` }, cwd: dir }), { CLAUDE_PROJECT_DIR: dir });
      assert.equal(JSON.parse(blind.stdout).hookSpecificOutput.permissionDecision, 'deny');
      const main = run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: `${toPosix(dir)}/docs/a.md` }, cwd: dir }), { CLAUDE_PROJECT_DIR: dir });
      assert.equal(main.stdout, '');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CLI through stdin, as Claude Code calls it', () => {
  const cli = (payload) =>
    spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: nativeProj } });
  test('deny prints one PreToolUse JSON object and exits 0', () => {
    const r = cli({
      session_id: 's',
      transcript_path: '/t.jsonl',
      cwd: nativeProj,
      hook_event_name: 'PreToolUse',
      agent_id: 'a1',
      agent_type: AGENT,
      tool_name: 'Read',
      tool_input: { file_path: join(nativeProj, 'src', 'fees', 'fee.service.ts') },
      tool_use_id: 'toolu_1',
    });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /blind test writer/);
  });
  test('allow prints nothing (never "allow", so permission prompts still apply)', () => {
    const r = cli({ cwd: nativeProj, hook_event_name: 'PreToolUse', agent_type: AGENT, tool_name: 'Read', tool_input: { file_path: join(nativeProj, 'src', 'fees', 'fee.service.spec.ts') } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
  });
  test('garbage stdin exits 0 silently', () => {
    const r = spawnSync(process.execPath, [GUARD], { input: 'not json', encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });
});
