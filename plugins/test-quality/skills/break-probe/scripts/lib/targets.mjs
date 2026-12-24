/**
 * Target selection: line ranges, named functions, diff hunks, and the coverage of the selected tests
 * (Jest istanbul JSON, or raw V8 coverage from NODE_V8_COVERAGE for the node-test adapter).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Stop } from './safety.mjs';
import { isFunctionLike, lineOf } from './mutants.mjs';

export const SPEC_RE = /\.(spec|test|e2e-spec|integration\.spec|cy)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const CODE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
export const TEST_DIR_RE = /(^|\/)(test|tests|testing|__tests__|__fixtures__|fixtures|__mocks__|mocks?)\//;
export const isSourceFile = (rel) => CODE_RE.test(rel) && !SPEC_RE.test(rel) && !TEST_DIR_RE.test(rel) && !rel.endsWith('.d.ts');

/** "10-20,31,40-42" -> Set of line numbers. */
export function parseLines(spec) {
  const lines = new Set();
  for (const part of String(spec).split(',').map((s) => s.trim()).filter(Boolean)) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!match) throw new Stop(2, `--lines: "${part}" is not a line or a range a-b`);
    const a = Number(match[1]);
    const b = Number(match[2] ?? match[1]);
    if (b < a) throw new Stop(2, `--lines: "${part}" ends before it starts`);
    for (let l = a; l <= b; l += 1) lines.add(l);
  }
  return lines;
}

/**
 * Every function called `name`, as { lines, ranges } (ranges are source offsets), or null when nothing
 * matches. A bare name matches a function by its OWN name wherever it is declared: a method, a function
 * declaration, or an arrow / function expression bound to a variable or property, nested ones included (a
 * local arrow inside a method is that arrow, never the enclosing method). `Class.member` matches only a
 * direct member of that class (method, accessor, constructor, or a property holding a function).
 */
export function functionTargets(ts, sf, name) {
  const [owner, member] = name.includes('.') ? name.split('.', 2) : [null, name];
  const lines = new Set();
  const ranges = [];
  const nameOf = (node) => {
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) return node.name?.getText(sf);
    if (ts.isConstructorDeclaration(node)) return 'constructor';
    if ((ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer && isFunctionLike(ts, node.initializer)) {
      return node.name.getText(sf);
    }
    return undefined;
  };
  const isClass = (n) => n && (ts.isClassDeclaration(n) || ts.isClassExpression(n));
  const visit = (node) => {
    if (nameOf(node) === member) {
      const ok = owner === null || (isClass(node.parent) && node.parent.name?.getText(sf) === owner);
      if (ok) {
        ranges.push({ start: node.getStart(sf), end: node.getEnd() });
        for (let l = lineOf(sf, node.getStart(sf)); l <= lineOf(sf, node.getEnd()); l += 1) lines.add(l);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines.size ? { lines, ranges } : null;
}

/** Lines of every function `functionTargets` resolves for `name`, or null. */
export function functionLines(ts, sf, name) {
  return functionTargets(ts, sf, name)?.lines ?? null;
}

/** Hunks of a `git diff --unified=0` as Map<relative path, Set<new-side line>>; delete-only hunks are dropped. */
export function parseUnifiedZero(diffText) {
  const out = new Map();
  let current = null;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4).trim();
      current = path === '/dev/null' ? null : path.replace(/^b\//, '');
      if (current && !out.has(current)) out.set(current, new Set());
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let l = start; l < start + count; l += 1) out.get(current).add(l);
    }
  }
  for (const [file, lines] of out) if (lines.size === 0) out.delete(file);
  return out;
}

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new Stop(2, `git is not available: ${r.error.message}`);
  return r;
}

/**
 * Changed lines against `base` (a commit, branch or tree id), relative to `root`, for source files
 * only (specs, test folders and declaration files excluded). Untracked new files count as fully changed.
 */
export function diffTargets(root, base, onlyFile = null) {
  const pathspec = onlyFile ? ['--', relative(root, onlyFile)] : ['--', '.'];
  const diff = git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '--relative', base, ...pathspec]);
  if (diff.status !== 0) throw new Stop(2, `git diff ${base} failed: ${diff.stderr.trim()}`);
  const targets = parseUnifiedZero(diff.stdout);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', ...pathspec]);
  for (const rel of untracked.stdout.split('\n').filter(Boolean)) {
    const lines = readFileSync(resolve(root, rel), 'utf8').split('\n').length;
    targets.set(rel, new Set(Array.from({ length: lines }, (_, i) => i + 1)));
  }
  return [...targets].filter(([rel]) => (onlyFile ? true : isSourceFile(rel))).map(([rel, lines]) => ({ abs: resolve(root, rel), lines }));
}

// ---------------------------------------------------------------- coverage

/** Jest `coverage-final.json` -> Map<abs file, { covered:Set<line>, uncovered:Set<line> }>. */
export function parseIstanbul(json) {
  const out = new Map();
  for (const [file, entry] of Object.entries(json)) {
    const covered = new Set();
    const uncovered = new Set();
    for (const [id, loc] of Object.entries(entry.statementMap ?? {})) {
      for (let l = loc.start.line; l <= loc.end.line; l += 1) (entry.s[id] > 0 ? covered : uncovered).add(l);
    }
    for (const l of covered) uncovered.delete(l);
    out.set(resolve(entry.path ?? file), { kind: 'lines', covered, uncovered });
  }
  return out;
}

/** Raw V8 coverage files (NODE_V8_COVERAGE) -> Map<abs file, { kind:'v8', ranges:[{start,end,count}] }>. */
export function parseV8Dir(dir) {
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    let data;
    try {
      data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      continue;
    }
    for (const script of data.result ?? []) {
      if (!script.url?.startsWith('file:')) continue;
      const file = fileURLToPath(script.url);
      if (!out.has(file)) out.set(file, { kind: 'v8', ranges: [] });
      for (const fn of script.functions ?? []) {
        for (const r of fn.ranges ?? []) out.get(file).ranges.push({ start: r.startOffset, end: r.endOffset, count: r.count });
      }
    }
  }
  return out;
}

/**
 * Execution count at a source offset: the innermost V8 range containing it decides. Ranges from several
 * processes are merged by taking the largest count among equally small ranges.
 */
export function v8CountAt(ranges, offset) {
  let best = null;
  for (const r of ranges) {
    if (offset < r.start || offset >= r.end) continue;
    const size = r.end - r.start;
    if (best === null || size < best.size || (size === best.size && r.count > best.count)) best = { size, count: r.count };
  }
  return best === null ? 0 : best.count;
}

/** True when the selected tests executed a point ({offset, line}) of the file. */
export function pointHit(cov, point) {
  if (cov.kind === 'v8') return v8CountAt(cov.ranges, point.offset) > 0;
  return cov.covered.has(point.line);
}

/** Executed and never-executed statement lines of a file, from either coverage kind. */
export function statementCoverage(ts, sf, cov) {
  if (cov.kind === 'lines') return { covered: cov.covered, uncovered: cov.uncovered };
  const covered = new Set();
  const uncovered = new Set();
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstStatement && node.kind <= ts.SyntaxKind.LastStatement && !ts.isBlock(node)) {
      const start = node.getStart(sf);
      (v8CountAt(cov.ranges, start) > 0 ? covered : uncovered).add(lineOf(sf, start));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const l of covered) uncovered.delete(l);
  return { covered, uncovered };
}
