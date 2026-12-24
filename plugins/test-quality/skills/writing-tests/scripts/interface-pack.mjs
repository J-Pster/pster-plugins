#!/usr/bin/env node
// interface-pack: build a read-only "interface pack" for the blind test writer.
//
// Given source files or module directories, it writes to a scratch directory:
//   - for each TypeScript source: its declarations only (exported types, classes, functions, signatures),
//     no bodies. Mode `program` (default) uses the compiler's declaration emit with type inference;
//     mode `isolated` uses ts.transpileDeclaration (TS >= 5.5, no inference: unannotated returns become any);
//     when neither is available a printer strips every body (`stripped`).
//   - DTOs, interfaces, contract JSON and existing .d.ts files verbatim (validation decorators are spec);
//   - README.md listing what was included, how, and what was skipped;
//   - .interface-pack.json, the marker the blind-writer guard uses to allow reads in the pack.
// Output files are made read-only. Zero dependencies; typescript comes from --ts, TS_MODULE, or the target repo.
//
// Usage: node interface-pack.mjs <file|dir>... [--out <dir>] [--root <dir>] [--mode program|isolated]
//                                [--verbatim <glob>]... [--tsconfig <file>] [--ts <path>]
// Exit codes: 0 ok, 2 usage or refused output dir, 3 typescript not found.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const MARKER = '.interface-pack.json';
export const DEFAULT_VERBATIM = ['**/*.dto.ts', '**/*.interface.ts', '**/*.contract.json', '**/*.d.ts'];
const TEST_FILE = /(\.(spec|test)|-spec)\.[cm]?[jt]sx?$/i;
const TS_SOURCE = /\.(ts|tsx|mts|cts)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '__tests__', '__mocks__']);

class UsageError extends Error {}

export function parseArgs(argv) {
  const o = { inputs: [], verbatim: [], mode: 'program' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const val = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
      i += 1;
      return v;
    };
    if (a === '--out') o.out = val();
    else if (a === '--root') o.root = val();
    else if (a === '--mode') o.mode = val();
    else if (a === '--verbatim') o.verbatim.push(val());
    else if (a === '--tsconfig') o.tsconfig = val();
    else if (a === '--ts') o.ts = val();
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a.startsWith('--')) throw new UsageError(`Unknown option: ${a}`);
    else o.inputs.push(a);
  }
  if (!['program', 'isolated'].includes(o.mode)) throw new UsageError(`--mode must be program or isolated, got ${o.mode}`);
  return o;
}

export function loadTypescript(root, explicit) {
  for (const t of [explicit, process.env.TS_MODULE].filter(Boolean)) {
    try {
      return createRequire(import.meta.url)(path.resolve(t));
    } catch {
      // next candidate
    }
  }
  for (const base of [root, process.cwd()].filter(Boolean)) {
    try {
      return createRequire(path.join(path.resolve(base), 'package.json'))('typescript');
    } catch {
      // next candidate
    }
  }
  return null;
}

function globRe(glob) {
  let src = '';
  const g = glob.replace(/\\/g, '/').replace(/^\*\*\//, '');
  for (let i = 0; i < g.length; i += 1) {
    const ch = g[i];
    if (ch === '*' && g[i + 1] === '*') {
      src += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += g[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') src += '[^/]*';
    else if (ch === '?') src += '[^/]';
    else src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`(?:^|/)${src}$`, 'i');
}

function findRoot(start) {
  let d = fs.existsSync(start) && fs.statSync(start).isFile() ? path.dirname(start) : start;
  d = path.resolve(d);
  let pkg = null;
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return pkg ?? d;
    if (!pkg && fs.existsSync(path.join(d, 'package.json'))) pkg = d;
    const up = path.dirname(d);
    if (up === d) return pkg ?? path.resolve(start);
    d = up;
  }
}

export function collect(inputs) {
  const files = [];
  const skipped = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        walk(p);
      } else if (e.isFile()) {
        if (TEST_FILE.test(e.name)) skipped.push({ file: p, why: 'test file' });
        else if (TS_SOURCE.test(e.name) || e.name.endsWith('.contract.json')) files.push(p);
      }
    }
  };
  for (const input of inputs) {
    const abs = path.resolve(input);
    if (!fs.existsSync(abs)) throw new UsageError(`No such file or directory: ${input}`);
    if (fs.statSync(abs).isDirectory()) walk(abs);
    else if (TEST_FILE.test(abs)) skipped.push({ file: abs, why: 'test file' });
    else files.push(abs);
  }
  return { files: [...new Set(files)].sort(), skipped };
}

