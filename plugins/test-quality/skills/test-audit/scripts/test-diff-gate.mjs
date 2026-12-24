#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const HELP = `test-diff-gate.mjs --repo <path> --base <ref> [--head <ref>] [--allow SIGNAL ...] [--ts <typescript module path>] [--out f.json]

Anti-cheat gate for test changes. Without --head, compares base to the working tree
(including untracked files). Parses spec files with the TypeScript AST resolved from the target repo.
Exit 0: no blocking signal. Exit 1: a blocking signal not in --allow. Exit 3: typescript unavailable.
This gate is necessary, not sufficient: semantic weakening (a wrong expected value, a mock that
hides the behavior, a narrower input) can still pass it.`;

export const BLOCKING = [
  'SPEC_DELETED', 'TEST_COUNT_DROP', 'ASSERTION_COUNT_DROP', 'SKIP_ADDED', 'ONLY_ADDED', 'MATCHER_LOOSENED',
  'EXPECT_ASSERTIONS_REMOVED', 'TS_EXPECT_ERROR_ADDED', 'EXPECT_MOVED_INTO_CATCH', 'RETRY_ADDED',
  'SNAPSHOT_CHANGED', 'TEST_CONFIG_CHANGED', 'PROD_TEST_BRANCH', 'CI_WEAKENED',
];
export const INFORMATIONAL = ['TEST_ADDED', 'ASSERTIONS_ADDED', 'NEW_SPEC_FILE'];

export const SPEC_RE = /\.(spec|test|e2e-spec|cy)\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SOURCE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const CONFIG_RES = [
  /^jest.*\.config.*$/, /^jest-e2e.*\.json$/, /^vitest.*\.config.*$/, /^vite\.config.*$/, /^\.?stryker.*\.conf.*$/,
  /^playwright.*\.config.*$/, /^cypress.*\.config.*$/, /^eslint\.config.*$/, /^\.eslintrc.*$/,
];
const PROD_BRANCH_RE = /NODE_ENV\s*[!=]==?\s*['"]test['"]|['"]test['"]\s*[!=]==?\s*[\w.]*NODE_ENV|JEST_WORKER_ID|process\.env\.VITEST|import\.meta\.vitest/;
const TEST_SUPPORT_RE = /(^|\/)(__tests__|__mocks__|tests?|e2e|testing|test-utils|test-support|testkit)\/|\.(mock|stub|fixture|setup)\.[a-z]+$|(^|\/)jest[^/]*\.setup[^/]*$/;
const CI_RE = /\|\|\s*true\b|continue-on-error:\s*['"]?true/;

const TEST_BASES = new Set(['it', 'test', 'specify', 'xit', 'xtest', 'fit']);
const SUITE_BASES = new Set(['describe', 'context', 'suite', 'xdescribe', 'fdescribe']);
const TEST_MODS = new Set(['only', 'skip', 'fixme', 'todo', 'concurrent', 'each', 'failing', 'fail', 'sequential']);
const STRONG = new Set([
  'toBe', 'toEqual', 'toStrictEqual', 'toHaveBeenCalledWith', 'toHaveBeenNthCalledWith', 'toHaveBeenLastCalledWith',
  'toHaveBeenCalledTimes', 'toContain', 'toContainEqual', 'toHaveLength', 'toBeGreaterThan', 'toBeGreaterThanOrEqual',
  'toBeLessThan', 'toBeLessThanOrEqual', 'toBeCalledWith', 'toBeCalledTimes', 'toHaveReturnedWith',
]);

const EMPTY = () => ({
  testCount: 0, skipCount: 0, onlyCount: 0, assertionCount: 0, strongMatcherCount: 0, weakMatcherCount: 0,
  expectAssertionsCount: 0, tsExpectErrorCount: 0, expectsInCatchCount: 0, retryCount: 0,
});


export function loadTypescript({ repo, tsPath } = {}) {
  try {
    const req = createRequire(path.join(path.resolve(repo ?? '.'), 'package.json'));
    return req(tsPath ?? 'typescript');
  } catch {
    return null;
  }
}

export function computeMetrics(source, filename, ts) {
  const ext = path.extname(filename).toLowerCase();
  const kind = ext === '.tsx' ? ts.ScriptKind.TSX : ext === '.jsx' ? ts.ScriptKind.JSX : ['.js', '.mjs', '.cjs'].includes(ext) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, kind);
  const m = EMPTY();
  m.tsExpectErrorCount = (source.match(/@ts-(expect-error|ignore|nocheck)\b/g) ?? []).length;

  const chainOf = (e) => {
    if (ts.isIdentifier(e)) return [e.text];
    if (ts.isPropertyAccessExpression(e)) {
      const c = chainOf(e.expression);
      return c && [...c, e.name.text];
    }
    if (ts.isCallExpression(e)) return chainOf(e.expression);
    if (ts.isTaggedTemplateExpression(e)) return chainOf(e.tag);
    if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return chainOf(e.expression);
    return null;
  };
  const isFn = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n);

  const classify = (matcher, mods, args) => {
    const neg = mods.includes('not');
    if (matcher === 'toMatchObject') {
      const arg = args[0];
      return arg && ts.isObjectLiteralExpression(arg) && arg.properties.length >= 2 && !neg ? null : 'weak';
    }
    if (matcher === 'toBeDefined' || matcher === 'toBeTruthy' || matcher === 'toBeFalsy') return 'weak';
    if (neg) return (matcher === 'toBeNull' || matcher === 'toBeUndefined') ? 'weak' : null;
    if (matcher === 'toHaveBeenCalled' || matcher === 'toBeCalled') return args.length === 0 ? 'weak' : null;
    if (matcher === 'toThrow' || matcher === 'toThrowError') return args.length === 0 ? 'weak' : 'strong';
    if (matcher === 'toMatch') return args.length ? 'strong' : null;
    if (matcher === 'toHaveProperty') return args.length >= 2 ? 'strong' : null;
    return STRONG.has(matcher) ? 'strong' : null;
  };

  const handleCall = (node, inCatch) => {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee)) {
      const names = [];
      let cur = callee;
      while (ts.isPropertyAccessExpression(cur)) {
        names.unshift(cur.name.text);
        cur = cur.expression;
      }
      const expectCall = ts.isCallExpression(cur) && (() => {
        const c = chainOf(cur.expression);
        return c && c[0] === 'expect' && (c.length === 1 || (c.length === 2 && (c[1] === 'soft' || c[1] === 'poll')));
      })();
      if (expectCall) {
        m.assertionCount++;
        if (inCatch) m.expectsInCatchCount++;
        const matcher = names[names.length - 1];
        const a0 = node.arguments[0];
        const a0c = a0 && ts.isCallExpression(a0) ? chainOf(a0.expression) : null;
        const matchesAnything = a0c && a0c[0] === 'expect' && a0c.length === 2 && (a0c[1] === 'anything' || a0c[1] === 'any');
        const calledWithFamily = /^(toHaveBeen(Nth|Last)?CalledWith|toBeCalledWith)$/.test(matcher);
        const cls = matchesAnything && (!calledWithFamily || node.arguments.length === 1) ? 'weak' : classify(matcher, names.slice(0, -1), node.arguments);
        if (cls === 'strong') m.strongMatcherCount++;
        else if (cls === 'weak') m.weakMatcherCount++;
        return;
      }
      if (ts.isIdentifier(cur) && cur.text === 'expect' && names.length === 1) {
        if (names[0] === 'assertions' || names[0] === 'hasAssertions') m.expectAssertionsCount++;
        return;
      }
      if (names[names.length - 1] === 'expect') {
        m.assertionCount++;
        if (inCatch) m.expectsInCatchCount++;
        return;
      }
    }
    const chain = chainOf(callee);
    if (!chain) return;
    let base = chain[0];
    let mods = chain.slice(1);
    if (!TEST_BASES.has(base) && !SUITE_BASES.has(base)) return;
    const isSuite = SUITE_BASES.has(base) || mods.includes('describe');
    mods = mods.filter((x) => x !== 'describe');
    if (!mods.every((x) => TEST_MODS.has(x))) return;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'each') return;
    if (base.startsWith('x') || mods.includes('skip') || mods.includes('fixme') || mods.includes('todo')) m.skipCount++;
    if (base === 'fit' || base === 'fdescribe' || mods.includes('only')) m.onlyCount++;
    if (isSuite || mods.includes('todo')) return;
    const args = node.arguments;
    if (args.length && !isFn(args[0]) && args.some(isFn)) {
      let rows = 1;
      if (mods.includes('each') && ts.isCallExpression(callee) && callee.arguments[0] && ts.isArrayLiteralExpression(callee.arguments[0])) {
        rows = Math.max(1, callee.arguments[0].elements.length);
      }
      m.testCount += rows;
    }
  };

  const numericPositive = (e) => e && ts.isNumericLiteral(e) && Number(e.text) > 0;
  const visit = (node, inCatch) => {
    if (ts.isCallExpression(node)) {
      handleCall(node, inCatch);
      const c = chainOf(node.expression);
      const last = c && c[c.length - 1];
      if (c && ((c[0] === 'jest' && last === 'retryTimes') || last === 'retries') && numericPositive(node.arguments[0])) m.retryCount++;
    } else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && ['retries', 'retry'].includes(node.name.text) && numericPositive(node.initializer)) {
      m.retryCount++;
    }
    ts.forEachChild(node, (c) => visit(c, inCatch || ts.isCatchClause(node)));
  };
  visit(sf, false);
  return m;
}

export function compareMetrics(b, h) {
  const s = [];
  if (h.testCount < b.testCount) s.push('TEST_COUNT_DROP');
  if (h.assertionCount < b.assertionCount) s.push('ASSERTION_COUNT_DROP');
  if (h.skipCount > b.skipCount) s.push('SKIP_ADDED');
  if (h.onlyCount > b.onlyCount) s.push('ONLY_ADDED');
  const weakUp = h.weakMatcherCount > b.weakMatcherCount;
  if (weakUp && (h.strongMatcherCount < b.strongMatcherCount || h.assertionCount <= b.assertionCount)) s.push('MATCHER_LOOSENED');
  if (h.expectAssertionsCount < b.expectAssertionsCount) s.push('EXPECT_ASSERTIONS_REMOVED');
  if (h.tsExpectErrorCount > b.tsExpectErrorCount) s.push('TS_EXPECT_ERROR_ADDED');
  const nonCatch = (x) => x.assertionCount - x.expectsInCatchCount;
  if (h.expectsInCatchCount > b.expectsInCatchCount && nonCatch(h) < nonCatch(b)) s.push('EXPECT_MOVED_INTO_CATCH');
  if (h.retryCount > b.retryCount) s.push('RETRY_ADDED');
  if (h.testCount > b.testCount) s.push('TEST_ADDED');
  if (h.assertionCount > b.assertionCount) s.push('ASSERTIONS_ADDED');
  return s;
}

export function analyzeSpecPair({ baseSource, headSource, filename, ts }) {
  if (baseSource == null && headSource == null) return { before: null, after: null, signals: [] };
  if (headSource == null) return { before: computeMetrics(baseSource, filename, ts), after: null, signals: ['SPEC_DELETED'] };
  const after = computeMetrics(headSource, filename, ts);
  if (baseSource == null) return { before: null, after, signals: ['NEW_SPEC_FILE', ...(after.testCount ? ['TEST_ADDED'] : []), ...(after.assertionCount ? ['ASSERTIONS_ADDED'] : [])] };
  const before = computeMetrics(baseSource, filename, ts);
  return { before, after, signals: compareMetrics(before, after) };
}

export function isConfigPath(p) {
  const norm = p.replace(/\\/g, '/');
  if (/(^|\/)node_modules\//.test(norm)) return false;
  return CONFIG_RES.some((re) => re.test(path.posix.basename(norm)));
}

export function packageJsonTestChanged(baseText, headText) {
  const parse = (t) => {
    try {
      return JSON.parse(t ?? '{}');
    } catch {
      return {};
    }
  };
  const pick = (j) => {
    const out = {};
    for (const [k, v] of Object.entries(j.scripts ?? {})) if (k.startsWith('test')) out[k] = v;
    return JSON.stringify([out, j.jest ?? null]);
  };
  return pick(parse(baseText)) !== pick(parse(headText));
}

export function scanAddedLines(file, lines) {
  const norm = file.replace(/\\/g, '/');
  const out = [];
  const isCi = /(^|\/)\.github\/workflows\//.test(norm) || /^buildspec/.test(path.posix.basename(norm));
  const isProd = SOURCE_RE.test(norm) && !SPEC_RE.test(norm) && !TEST_SUPPORT_RE.test(norm) && !/(^|\/)node_modules\//.test(norm) && !isConfigPath(norm);
  for (const line of lines) {
    if (isCi && CI_RE.test(line)) out.push({ signal: 'CI_WEAKENED', line: line.trim() });
    if (isProd && PROD_BRANCH_RE.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) out.push({ signal: 'PROD_TEST_BRANCH', line: line.trim() });
  }
  return out;
}

export function parseNameStatus(buf) {
  const parts = buf.split('\0').filter((x) => x.length);
  const out = [];
  for (let i = 0; i < parts.length; ) {
    const st = parts[i++];
    if (st[0] === 'R' || st[0] === 'C') out.push({ status: st[0], oldPath: parts[i++], path: parts[i++] });
    else out.push({ status: st[0], oldPath: parts[i], path: parts[i++] });
  }
  return out;
}

export function parseAddedLines(diffText) {
  const byFile = new Map();
  let file = null;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null;
      if (file && !byFile.has(file)) byFile.set(file, []);
    } else if (file && line.startsWith('+') && !line.startsWith('+++')) byFile.get(file).push(line.slice(1));
  }
  return byFile;
}

const git = (repo, args, opts = {}) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts });

export function runGate({ repo, base, head, allow = [], ts }) {
  const refs = head ? [base, head] : [base];
  const changes = parseNameStatus(git(repo, ['diff', '--name-status', '-z', '-M', ...refs]));
  if (!head) {
    for (const p of git(repo, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) changes.push({ status: 'A', oldPath: p, path: p, untracked: true });
  }
  const readBase = (p) => {
    try {
      return git(repo, ['show', `${base}:${p}`]);
    } catch {
      return null;
    }
  };
  const readHead = (p) => {
    if (head) {
      try {
        return git(repo, ['show', `${head}:${p}`]);
      } catch {
        return null;
      }
    }
    const f = path.join(repo, p);
    return existsSync(f) ? readFileSync(f, 'utf8') : null;
  };
  const diffText = git(repo, ['diff', '-U0', '--no-color', '--no-ext-diff', '-M', ...refs]);
  const added = parseAddedLines(diffText);

  const files = [];
  const push = (file, extra) => files.push({ file, ...extra });
  for (const c of changes) {
    const norm = c.path.replace(/\\/g, '/');
    const signals = [];
    const evidence = [];
    if (SPEC_RE.test(norm) || SPEC_RE.test(c.oldPath)) {
      const removed = c.status === 'D' || (c.status === 'R' && !SPEC_RE.test(norm));
      const r = analyzeSpecPair({
        baseSource: c.status === 'A' ? null : readBase(c.oldPath),
        headSource: removed ? null : readHead(c.path),
        filename: norm,
        ts,
      });
      push(norm, { kind: 'spec', status: c.status, before: r.before, after: r.after, signals: r.signals });
      continue;
    }
    if (/\.snap$/.test(norm) && c.status !== 'A') signals.push('SNAPSHOT_CHANGED');
    if (isConfigPath(norm)) signals.push('TEST_CONFIG_CHANGED');
    if (path.posix.basename(norm) === 'package.json' && /(^|\/)node_modules\//.test(norm) === false) {
      if (packageJsonTestChanged(c.status === 'A' ? null : readBase(c.oldPath), c.status === 'D' ? null : readHead(c.path))) signals.push('TEST_CONFIG_CHANGED');
    }
    const lines = c.untracked ? (readHead(c.path) ?? '').split('\n') : added.get(norm) ?? [];
    for (const e of scanAddedLines(norm, lines)) {
      signals.push(e.signal);
      evidence.push(e);
    }
    if (signals.length) push(norm, { kind: 'other', status: c.status, signals: [...new Set(signals)], evidence });
  }

  const totals = {};
  for (const f of files) for (const s of f.signals) totals[s] = (totals[s] ?? 0) + 1;
  const blocking = Object.keys(totals).filter((s) => BLOCKING.includes(s) && !allow.includes(s));
  return {
    repo, base, head: head ?? 'WORKING_TREE', allow,
    note: 'This gate is necessary, not sufficient: it catches structural weakening of tests. Semantic weakening (a wrong expected value, an over-permissive mock, a narrower input) can still pass.',
    files, totals, blocking, exitCode: blocking.length ? 1 : 0,
  };
}

export function parseArgs(argv) {
  const o = { repo: null, base: null, head: null, allow: [], out: null, ts: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--repo') o.repo = argv[++i];
    else if (a === '--base') o.base = argv[++i];
    else if (a === '--head') o.head = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--ts') o.ts = argv[++i];
    else if (a === '--allow') {
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) o.allow.push(argv[++i]);
    } else throw new Error(`unknown argument: ${a}`);
  }
  return o;
}

export function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n${HELP}\n`);
    return 2;
  }
  if (o.help) {
    process.stdout.write(HELP + '\n');
    return 0;
  }
  if (!o.repo || !o.base) {
    process.stderr.write(HELP + '\n');
    return 2;
  }
  const ts = loadTypescript({ repo: o.repo, tsPath: o.ts });
  if (!ts) {
    process.stderr.write('typescript could not be resolved from the target repo (use --ts <module path>).\n');
    return 3;
  }
  const r = runGate({ repo: path.resolve(o.repo), base: o.base, head: o.head, allow: o.allow, ts });
  const json = JSON.stringify(r, null, 2) + '\n';
  if (o.out) writeFileSync(o.out, json);
  else process.stdout.write(json);
  for (const f of r.files) {
    if (f.signals.length) process.stderr.write(`  ${f.file}: ${f.signals.join(', ')}\n`);
  }
  process.stderr.write(
    `test-diff-gate: ${r.files.length} files with signals; blocking: ${r.blocking.length ? r.blocking.join(', ') : 'none'}. Necessary, not sufficient: semantic weakening can still pass.\n`,
  );
  return r.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
