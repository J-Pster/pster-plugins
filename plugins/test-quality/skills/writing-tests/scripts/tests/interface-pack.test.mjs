import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildPack, stripBodies, parseArgs, collect, MARKER, main } from '../interface-pack.mjs';
import { decide, PACK_MARKER } from '../../../../hooks/blind-writer-guard.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'interface-pack.mjs');
let ts = null;
try {
  if (process.env.TS_MODULE) ts = createRequire(import.meta.url)(process.env.TS_MODULE);
} catch {
  ts = null;
}
const needTs = ts ? false : 'TS_MODULE not set (path to an installed typescript)';

const SERVICE = `import { CreateFeeDto } from './dto/create-fee.dto';

/** Computes platform fees. */
export class FeeService {
  constructor(private readonly rate: number) {}

  /** Fee in cents for an amount in cents. */
  feeFor(amountCents: number) {
    if (amountCents < 0) throw new RangeError('SECRET_BRANCH negative');
    return Math.round(amountCents * this.rate) + 30;
  }

  async create(dto: CreateFeeDto): Promise<{ id: string; cents: number }> {
    const cents = this.feeFor(dto.amountCents);
    return { id: 'SECRET_ID', cents };
  }

  private audit(msg: string): void {
    console.log('SECRET_LOG', msg);
  }
}

export function label(cents: number): string {
  return 'SECRET_LABEL' + cents;
}

const internalTable = { SECRET_TABLE: 1 };
`;

const DTO = `import { IsInt, Max, Min } from 'class-validator';

export class CreateFeeDto {
  @IsInt()
  @Min(0)
  @Max(100000)
  amountCents!: number;
}
`;

let work;
let repo;
let outBase;

before(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'tq-pack-test-')));
  repo = join(work, 'repo');
  mkdirSync(join(repo, 'src', 'fees', 'dto'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), '{"name":"fixture"}');
  writeFileSync(join(repo, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'commonjs', strict: true, experimentalDecorators: true } }));
  writeFileSync(join(repo, 'src', 'fees', 'fee.service.ts'), SERVICE);
  writeFileSync(join(repo, 'src', 'fees', 'dto', 'create-fee.dto.ts'), DTO);
  writeFileSync(join(repo, 'src', 'fees', 'fee.service.spec.ts'), "it('x', () => {});");
  writeFileSync(join(repo, 'src', 'fees', 'fee.contract.json'), '{"type":"object"}');
  outBase = join(work, 'out');
});
after(() => {
  // files are read-only; force removal works on POSIX, and Windows allows deleting read-only files through rmSync's retry
  spawnSync(process.execPath, ['-e', `const fs=require('fs');const w=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=require('path').join(d,e.name);e.isDirectory()?w(p):fs.chmodSync(p,0o644)}};try{w(${JSON.stringify(work)})}catch{}`]);
  rmSync(work, { recursive: true, force: true });
});

describe('without typescript', () => {
  test('parseArgs reads inputs and options and rejects bad modes', () => {
    const o = parseArgs(['src/a', '--out', '/tmp/x', '--mode', 'isolated', '--verbatim', '**/*.entity.ts', 'src/b']);
    assert.deepEqual(o.inputs, ['src/a', 'src/b']);
    assert.equal(o.out, '/tmp/x');
    assert.equal(o.mode, 'isolated');
    assert.deepEqual(o.verbatim, ['**/*.entity.ts']);
    assert.throws(() => parseArgs(['--mode', 'magic']), /program or isolated/);
    assert.throws(() => parseArgs(['--out']), /needs a value/);
    assert.throws(() => parseArgs(['--nope']), /Unknown option/);
  });
  test('collect walks a module dir, keeps sources and contracts, skips tests', () => {
    const { files, skipped } = collect([join(repo, 'src', 'fees')]);
    const names = files.map((f) => f.split(/[\\/]/).pop()).sort();
    assert.deepEqual(names, ['create-fee.dto.ts', 'fee.contract.json', 'fee.service.ts']);
    assert.deepEqual(skipped.map((s) => s.file.split(/[\\/]/).pop()), ['fee.service.spec.ts']);
  });
  test('CLI: missing typescript exits 3 with a hint', () => {
    const empty = mkdtempSync(join(work, 'nots-'));
    writeFileSync(join(empty, 'a.ts'), 'export const a = 1;');
    const env = { ...process.env, TS_MODULE: join(empty, 'missing-typescript') };
    const r = spawnSync(process.execPath, [SCRIPT, join(empty, 'a.ts'), '--root', empty], { cwd: empty, encoding: 'utf8', env });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /cannot resolve "typescript".*TS_MODULE/);
  });
  test('CLI: no inputs exits 2', () => {
    const lines = [];
    assert.equal(main([], { stdout: { write: () => {} }, stderr: { write: (s) => lines.push(s) } }), 2);
    assert.match(lines.join(''), /no inputs/);
  });
  test('the pack marker name is the one the blind-writer guard looks for', () => assert.equal(MARKER, PACK_MARKER));
});