function rel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function declName(relPath) {
  return relPath.replace(/\.(d\.)?(tsx?|mts|cts)$/i, (m, d, ext) => {
    if (/^mts$/i.test(ext)) return '.d.mts';
    if (/^cts$/i.test(ext)) return '.d.cts';
    return '.d.ts';
  });
}

function fmtDiag(ts, d) {
  const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ');
  if (d.file && d.start !== undefined) {
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    return `line ${line + 1}: ${msg}`;
  }
  return msg;
}

/** Remove every body and executable initializer; used when no declaration emitter is available. */
export function stripBodies(ts, fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, /\.tsx$/i.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const f = ts.factory;
  const isExecutable = (init) =>
    init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isCallExpression(init) || ts.isNewExpression(init) || ts.isClassExpression(init) || ts.isObjectLiteralExpression(init));
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node)) {
      return f.updateFunctionDeclaration(node, node.modifiers, node.asteriskToken, node.name, node.typeParameters, node.parameters, node.type, undefined);
    }
    if (ts.isMethodDeclaration(node)) {
      return f.updateMethodDeclaration(node, node.modifiers, node.asteriskToken, node.name, node.questionToken, node.typeParameters, node.parameters, node.type, undefined);
    }
    if (ts.isConstructorDeclaration(node)) return f.updateConstructorDeclaration(node, node.modifiers, node.parameters, undefined);
    if (ts.isGetAccessorDeclaration(node)) return f.updateGetAccessorDeclaration(node, node.modifiers, node.name, node.parameters, node.type, undefined);
    if (ts.isSetAccessorDeclaration(node)) return f.updateSetAccessorDeclaration(node, node.modifiers, node.name, node.parameters, undefined);
    if (ts.isPropertyDeclaration(node) && isExecutable(node.initializer)) {
      return f.updatePropertyDeclaration(node, node.modifiers, node.name, node.questionToken ?? node.exclamationToken, node.type, undefined);
    }
    if (ts.isVariableDeclaration(node) && isExecutable(node.initializer)) {
      return f.updateVariableDeclaration(node, node.name, node.exclamationToken, node.type, undefined);
    }
    if (ts.isClassStaticBlockDeclaration(node)) return undefined;
    return ts.visitEachChild(node, visit, undefined);
  };
  const keepTop = (s) =>
    ts.isImportDeclaration(s) ||
    ts.isImportEqualsDeclaration(s) ||
    ts.isExportDeclaration(s) ||
    ts.isExportAssignment(s) ||
    ts.isInterfaceDeclaration(s) ||
    ts.isTypeAliasDeclaration(s) ||
    ts.isEnumDeclaration(s) ||
    ts.isModuleDeclaration(s) ||
    (ts.canHaveModifiers(s) && (ts.getModifiers(s) || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
  const statements = sf.statements.filter(keepTop).map((s) => visit(s));
  const out = f.updateSourceFile(sf, statements);
  return ts.createPrinter({ removeComments: false }).printFile(out);
}

function isolatedDecl(ts, fileName, text, compilerOptions) {
  if (typeof ts.transpileDeclaration !== 'function') return null;
  const r = ts.transpileDeclaration(text, { fileName, reportDiagnostics: true, compilerOptions });
  return { text: r.outputText, diagnostics: (r.diagnostics || []).map((d) => fmtDiag(ts, d)) };
}

function programOptions(ts, root, tsconfig) {
  let options = {};
  const cfgPath = tsconfig ? path.resolve(tsconfig) : ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json');
  if (cfgPath && fs.existsSync(cfgPath)) {
    const read = ts.readConfigFile(cfgPath, ts.sys.readFile);
    if (!read.error) options = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(cfgPath)).options;
  }
  return {
    ...options,
    declaration: true,
    emitDeclarationOnly: true,
    noEmit: false,
    noEmitOnError: false,
    declarationMap: false,
    sourceMap: false,
    inlineSourceMap: false,
    composite: false,
    incremental: false,
    tsBuildInfoFile: undefined,
    outDir: undefined,
    outFile: undefined,
    declarationDir: undefined,
    skipLibCheck: true,
    removeComments: false,
  };
}

