/**
 * Per-mutant type check of ONE file with the target repo's own TypeScript and tsconfig. Runners such as
 * ts-jest with isolatedModules, jest-expo (Babel) and Vitest (esbuild) only transpile, so an ill-typed
 * mutant would run there and give an unrealistic result. A mutant is valid when it adds no diagnostic
 * to the file's own baseline diagnostics (multiset difference: pre-existing errors never invalidate).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { Stop } from './safety.mjs';

/** typescript from --ts, then TS_MODULE, then the target repo's node_modules. */
export function loadTypescript(root, explicit) {
  const tries = [explicit, process.env.TS_MODULE].filter(Boolean).map((p) => resolve(p));
  for (const path of tries) {
    try {
      return createRequire(join(path, 'package.json'))(path);
    } catch {
      // next candidate
    }
  }
  try {
    return createRequire(join(resolve(root), 'package.json'))('typescript');
  } catch {
    throw new Stop(2, `no typescript resolvable from ${root} (pass --ts <path to typescript> or set TS_MODULE)`);
  }
}

export const isTsFile = (file) => /\.(ts|tsx|mts|cts)$/.test(file);

export class FileChecker {
  constructor(ts, root, file, tsconfigPath) {
    this.ts = ts;
    this.file = resolve(file);
    this.isTs = isTsFile(this.file);
    const configPath = tsconfigPath ? resolve(root, tsconfigPath) : ts.findConfigFile(dirname(this.file), ts.sys.fileExists);
    let options = { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
    if (configPath && existsSync(configPath)) {
      const read = ts.readConfigFile(configPath, ts.sys.readFile);
      if (read.error) throw new Stop(2, `cannot read ${configPath}: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`);
      options = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath)).options;
    }
    if (!this.isTs) options = { ...options, allowJs: true, checkJs: false };
    this.options = { ...options, noEmit: true, incremental: false, composite: false, tsBuildInfoFile: undefined, declaration: false, emitDeclarationOnly: false };
    this.host = ts.createCompilerHost(this.options, true);
    this.cache = new Map();
    const getSourceFile = this.host.getSourceFile.bind(this.host);
    this.host.getSourceFile = (name, languageVersion, onError) => {
      if (resolve(name) === this.file) return ts.createSourceFile(name, this.text, languageVersion, true);
      if (!this.cache.has(name)) this.cache.set(name, getSourceFile(name, languageVersion, onError));
      return this.cache.get(name);
    };
    this.program = undefined;
    this.original = readFileSync(this.file, 'utf8');
    this.text = this.original;
    this.baseline = this.diagnostics(this.original);
  }

  diagnostics(text) {
    this.text = text;
    this.program = this.ts.createProgram([this.file], this.options, this.host, this.program);
    const sf = this.program.getSourceFile(this.file);
    const all = [...this.program.getSyntacticDiagnostics(sf), ...(this.isTs ? this.program.getSemanticDiagnostics(sf) : [])];
    return all.map((d) => `TS${d.code}: ${this.ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }

  /** Diagnostics a changed text adds to the original file's own diagnostics. */
  newDiagnostics(text) {
    const left = [...this.baseline];
    const fresh = [];
    for (const d of this.diagnostics(text)) {
      const at = left.indexOf(d);
      if (at === -1) fresh.push(d);
      else left.splice(at, 1);
    }
    return fresh;
  }

  /** The program on the original text: its source file and type checker drive mutant generation. */
  originalProgram() {
    this.diagnostics(this.original);
    return { sf: this.program.getSourceFile(this.file), checker: this.program.getTypeChecker() };
  }
}