describe('with typescript', { skip: needTs }, () => {
  let pack;
  before(() => {
    pack = buildPack({ ts, inputs: [join(repo, 'src', 'fees')], root: repo, out: join(outBase, 'p1') });
  });

  test('program mode emits signatures with inferred types and no bodies', () => {
    const d = readFileSync(join(pack.out, 'src', 'fees', 'fee.service.d.ts'), 'utf8');
    assert.match(d, /export declare class FeeService/);
    assert.match(d, /constructor\(rate: number\);/);
    assert.match(d, /feeFor\(amountCents: number\): number;/, 'return type inferred');
    assert.match(d, /create\(dto: CreateFeeDto\): Promise<\{\s*id: string;\s*cents: number;\s*\}>;/);
    assert.match(d, /export declare function label\(cents: number\): string;/);
    assert.match(d, /Fee in cents for an amount in cents/, 'JSDoc kept');
    assert.doesNotMatch(d, /SECRET_/, 'no implementation text leaks');
    assert.doesNotMatch(d, /internalTable/, 'non-exported values dropped');
    assert.equal(pack.entries.find((e) => e.source === 'src/fees/fee.service.ts').mode, 'program');
  });

  test('DTOs and contracts are copied verbatim, decorators included', () => {
    assert.equal(readFileSync(join(pack.out, 'src', 'fees', 'dto', 'create-fee.dto.ts'), 'utf8'), DTO);
    assert.equal(readFileSync(join(pack.out, 'src', 'fees', 'fee.contract.json'), 'utf8'), '{"type":"object"}');
  });

  test('spec files are not in the pack and are listed as skipped', () => {
    assert.ok(!existsSync(join(pack.out, 'src', 'fees', 'fee.service.spec.ts')));
    assert.ok(!existsSync(join(pack.out, 'src', 'fees', 'fee.service.spec.d.ts')));
    assert.deepEqual(pack.skipped, [{ file: 'src/fees/fee.service.spec.ts', why: 'test file' }]);
  });

  test('README lists every included file with its mode, and the skipped ones', () => {
    const md = readFileSync(join(pack.out, 'README.md'), 'utf8');
    assert.match(md, /\| `src\/fees\/fee\.service\.ts` \| `src\/fees\/fee\.service\.d\.ts` \| program \|/);
    assert.match(md, /\| `src\/fees\/dto\/create-fee\.dto\.ts` \| `src\/fees\/dto\/create-fee\.dto\.ts` \| verbatim \|/);
    assert.match(md, /## Skipped[\s\S]*fee\.service\.spec\.ts`: test file/);
    const marker = JSON.parse(readFileSync(join(pack.out, MARKER), 'utf8'));
    assert.equal(marker.files.length, 3);
    assert.equal(marker.root, repo);
  });

  test('output files are read-only', { skip: process.platform === 'win32' && 'POSIX mode bits' }, () => {
    for (const f of ['README.md', MARKER, 'src/fees/fee.service.d.ts']) {
      assert.equal(statSync(join(pack.out, ...f.split('/'))).mode & 0o222, 0, f);
    }
  });

  test('regenerating into an existing pack replaces it; a foreign non-empty dir is refused', () => {
    const again = buildPack({ ts, inputs: [join(repo, 'src', 'fees', 'fee.service.ts')], root: repo, out: pack.out });
    assert.equal(again.entries.length, 1);
    assert.ok(!existsSync(join(pack.out, 'src', 'fees', 'dto', 'create-fee.dto.ts')));
    const foreign = join(outBase, 'foreign');
    mkdirSync(foreign, { recursive: true });
    writeFileSync(join(foreign, 'keep.txt'), 'mine');
    assert.throws(() => buildPack({ ts, inputs: [join(repo, 'src')], root: repo, out: foreign }), /Refusing to write/);
    assert.equal(readFileSync(join(foreign, 'keep.txt'), 'utf8'), 'mine');
    pack = buildPack({ ts, inputs: [join(repo, 'src', 'fees')], root: repo, out: join(outBase, 'p1') });
  });

  test('isolated mode works without type inference and records the diagnostics', { skip: typeof ts.transpileDeclaration !== 'function' && 'TS < 5.5' }, () => {
    const p = buildPack({ ts, inputs: [join(repo, 'src', 'fees')], root: repo, out: join(outBase, 'iso'), mode: 'isolated' });
    const e = p.entries.find((x) => x.source === 'src/fees/fee.service.ts');
    assert.equal(e.mode, 'isolated');
    assert.ok(e.diagnostics.some((m) => /return type/i.test(m)), e.diagnostics.join('\n'));
    const d = readFileSync(join(p.out, 'src', 'fees', 'fee.service.d.ts'), 'utf8');
    assert.match(d, /export declare function label\(cents: number\): string;/);
    assert.doesNotMatch(d, /SECRET_/);
  });

  test('stripped fallback when no declaration emitter exists: signatures kept, bodies gone', () => {
    const noDecl = { ...ts, transpileDeclaration: undefined };
    const p = buildPack({ ts: noDecl, inputs: [join(repo, 'src', 'fees', 'fee.service.ts')], root: repo, out: join(outBase, 'strip'), mode: 'isolated' });
    assert.equal(p.entries[0].mode, 'stripped');
    const d = readFileSync(join(p.out, 'src', 'fees', 'fee.service.d.ts'), 'utf8');
    assert.match(d, /feeFor\(amountCents: number\);/);
    assert.match(d, /constructor\(private readonly rate: number\);/);
    assert.match(d, /export function label\(cents: number\): string;/);
    assert.doesNotMatch(d, /SECRET_/);
  });

  test('stripBodies drops executable initializers but keeps types and literals', () => {
    const out = stripBodies(ts, 'x.ts', 'export const handler = async (e: Ev): Promise<void> => { SECRET(); };\nexport const MAX = 100;\nexport type Ev = { id: string };\nclass Hidden { run() { SECRET(); } }\nexport class Shown { static { SECRET(); } get v(): number { return SECRET(); } }\n');
    assert.doesNotMatch(out, /SECRET/);
    assert.match(out, /export const MAX = 100;/);
    assert.match(out, /export type Ev = \{\s*id: string;\s*\};/);
    assert.doesNotMatch(out, /Hidden/);
    assert.match(out, /get v\(\): number;/);
  });

  test('CLI prints the pack dir last and the blind-writer guard lets the writer search it', () => {
    const out = join(outBase, 'cli');
    const r = spawnSync(process.execPath, [SCRIPT, join(repo, 'src', 'fees'), '--root', repo, '--out', out], { encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split(/\r?\n/);
    assert.equal(lines.at(-1), out);
    assert.match(lines[0], /3 files \(program 1, verbatim 2\), 1 skipped/);
    const posix = (p) => p.replace(/\\/g, '/');
    const ask = (tool_name, tool_input) =>
      decide({ agent_type: 'test-quality:blind-test-writer', tool_name, tool_input, cwd: posix(repo) }, { CLAUDE_PROJECT_DIR: repo });
    assert.equal(ask('Grep', { pattern: 'feeFor', path: posix(out) }), null, 'pack is searchable');
    assert.equal(ask('Read', { file_path: posix(join(out, 'src', 'fees', 'fee.service.d.ts')) }), null);
    assert.match(ask('Read', { file_path: posix(join(repo, 'src', 'fees', 'fee.service.ts')) }), /production source/);
  });
});