/**
 * Build the pack. Returns { out, entries, skipped }. Throws UsageError for a refused output dir.
 * `ts` is the typescript module; injectable for tests.
 */
export function buildPack({ ts, inputs, root, out, mode = 'program', verbatim = [], tsconfig }) {
  const { files, skipped } = collect(inputs);
  if (!files.length) throw new UsageError('No TypeScript source files found in the inputs.');
  const rootDir = path.resolve(root || findRoot(inputs[0]));
  const hash = crypto.createHash('sha1').update(files.join('\n')).digest('hex').slice(0, 10);
  const outDir = path.resolve(out || path.join(os.tmpdir(), 'test-quality-interface-pack', `${path.basename(rootDir)}-${hash}`));
  prepareOut(outDir);

  const verbatimRes = [...DEFAULT_VERBATIM, ...verbatim].map(globRe);
  const isVerbatim = (f) => verbatimRes.some((re) => re.test(f.split(path.sep).join('/')));
  const entries = [];
  const emitFiles = files.filter((f) => !isVerbatim(f) && TS_SOURCE.test(f));

  let program = null;
  let options = null;
  if (mode === 'program' && emitFiles.length) {
    try {
      options = programOptions(ts, rootDir, tsconfig);
      program = ts.createProgram({ rootNames: emitFiles, options });
    } catch (err) {
      program = null;
      skipped.push({ file: '(program)', why: `program creation failed, fell back to isolated mode: ${err.message}` });
    }
  }

  for (const file of files) {
    const r = rel(rootDir, file);
    if (r.startsWith('../')) throw new UsageError(`${file} is outside --root ${rootDir}`);
    const text = fs.readFileSync(file, 'utf8');
    if (isVerbatim(file)) {
      writeOut(outDir, r, text);
      entries.push({ source: r, output: r, mode: 'verbatim', diagnostics: [] });
      continue;
    }
    if (!TS_SOURCE.test(file)) continue;
    const outRel = declName(r);
    let done = null;
    if (program) {
      const sf = program.getSourceFile(file);
      if (sf) {
        let captured = null;
        const res = program.emit(sf, (name, data) => {
          if (/\.d\.[cm]?ts$/.test(name)) captured = data;
        }, undefined, true);
        if (captured !== null) {
          const diags = res.diagnostics.filter((d) => !d.file || d.file === sf).map((d) => fmtDiag(ts, d));
          done = { text: captured, mode: 'program', diagnostics: diags };
        }
      }
    }
    if (!done) {
      const iso = isolatedDecl(ts, file, text, { declaration: true, ...(options || {}) });
      if (iso) done = { ...iso, mode: 'isolated' };
    }
    if (!done) done = { text: stripBodies(ts, file, text), mode: 'stripped', diagnostics: [] };
    writeOut(outDir, outRel, done.text);
    entries.push({ source: r, output: outRel, mode: done.mode, diagnostics: done.diagnostics });
  }

  const marker = {
    tool: 'test-quality/interface-pack',
    version: 1,
    root: rootDir,
    createdAt: new Date().toISOString(),
    typescript: ts.version,
    files: entries,
    skipped: skipped.map((s) => ({ file: s.file === '(program)' ? s.file : rel(rootDir, s.file), why: s.why })),
  };
  writeOut(outDir, MARKER, `${JSON.stringify(marker, null, 1)}\n`);
  writeOut(outDir, 'README.md', readme(marker));
  return { out: outDir, entries, skipped: marker.skipped };
}

