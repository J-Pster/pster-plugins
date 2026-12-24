import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { diffLines, parseJsonLines, render } from './snapshot-check.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'snapshot-check.mjs');
const rec = (route) => JSON.stringify({ denies: true, route });

function fixture({ generated = [rec('POST /a'), rec('POST /b')], snapshot } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'snap-test-'));
  const set = (name, lines) => writeFileSync(path.join(dir, name), `${lines.join('\n')}\n`);
  set('generated.jsonl', generated);
  if (snapshot) set('snapshot.jsonl', snapshot);
  return {
    dir,
    set,
    read: () => readFileSync(path.join(dir, 'snapshot.jsonl'), 'utf8'),
    run: (extra = []) => {
      const result = spawnSync(process.execPath, [SCRIPT, '--snapshot=snapshot.jsonl', '--from=generated.jsonl', ...extra], { cwd: dir, encoding: 'utf8' });
      return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('an equal snapshot passes, key order inside a line does not matter', (t) => {
  const f = fixture({ generated: ['{"route":"POST /a","denies":true}', rec('POST /b')], snapshot: [rec('POST /a'), rec('POST /b')] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 0, result.out);
});

test('a removed protection and an added route both show up in the diff (exit 1) with the review instruction', (t) => {
  const f = fixture({ generated: [rec('POST /a'), rec('POST /new')], snapshot: [rec('POST /a'), rec('POST /b')] });
  t.after(f.cleanup);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.out, /- .*POST \/b/);
  assert.match(result.out, /\+ .*POST \/new/);
  assert.match(result.out, /Never regenerate it to silence a failure you have not read/);
});

test('--write refuses when lines are added unless --review is given', (t) => {
  const f = fixture({ generated: [rec('POST /a'), rec('POST /new')], snapshot: [rec('POST /a')] });
  t.after(f.cleanup);
  const refused = f.run(['--write']);
  assert.equal(refused.status, 1);
  assert.match(refused.out, /refusing to write: the diff ADDS 1 and REMOVES 0 line/);
  assert.equal(f.read().includes('POST /new'), false, 'the snapshot was not touched');
  const reviewed = f.run(['--write', '--review']);
  assert.equal(reviewed.status, 0, reviewed.out);
  assert.equal(f.read().includes('POST /new'), true);
});

test('--write on a removal-only diff is refused without --review (a removed line is a lost protection)', (t) => {
  const f = fixture({ generated: [rec('POST /b'), rec('POST /a')], snapshot: [rec('POST /a'), rec('POST /b'), rec('POST /gone')] });
  t.after(f.cleanup);
  const refused = f.run(['--write']);
  assert.equal(refused.status, 1);
  assert.match(refused.out, /refusing to write: the diff ADDS 0 and REMOVES 1 line/);
  assert.match(refused.out, /- .*POST \/gone/);
  assert.equal(f.read().includes('POST /gone'), true, 'the snapshot was not touched');
  const reviewed = f.run(['--write', '--review']);
  assert.equal(reviewed.status, 0, reviewed.out);
  assert.deepEqual(f.read().trim().split('\n').map((line) => JSON.parse(line).route), ['POST /a', 'POST /b']);
});

test('a snapshot with the right records in the wrong order fails on format and --write fixes it without --review', (t) => {
  const f = fixture({ generated: [rec('POST /a'), rec('POST /b')], snapshot: [rec('POST /b'), rec('POST /a')] });
  t.after(f.cleanup);
  const drift = f.run();
  assert.equal(drift.status, 1);
  assert.match(drift.out, /not in canonical form/);
  assert.equal(f.run(['--write']).status, 0);
  assert.equal(f.run().status, 0);
});

test('creating the first snapshot needs --write --review; a missing snapshot in check mode is a setup error', (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const missing = f.run();
  assert.equal(missing.status, 2);
  assert.match(missing.out, /snapshot not found/);
  assert.equal(f.run(['--write']).status, 1);
  assert.equal(f.run(['--write', '--review']).status, 0);
  assert.equal(f.run().status, 0);
});

test('empty generation, pretty-printed JSON, duplicates and a failing generator exit 2', (t) => {
  const empty = fixture({ generated: [''], snapshot: [rec('POST /a')] });
  t.after(empty.cleanup);
  assert.equal(empty.run().status, 2);
  const pretty = fixture({ snapshot: [rec('POST /a')] });
  t.after(pretty.cleanup);
  writeFileSync(path.join(pretty.dir, 'generated.jsonl'), '{\n  "route": "POST /a"\n}\n');
  const bad = pretty.run();
  assert.equal(bad.status, 2);
  assert.match(bad.out, /one object per line/);
  const dup = fixture({ generated: [rec('POST /a'), rec('POST /a')], snapshot: [rec('POST /a')] });
  t.after(dup.cleanup);
  assert.equal(dup.run().status, 2);
  const crash = fixture({ snapshot: [rec('POST /a')] });
  t.after(crash.cleanup);
  writeFileSync(path.join(crash.dir, 'gen.mjs'), 'process.exit(5);\n');
  const result = spawnSync(process.execPath, [SCRIPT, '--snapshot=snapshot.jsonl', '--generate=node gen.mjs'], { cwd: crash.dir, encoding: 'utf8' });
  assert.equal(result.status, 2);
});

test('--generate runs a node command and compares its stdout', (t) => {
  const f = fixture({ snapshot: [rec('POST /a'), rec('POST /b')] });
  t.after(f.cleanup);
  writeFileSync(path.join(f.dir, 'gen.mjs'), `console.log(${JSON.stringify(rec('POST /a'))});\nconsole.log(${JSON.stringify(rec('POST /b'))});\n`);
  const result = spawnSync(process.execPath, [SCRIPT, '--snapshot=snapshot.jsonl', '--generate=node gen.mjs'], { cwd: f.dir, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('option errors exit 2: both sources, neither, --review alone, unknown option', (t) => {
  const f = fixture({ snapshot: [rec('POST /a')] });
  t.after(f.cleanup);
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: f.dir, encoding: 'utf8' }).status;
  assert.equal(run(['--snapshot=snapshot.jsonl']), 2);
  assert.equal(run(['--snapshot=snapshot.jsonl', '--from=generated.jsonl', '--generate=node x']), 2);
  assert.equal(run(['--snapshot=snapshot.jsonl', '--from=generated.jsonl', '--review']), 2);
  assert.equal(run(['--snapshot=snapshot.jsonl', '--from=generated.jsonl', '--force']), 2);
});

test('helpers: parseJsonLines, diffLines, render', () => {
  assert.deepEqual(parseJsonLines('{"b":1,"a":2}\n\n', 'x'), ['{"a":2,"b":1}']);
  assert.throws(() => parseJsonLines('[1]', 'x'), /not a JSON object/);
  assert.deepEqual(diffLines(['a', 'b'], ['b', 'c']), { added: ['c'], removed: ['a'] });
  assert.equal(render(['b', 'a']), 'a\nb\n');
});