function prepareOut(outDir) {
  if (fs.existsSync(outDir)) {
    const items = fs.readdirSync(outDir);
    if (items.length && !items.includes(MARKER)) {
      throw new UsageError(`Refusing to write into ${outDir}: it is not empty and is not an interface pack (no ${MARKER}).`);
    }
    makeWritable(outDir);
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
}

function makeWritable(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) makeWritable(p);
    else fs.chmodSync(p, 0o644);
  }
}

function writeOut(outDir, relPath, text) {
  const p = path.join(outDir, ...relPath.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  fs.chmodSync(p, 0o444);
}

function readme(m) {
  const lines = [
    '# Interface pack (read-only)',
    '',
    `Generated by test-quality interface-pack from \`${m.root}\` on ${m.createdAt} (TypeScript ${m.typescript}).`,
    '',
    'This folder holds the public surface of the unit under test: declarations without bodies, plus DTOs,',
    'interfaces and contracts verbatim. The blind test writer may read everything here. Expected values come',
    'from the behavior list, never from this folder. Do not edit these files; regenerate the pack instead.',
    '',
    'Modes: `program` = compiler declaration emit with inferred types; `isolated` = per-file declaration emit,',
    'unannotated return types appear as `any`; `stripped` = bodies removed by a printer, no type inference;',
    '`verbatim` = copied unchanged.',
    '',
    '## Included',
    '',
    '| Source | In this pack | Mode | Notes |',
    '|---|---|---|---|',
    ...m.files.map((e) => `| \`${e.source}\` | \`${e.output}\` | ${e.mode} | ${e.diagnostics.length ? e.diagnostics.slice(0, 3).join('; ').replace(/\|/g, '\\|') : ''} |`),
    '',
  ];
  if (m.skipped.length) {
    lines.push('## Skipped', '', ...m.skipped.map((s) => `- \`${s.file}\`: ${s.why}`), '');
  }
  return `${lines.join('\n')}\n`;
}

const HELP = `Usage: node interface-pack.mjs <file|dir>... [--out <dir>] [--root <dir>] [--mode program|isolated]
                               [--verbatim <glob>]... [--tsconfig <file>] [--ts <path>]
Writes a read-only interface pack (declarations without bodies, DTOs verbatim, README.md, ${MARKER}).
Prints the pack directory on the last line.`;

export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (err) {
    stderr.write(`interface-pack: ${err.message}\n${HELP}\n`);
    return 2;
  }
  if (o.help) {
    stdout.write(`${HELP}\n`);
    return 0;
  }
  if (!o.inputs.length) {
    stderr.write(`interface-pack: no inputs\n${HELP}\n`);
    return 2;
  }
  const root = o.root ? path.resolve(o.root) : findRoot(o.inputs[0]);
  const ts = loadTypescript(root, o.ts);
  if (!ts) {
    stderr.write(`interface-pack: cannot resolve "typescript" from ${root}. Pass --ts <path> or set TS_MODULE.\n`);
    return 3;
  }
  try {
    const r = buildPack({ ts, inputs: o.inputs, root, out: o.out, mode: o.mode, verbatim: o.verbatim, tsconfig: o.tsconfig });
    const byMode = {};
    for (const e of r.entries) byMode[e.mode] = (byMode[e.mode] || 0) + 1;
    stdout.write(`interface-pack: ${r.entries.length} files (${Object.entries(byMode).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k} ${v}`).join(', ')}), ${r.skipped.length} skipped\n${r.out}\n`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      stderr.write(`interface-pack: ${err.message}\n`);
      return 2;
    }
    throw err;
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()) {
  process.exitCode = main(process.argv.slice(2));
}
