#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs,
  listTrackedFiles,
  isSpecFile,
  loadTypescript,
  toPosix,
  writeJson,
  isMain,
  runCli,
  SPEC_RE,
} from './common.mjs';

const HELP = `smell-scan: static test-smell scanner (hypotheses for triage, never a verdict)

Usage:
  node smell-scan.mjs --repo <path> [options]

Options:
  --repo <path>        Repository root (default: current directory)
  --paths <subdir...>  Restrict spec and production scan to these repo-relative prefixes
  --files <f...>       Scan these explicit spec files instead of git-tracked ones
  --src-dir <dir...>   Production dirs scanned for test branches and TLS (default: src)
  --out <file.json>    Write JSON here instead of stdout
  --max-files <N>      Stop after N spec files
  --tests              Include the per-test array in the JSON
  --ts <path>          Path to a typescript module if the repo has none installed
  --no-git             List files by walking the directory instead of git ls-files
  --help               Show this text

Spec files are git-tracked files matching *.(spec|test|e2e-spec|cy).(ts|tsx|js|jsx|mjs|cjs).
Detectors err toward not firing. Output is a report: exit 0 normally, 2 when no spec
file was read (an unread input is never clean), 3 when typescript cannot be resolved.

Rules: NO_ASSERT IMPLICIT_ASSERT_ONLY STATUS_ONLY FOCUSED DISABLED TODO TAUTOLOGY WEAK_ONLY SCAFFOLD
CONDITIONAL_EXPECT EMPTY_CATCH UNAWAITED_ASYNC_EXPECT SNAPSHOT_ONLY SLEEP RETRY GUARD_OVERRIDE
MOCK_PERMISSION_TRUE SECRET_LIKE TLS_DISABLED TEST_BRANCH_IN_PROD
`;

const SEVERITY = {
  NO_ASSERT: 'high',
  TAUTOLOGY: 'high',
  FOCUSED: 'high',
  UNAWAITED_ASYNC_EXPECT: 'high',
  SECRET_LIKE: 'high',
  TLS_DISABLED: 'high',
  GUARD_OVERRIDE: 'medium',
  MOCK_PERMISSION_TRUE: 'medium',
  EMPTY_CATCH: 'medium',
  CONDITIONAL_EXPECT: 'medium',
  WEAK_ONLY: 'medium',
  SCAFFOLD: 'medium',
  RETRY: 'medium',
  TEST_BRANCH_IN_PROD: 'medium',
  SNAPSHOT_ONLY: 'low',
  SLEEP: 'low',
  DISABLED: 'low',
  TODO: 'low',
  STATUS_ONLY: 'low',
  IMPLICIT_ASSERT_ONLY: 'low',
};

const NAMED_ASSERT_RE =
  /^(expect|assert|chai\.expect|should|expectTypeOf|fc\.assert|verify\w*|assert\w*|expect\w+|check\w+)\b/;
const EXPECT_ROOTS = new Set(['expect', 'expect.soft', 'expect.poll', 'chai.expect']);
const EXPECT_NON_ASSERT = new Set(['expect.assertions', 'expect.hasAssertions']);
const TEST_BASES = new Set(['it', 'test', 'specify', 'fit', 'xit', 'xtest']);
const SUITE_BASES = new Set(['describe', 'context', 'fdescribe', 'xdescribe']);
const CALL_MODS = new Set([
  'only', 'skip', 'todo', 'each', 'concurrent', 'fixme', 'failing', 'serial', 'parallel', 'sequential', 'describe',
]);
const CB_WRAPPERS = new Set(['fakeAsync', 'waitForAsync', 'inject', 'async']);
const HOOKS = new Set(['beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'test.beforeEach', 'test.afterEach']);
const SNAPSHOT_MATCHERS = new Set([
  'toMatchSnapshot', 'toMatchInlineSnapshot', 'toThrowErrorMatchingSnapshot', 'toThrowErrorMatchingInlineSnapshot',
]);
const isPermissionReceiver = (text) =>
  !/Linking|PermissionsAndroid|Notifications\.|PermissionsIOS/.test(text) &&
  (/(?<![a-z])can[A-Z]|[a-z]Can[A-Z]/.test(text) || /permission|authoriz|isAllowed|hasRole|hasPermission|canActivate/i.test(text));
const SECRET_PATTERNS = [
  { re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{10,}/g, kind: 'stripe-live-key' },
  { re: /AKIA[0-9A-Z]{16}/g, kind: 'aws-access-key-id' },
  { re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, kind: 'private-key' },
];
const SECRET_PLACEHOLDER_RE = /example|fake|dummy|placeholder|redacted|your_|x{6,}|0{8,}|\*{4,}/i;
const FIXTURE_DIR_RE = /(^|\/)(fixtures|__fixtures__|__mocks__|test|tests|e2e)\//;
const FIXTURE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|txt|pem|key|env|cfg|conf)$/;
const PROD_EXCLUDE_RE = /(^|\/)(test|tests|__tests__|__mocks__|e2e)\//;
const PROD_PREFILTER_RE = /NODE_ENV|JEST_WORKER_ID|VITEST|import\.meta\.env|rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED/;

const MAX_SNIPPET = 160;
const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const clip = (s) => {
  const flat = collapse(s);
  return flat.length > MAX_SNIPPET ? `${flat.slice(0, MAX_SNIPPET - 3)}...` : flat;
};

const lineOfOffset = (text, offset) => {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
};

function scriptKindFor(ts, file) {
  if (/\.(tsx|jsx)$/.test(file)) return ts.ScriptKind.TSX;
  if (/\.(js|mjs|cjs)$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function createAnalyzer(ts) {
  const SK = ts.SyntaxKind;

  const pathOf = (expr) => {
    const parts = [];
    let e = expr;
    while (ts.isPropertyAccessExpression(e)) {
      parts.unshift(e.name.text);
      e = e.expression;
    }
    if (ts.isIdentifier(e)) parts.unshift(e.text);
    else if (e.kind === SK.ThisKeyword) parts.unshift('this');
    else return null;
    return parts.join('.');
  };

  const stripParens = (node) => {
    let n = node;
    while (n.parent && (ts.isParenthesizedExpression(n.parent) || ts.isNonNullExpression(n.parent))) n = n.parent;
    return n;
  };

  const isFn = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n);
  const isStringish = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n);
  const isLiteralValue = (n) =>
    ts.isStringLiteral(n) ||
    ts.isNumericLiteral(n) ||
    ts.isNoSubstitutionTemplateLiteral(n) ||
    n.kind === SK.TrueKeyword ||
    n.kind === SK.FalseKeyword ||
    n.kind === SK.NullKeyword;

  const containsCall = (node) => {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isTaggedTemplateExpression(n)) {
        found = true;
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return found;
  };

  const titleOf = (node, sf) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans.map((s) => `\${${s.expression.getText(sf)}}${s.literal.text}`).join('')
      );
    }
    return '<dynamic>';
  };

  function classifyCall(call) {
    let e = call.expression;
    let wrapped = false;
    if (ts.isCallExpression(e)) {
      wrapped = true;
      e = e.expression;
    } else if (ts.isTaggedTemplateExpression(e)) {
      wrapped = true;
      e = e.tag;
    }
    const p = pathOf(e);
    if (!p) return null;
    const [base, ...mods] = p.split('.');
    const suiteBase = SUITE_BASES.has(base);
    if (!suiteBase && !TEST_BASES.has(base)) return null;
    if (mods.some((m) => !CALL_MODS.has(m))) return null;
    if (mods.includes('each') !== wrapped) return null;
    if (wrapped && mods[mods.length - 1] !== 'each') return null;
    return {
      kind: suiteBase || mods.includes('describe') ? 'suite' : 'test',
      flags: {
        focused: mods.includes('only') || base === 'fit' || base === 'fdescribe',
        skipped: mods.includes('skip') || mods.includes('fixme') || base === 'xit' || base === 'xtest' || base === 'xdescribe',
        todo: mods.includes('todo'),
        each: wrapped,
      },
    };
  }

  const callbackOf = (arg) => {
    if (isFn(arg)) return arg;
    if (ts.isCallExpression(arg) && ts.isIdentifier(arg.expression) && CB_WRAPPERS.has(arg.expression.text)) {
      for (let i = arg.arguments.length - 1; i >= 0; i--) if (isFn(arg.arguments[i])) return arg.arguments[i];
    }
    return null;
  };

  function parseDeclaration(call, info, sf) {
    const args = call.arguments;
    if (!args.length || isFn(args[0])) return null;
    let cb = null;
    for (let i = 1; i < args.length && !cb; i++) cb = callbackOf(args[i]);
    const external = !cb && args.length > 1 && ts.isIdentifier(args[1]);
    if (info.kind === 'suite') return cb ? { title: titleOf(args[0], sf), cb } : null;
    if (!cb && !external && !info.flags.todo && !isStringish(args[0])) return null;
    return { title: titleOf(args[0], sf), cb, external };
  }

  const returnsTrueish = (expr) => {
    if (expr.kind === SK.TrueKeyword) return true;
    if (ts.isParenthesizedExpression(expr)) return returnsTrueish(expr.expression);
    if (ts.isAwaitExpression(expr)) return returnsTrueish(expr.expression);
    if (ts.isCallExpression(expr)) {
      const p = pathOf(expr.expression);
      if (p === 'Promise.resolve' || p === 'of') return expr.arguments.length > 0 && expr.arguments[0].kind === SK.TrueKeyword;
      if (p === 'jest.fn' || p === 'vi.fn') return expr.arguments.length > 0 && fnReturnsTrue(expr.arguments[0]);
      if (ts.isPropertyAccessExpression(expr.expression)) {
        const name = expr.expression.name.text;
        const arg = expr.arguments[0];
        if (/^mock(Return|Resolved)Value/.test(name)) return !!arg && arg.kind === SK.TrueKeyword;
        if (/^mockImplementation/.test(name)) return !!arg && fnReturnsTrue(arg);
      }
    }
    return false;
  };

  function fnReturnsTrue(fn) {
    if (!(isFn(fn) || ts.isMethodDeclaration(fn) || ts.isFunctionDeclaration(fn))) return false;
    if (!fn.body) return false;
    if (!ts.isBlock(fn.body)) return returnsTrueish(fn.body);
    const returns = [];
    const visit = (n) => {
      if (n !== fn && (isFn(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n))) return;
      if (ts.isReturnStatement(n)) returns.push(n);
      ts.forEachChild(n, visit);
    };
    ts.forEachChild(fn.body, visit);
    return returns.length > 0 && returns.every((r) => r.expression && returnsTrueish(r.expression));
  }

  const isEnvFlagCheck = (n, name) => {
    if (ts.isPropertyAccessExpression(n)) return n.name.text === name && pathOf(n.expression) === 'process.env';
    if (ts.isElementAccessExpression(n)) {
      return (
        ts.isStringLiteral(n.argumentExpression) && n.argumentExpression.text === name && pathOf(n.expression) === 'process.env'
      );
    }
    return false;
  };

  const isImportMetaMode = (n) =>
    ts.isPropertyAccessExpression(n) &&
    n.name.text === 'MODE' &&
    ts.isPropertyAccessExpression(n.expression) &&
    n.expression.name.text === 'env' &&
    ts.isMetaProperty(n.expression.expression);

  function enclosingFunctionName(node) {
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isFunctionDeclaration(n)) return n.name ? n.name.text : '<anonymous>';
      if (ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n)) {
        const cls = n.parent && ts.isClassLike(n.parent) && n.parent.name ? `${n.parent.name.text}.` : '';
        return `${cls}${ts.isConstructorDeclaration(n) ? 'constructor' : n.name.getText()}`;
      }
      if (isFn(n)) {
        const p = n.parent;
        if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.name) {
          return p.name.getText();
        }
        return '<anonymous>';
      }
    }
    return '<module>';
  }

  function scanProdFile(file, text) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindFor(ts, file));
    const hits = [];
    const add = (node, what) => {
      hits.push({
        rule: 'TEST_BRANCH_IN_PROD',
        file,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        function: enclosingFunctionName(node),
        what,
        snippet: clip(node.getText(sf)),
      });
    };
    const visit = (n) => {
      if (ts.isBinaryExpression(n) && [SK.EqualsEqualsEqualsToken, SK.ExclamationEqualsEqualsToken, SK.EqualsEqualsToken, SK.ExclamationEqualsToken].includes(n.operatorToken.kind)) {
        const sides = [n.left, n.right];
        const isTestLiteral = (s) => ts.isStringLiteral(s) && s.text === 'test';
        if (sides.some((s) => isEnvFlagCheck(s, 'NODE_ENV')) && sides.some(isTestLiteral)) add(n, 'NODE_ENV compared to test');
        else if (sides.some(isImportMetaMode) && sides.some(isTestLiteral)) add(n, 'import.meta.env.MODE compared to test');
      } else if (isEnvFlagCheck(n, 'JEST_WORKER_ID')) {
        add(n, 'JEST_WORKER_ID');
      } else if (isEnvFlagCheck(n, 'VITEST')) {
        add(n, 'VITEST');
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return hits;
  }

  function collectImports(sf) {
    const names = new Set();
    const namespaces = new Set();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const spec = st.moduleSpecifier.text;
      if (!(spec.startsWith('.') || spec.startsWith('@/') || spec.startsWith('~'))) continue;
      const clause = st.importClause;
      if (!clause) continue;
      if (clause.name) names.add(clause.name.text);
      if (clause.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) namespaces.add(clause.namedBindings.name.text);
        else for (const el of clause.namedBindings.elements) names.add(el.name.text);
      }
    }
    return { names, namespaces };
  }

  function directAssertion(body) {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (ts.isThrowStatement(n)) {
        found = true;
        return;
      }
      if (ts.isCallExpression(n)) {
        const p = pathOf(n.expression);
        if (p) {
          if (EXPECT_NON_ASSERT.has(p)) {
            // declares a count only
          } else if (EXPECT_ROOTS.has(p) || (!p.startsWith('expect.') && NAMED_ASSERT_RE.test(p))) {
            found = true;
            return;
          }
        }
        if (ts.isPropertyAccessExpression(n.expression) && /^(expect|should|expect[A-Z]\w*|assert\w*|verify\w*)$/.test(n.expression.name.text)) {
          found = true;
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return found;
  }

  function collectHelpers(sf) {
    const helpers = new Map();
    const record = (name, fn) => {
      if (!fn.body) return;
      const calls = new Set();
      const visit = (n) => {
        if (ts.isCallExpression(n)) {
          const p = pathOf(n.expression);
          if (p) calls.add(p.split('.').pop());
        }
        ts.forEachChild(n, visit);
      };
      visit(fn.body);
      const prev = helpers.get(name);
      helpers.set(name, { direct: directAssertion(fn.body) || !!prev?.direct, calls: new Set([...(prev?.calls ?? []), ...calls]) });
    };
    const visit = (n) => {
      if (ts.isFunctionDeclaration(n) && n.name) record(n.name.text, n);
      else if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name)) record(n.name.text, n);
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFn(n.initializer)) record(n.name.text, n.initializer);
      else if (ts.isPropertyDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFn(n.initializer)) record(n.name.text, n.initializer);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    const asserting = new Set([...helpers].filter(([, h]) => h.direct).map(([k]) => k));
    let changed = true;
    while (changed) {
      changed = false;
      for (const [name, h] of helpers) {
        if (!asserting.has(name) && [...h.calls].some((c) => asserting.has(c))) {
          asserting.add(name);
          changed = true;
        }
      }
    }
    return asserting;
  }

  function scanSpec(file, text, { collectTests }) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindFor(ts, file));
    const findings = [];
    const tests = [];
    const testRanges = [];
    const helpers = collectHelpers(sf);
    const imports = collectImports(sf);
    const fakeTimers = /useFakeTimers/.test(text);
    let guardOverrideSeen = false;
    let guardAllowAll = false;
    let unresolvedHelperTests = 0;

    const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const snippetOf = (node) => {
      const start = node.getStart(sf);
      return clip(text.slice(start, Math.min(node.getEnd(), start + 400)));
    };
    const add = (rule, node, test, extra = {}) => {
      findings.push({ rule, file, line: lineOf(node), test, snippet: snippetOf(node), severity: SEVERITY[rule], ...extra, pos: node.getStart(sf) });
    };

    function hookAssertsIn(statements) {
      for (const st of statements) {
        if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
        const p = pathOf(st.expression.expression);
        if (!p || !HOOKS.has(p)) continue;
        const cb = st.expression.arguments.map(callbackOf).find(Boolean);
        if (cb && cb.body && directAssertion(cb.body)) return true;
      }
      return false;
    }

    function analyzeBody(cb, title, titleOwn, declNode, scopeHookAsserts) {
      const st = {
        expects: [],
        other: 0,
        helper: 0,
        implicit: 0,
        status: 0,
        supertestStrong: 0,
        unresolved: new Set(),
        throws: 0,
        assertionsDecl: false,
        sleeps: [],
        tauto: [],
        unawaited: [],
      };
      const claimed = new Set();
      const outerParams = new Set();
      for (let n = declNode.parent; n; n = n.parent) {
        if (ts.isFunctionLike(n)) for (const prm of n.parameters) if (ts.isIdentifier(prm.name)) outerParams.add(prm.name.text);
      }

      const sleepOk = (call) => {
        const parent = stripParens(call).parent;
        return parent && (ts.isAwaitExpression(parent) || ts.isExpressionStatement(parent));
      };
      const isPlainWakeup = (cbArg) => {
        if (!cbArg) return false;
        if (ts.isIdentifier(cbArg)) return true;
        if (!isFn(cbArg)) return false;
        let body = cbArg.body;
        if (ts.isBlock(body)) {
          if (body.statements.length !== 1 || !ts.isExpressionStatement(body.statements[0])) return false;
          body = body.statements[0].expression;
        }
        return ts.isCallExpression(body) && body.arguments.length === 0;
      };
      const inPromiseCtor = (call) => {
        for (let n = call.parent; n && n !== cb; n = n.parent) {
          if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Promise') return true;
        }
        return false;
      };

      function handleChain(call, chain, cond) {
        claimed.add(chain.root);
        const rootArg = chain.root.arguments[0];
        const record = { matcher: chain.matcher, mods: chain.mods, args: call.arguments, cond, node: call };
        st.expects.push(record);
        if (chain.mods.includes('resolves') || chain.mods.includes('rejects')) {
          const parent = stripParens(call).parent;
          if (parent && ts.isExpressionStatement(parent)) st.unawaited.push(call);
        }
        if (!rootArg) return;
        if (isLiteralValue(rootArg) && [...call.arguments].every(isLiteralValue)) {
          st.tauto.push({ node: call, why: 'expect on a literal' });
        } else if (
          ['toBe', 'toEqual', 'toStrictEqual'].includes(chain.matcher) &&
          !chain.mods.includes('not') &&
          call.arguments.length >= 1 &&
          !containsCall(rootArg) &&
          !containsCall(call.arguments[0])
        ) {
          if (collapse(rootArg.getText(sf)) === collapse(call.arguments[0].getText(sf))) {
            st.tauto.push({ node: call, why: 'expected equals actual' });
          }
        }
      }

      function chainInfo(call) {
        let e = call.expression;
        if (!ts.isPropertyAccessExpression(e)) return null;
        const matcher = e.name.text;
        const mods = [];
        e = e.expression;
        while (ts.isPropertyAccessExpression(e)) {
          mods.unshift(e.name.text);
          e = e.expression;
        }
        if (ts.isCallExpression(e)) {
          const rp = pathOf(e.expression);
          if (rp && EXPECT_ROOTS.has(rp)) return { root: e, mods, matcher };
        }
        return null;
      }

      function handleCall(call, cond) {
        const chain = chainInfo(call);
        if (chain) handleChain(call, chain, cond);
        const p = pathOf(call.expression);
        const member = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null;

        if (p) {
          if (EXPECT_NON_ASSERT.has(p)) {
            st.assertionsDecl = true;
          } else if (EXPECT_ROOTS.has(p)) {
            if (!claimed.has(call)) st.expects.push({ matcher: null, mods: [], args: [], cond, node: call });
          } else if (p.startsWith('expect.')) {
            // matcher factories such as expect.any are not assertions
          } else if (NAMED_ASSERT_RE.test(p) || p === 'fail') {
            st.other++;
          } else if (p.startsWith('cy.')) {
            st.implicit++;
          } else if (!p.includes('.') || p.startsWith('this.')) {
            const name = p.split('.').pop();
            if (helpers.has(name)) st.helper++;
            else if (outerParams.has(p)) st.unresolved.add(p);
            else if (imports.names.has(p) && /^[a-z]/.test(p)) st.unresolved.add(p);
          } else if (imports.namespaces.has(p.split('.')[0])) {
            st.unresolved.add(p);
          }
        }

        if (member === 'expect' && !(p && EXPECT_ROOTS.has(p))) {
          const arg = call.arguments[0];
          if (call.arguments.length === 1 && arg && ts.isNumericLiteral(arg)) st.status++;
          else st.supertestStrong++;
        } else if (member && (member === 'should' || /^(expect[A-Z]\w*|assert\w*|verify\w*)$/.test(member))) {
          st.other++;
        } else if (member && /^(getBy|findBy|getAllBy|findAllBy)/.test(member)) {
          st.implicit++;
        }
        const calleeName = member ?? (p && !p.includes('.') ? p : null);
        if (calleeName && /^waitFor/.test(calleeName) && calleeName !== 'waitForTimeout') st.implicit++;
        if (p && !p.includes('.') && /^(getBy|findBy|getAllBy|findAllBy)/.test(p)) st.implicit++;

        if (member === 'waitForTimeout') st.sleeps.push(call);
        else if (p === 'cy.wait' && call.arguments[0] && ts.isNumericLiteral(call.arguments[0])) st.sleeps.push(call);
        else if (!fakeTimers) {
          if (/^(global\.|window\.|globalThis\.)?setTimeout$/.test(p ?? '')) {
            const delay = call.arguments[1];
            if (delay && ts.isNumericLiteral(delay) && Number(delay.text.replace(/_/g, '')) >= 50 && inPromiseCtor(call) && isPlainWakeup(call.arguments[0])) st.sleeps.push(call);
          } else if (p === 'sleep' && sleepOk(call)) {
            st.sleeps.push(call);
          } else if (p === 'delay' && call.arguments[0] && ts.isNumericLiteral(call.arguments[0]) && sleepOk(call)) {
            st.sleeps.push(call);
          }
        }
      }

      const visit = (node, cond) => {
        if (ts.isCallExpression(node)) handleCall(node, cond);
        else if (ts.isThrowStatement(node)) st.throws++;

        if (ts.isIfStatement(node)) {
          const exhaustive = node.elseStatement && directAssertion(node.thenStatement) && directAssertion(node.elseStatement);
          visit(node.expression, cond);
          visit(node.thenStatement, exhaustive ? cond : 'if');
          if (node.elseStatement) visit(node.elseStatement, exhaustive ? cond : 'if');
          return;
        }
        if (ts.isConditionalExpression(node)) {
          visit(node.condition, cond);
          const exhaustive = directAssertion(node.whenTrue) && directAssertion(node.whenFalse);
          visit(node.whenTrue, exhaustive ? cond : 'ternary');
          visit(node.whenFalse, exhaustive ? cond : 'ternary');
          return;
        }
        if (ts.isSwitchStatement(node)) {
          visit(node.expression, cond);
          visit(node.caseBlock, 'switch');
          return;
        }
        if (ts.isCatchClause(node)) {
          visit(node.block, 'catch');
          return;
        }
        if (ts.isBinaryExpression(node) && [SK.AmpersandAmpersandToken, SK.BarBarToken, SK.QuestionQuestionToken].includes(node.operatorToken.kind)) {
          visit(node.left, cond);
          visit(node.right, 'logical');
          return;
        }
        ts.forEachChild(node, (c) => visit(c, cond));
      };
      visit(cb.body, null);

      const smells = [];
      const flag = (rule, node, extra) => {
        smells.push(rule);
        add(rule, node, title, extra);
      };

      const strongOther = st.other + st.helper + st.supertestStrong + st.throws;
      const total = st.expects.length + strongOther + st.status;
      const exprOnly = strongOther === 0 && st.status === 0 && st.expects.length > 0 && st.implicit === 0;

      if (total === 0) {
        if (st.implicit > 0) flag('IMPLICIT_ASSERT_ONLY', declNode);
        else if (st.unresolved.size || scopeHookAsserts) unresolvedHelperTests += st.unresolved.size ? 1 : 0;
        else flag('NO_ASSERT', declNode);
      } else if (st.expects.length === 0 && strongOther === 0 && st.status > 0) {
        flag('STATUS_ONLY', declNode);
      } else if (exprOnly) {
        if (st.expects.every(isWeak)) {
          flag('WEAK_ONLY', declNode);
          const scaffoldTitle = /should (be )?creat/i.test(titleOwn) || /should be defined/i.test(titleOwn);
          if (scaffoldTitle && st.expects.every((r) => !r.mods.includes('not') && (r.matcher === 'toBeTruthy' || r.matcher === 'toBeDefined'))) {
            flag('SCAFFOLD', declNode);
          }
        } else if (st.expects.every((r) => r.matcher && SNAPSHOT_MATCHERS.has(r.matcher))) {
          flag('SNAPSHOT_ONLY', declNode);
        }
      }

      const conditional = st.expects.filter((r) => r.cond && !(r.cond === 'catch' && st.assertionsDecl));
      const allConditional = conditional.length === st.expects.length && strongOther === 0 && st.status === 0 && st.implicit === 0;
      if (conditional.length && allConditional) flag('CONDITIONAL_EXPECT', conditional[0].node, { via: conditional[0].cond });
      for (const t of st.tauto) flag('TAUTOLOGY', t.node, { why: t.why });
      for (const n of st.unawaited) flag('UNAWAITED_ASYNC_EXPECT', n);
      for (const n of st.sleeps) flag('SLEEP', n);

      return {
        smells,
        assertions: {
          expect: st.expects.length,
          other: strongOther,
          status: st.status,
          implicit: st.implicit,
          unresolvedHelpers: [...st.unresolved],
        },
      };
    }

    function isWeak(r) {
      if (!r.matcher) return false;
      const not = r.mods.includes('not');
      const n = r.args.length;
      const m = r.matcher;
      if (n === 1 && ts.isCallExpression(r.args[0]) && pathOf(r.args[0].expression) === 'expect.anything') return true;
      if (m === 'toBeInstanceOf') return !not && !r.mods.includes('rejects');
      if (m === 'toBeDefined' || m === 'toBeTruthy') return !not;
      if (m === 'toBeUndefined' || m === 'toBeNull') return not;
      if (m === 'toHaveBeenCalled') return !not && n === 0;
      if (m === 'toThrow' || m === 'toThrowError') return n === 0;
      return false;
    }

    function structure(node, stack) {
      ts.forEachChild(node, (child) => {
        if (ts.isCallExpression(child)) {
          const info = classifyCall(child);
          const parsed = info && parseDeclaration(child, info, sf);
          if (parsed) {
            handleDeclaration(child, info, parsed, stack);
            return;
          }
        }
        structure(child, stack);
      });
    }

    function handleDeclaration(call, info, parsed, stack) {
      const chainTitles = [...stack.map((s) => s.title), parsed.title];
      const fullTitle = chainTitles.join(' > ');
      const flags = {
        focused: info.flags.focused || stack.some((s) => s.flags.focused),
        skipped: info.flags.skipped || stack.some((s) => s.flags.skipped),
        todo: info.flags.todo,
        each: info.flags.each || stack.some((s) => s.flags.each),
      };
      if (info.flags.focused) add('FOCUSED', call, fullTitle);
      if (info.flags.skipped) add('DISABLED', call, fullTitle);
      if (info.flags.todo) add('TODO', call, fullTitle);

      for (const arg of call.arguments.slice(1)) {
        if (!ts.isObjectLiteralExpression(arg)) continue;
        for (const prop of arg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && /^retr(y|ies)$/.test(prop.name.text) && !(ts.isNumericLiteral(prop.initializer) && Number(prop.initializer.text) === 0)) {
            add('RETRY', prop, fullTitle);
          }
        }
      }

      if (info.kind === 'suite') {
        const scope = { title: parsed.title, flags: info.flags, hookAsserts: ts.isBlock(parsed.cb.body) && hookAssertsIn(parsed.cb.body.statements) };
        structure(parsed.cb.body, [...stack, scope]);
        return;
      }

      testRanges.push({ start: call.getStart(sf), end: call.getEnd(), title: fullTitle });
      const record = {
        file,
        line: lineOf(call),
        title: fullTitle,
        describe: stack.map((s) => s.title),
        flags,
        assertions: null,
        smells: [],
      };
      if (parsed.cb && !flags.skipped && !flags.todo) {
        const result = analyzeBody(parsed.cb, fullTitle, parsed.title, call, stack.some((s) => s.hookAsserts) || fileHookAsserts);
        record.assertions = result.assertions;
        record.smells = result.smells;
      }
      for (const rule of ['FOCUSED', 'DISABLED', 'TODO']) {
        if ((rule === 'FOCUSED' && flags.focused) || (rule === 'DISABLED' && flags.skipped) || (rule === 'TODO' && flags.todo)) {
          record.smells.push(rule);
        }
      }
      if (collectTests) tests.push(record);
      testsExamined++;
    }

    function globalWalk(node) {
      if (ts.isCatchClause(node)) {
        const block = node.block;
        if (block.statements.length === 0 && text.slice(block.getStart(sf) + 1, block.getEnd() - 1).trim() === '') {
          add('EMPTY_CATCH', node, '');
        }
      }
      if (ts.isCallExpression(node)) {
        const e = node.expression;
        const p = pathOf(e);
        if (ts.isPropertyAccessExpression(e) && e.name.text === 'overrideGuard') {
          guardOverrideSeen = true;
          let allowAll = false;
          const pa = node.parent;
          if (pa && ts.isPropertyAccessExpression(pa) && pa.expression === node && pa.name.text === 'useValue' && ts.isCallExpression(pa.parent)) {
            const arg = pa.parent.arguments[0];
            if (arg && ts.isObjectLiteralExpression(arg)) {
              for (const prop of arg.properties) {
                const named = prop.name && ts.isIdentifier(prop.name) && prop.name.text === 'canActivate';
                if (!named) continue;
                if (ts.isMethodDeclaration(prop) && fnReturnsTrue(prop)) allowAll = true;
                else if (ts.isPropertyAssignment(prop) && returnsTrueish(prop.initializer)) allowAll = true;
                else if (ts.isPropertyAssignment(prop) && fnReturnsTrue(prop.initializer)) allowAll = true;
              }
            }
          }
          if (allowAll) guardAllowAll = true;
          add('GUARD_OVERRIDE', node, '', { allowAll });
        }
        if (ts.isPropertyAccessExpression(e)) {
          const name = e.name.text;
          const arg = node.arguments[0];
          const isTrueMock =
            (/^mock(Return|Resolved)Value(Once)?$/.test(name) && arg && arg.kind === SK.TrueKeyword) ||
            (/^mockImplementation(Once)?$/.test(name) && arg && fnReturnsTrue(arg));
          if (isTrueMock) {
            const receiver = text.slice(e.expression.getStart(sf), Math.min(e.expression.getEnd(), e.expression.getStart(sf) + 300));
            if (isPermissionReceiver(receiver)) add('MOCK_PERMISSION_TRUE', node, '');
          }
        }
        if (p === 'jest.retryTimes' && node.arguments[0] && !(ts.isNumericLiteral(node.arguments[0]) && Number(node.arguments[0].text) === 0)) add('RETRY', node, '');
        else if (p && p.startsWith('vi.retry')) add('RETRY', node, '');
        else if (p === 'test.describe.configure' && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
          const hit = node.arguments[0].properties.find(
            (pr) => ts.isPropertyAssignment(pr) && ts.isIdentifier(pr.name) && pr.name.text === 'retries' && !(ts.isNumericLiteral(pr.initializer) && Number(pr.initializer.text) === 0),
          );
          if (hit) add('RETRY', node, '');
        }
      }
      ts.forEachChild(node, globalWalk);
    }

    let testsExamined = 0;
    const fileHookAsserts = hookAssertsIn(sf.statements);
    structure(sf, []);
    globalWalk(sf);

    const innermost = (pos) => {
      let best = null;
      for (const r of testRanges) if (pos >= r.start && pos < r.end && (!best || r.end - r.start < best.end - best.start)) best = r;
      return best;
    };
    for (const f of findings) {
      if (!f.test && f.test !== undefined) {
        const t = innermost(f.pos);
        f.test = t ? t.title : '';
      }
      delete f.pos;
    }
    return { findings, tests, testsExamined, guardOverrideSeen, guardAllowAll, unresolvedHelperTests };
  }

  return { scanSpec, scanProdFile };
}

function scanTextRules(file, text, scope, findings, { secrets }) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
    const m = /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED['"\]]?\s*[:=]+\s*['"]?0/.exec(line);
    const insideString = m && (line.slice(0, m.index).match(/['"`]/g) ?? []).length % 2 === 1;
    if (m && !insideString) findings.push({ rule: 'TLS_DISABLED', file, line: i + 1, test: '', snippet: clip(line), severity: SEVERITY.TLS_DISABLED, scope });
  }
  if (!secrets) return;
  for (const { re, kind } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (SECRET_PLACEHOLDER_RE.test(m[0])) continue;
      if (kind === 'private-key' && !/^[\sA-Za-z0-9+/=\\n]{64,}/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 400))) continue;
      const masked = `${m[0].slice(0, 6)}...[masked ${m[0].length} chars]`;
      const line = lineOfOffset(text, m.index);
      findings.push({ rule: 'SECRET_LIKE', file, line, test: '', snippet: masked, severity: SEVERITY.SECRET_LIKE, kind, scope });
    }
  }
}

export function scanRepo(ts, opts) {
  const started = Date.now();
  const repo = path.resolve(opts.repo ?? '.');
  const analyzer = createAnalyzer(ts);
  const prefixes = (opts.paths ?? []).map((p) => toPosix(p).replace(/\/+$/, ''));
  const underPaths = (rel) => prefixes.length === 0 || prefixes.some((p) => rel === p || rel.startsWith(`${p}/`));

  let tracked = null;
  const trackedFiles = () => (tracked ??= listTrackedFiles(repo, { noGit: opts.noGit }));

  let specFiles;
  if (opts.files && opts.files.length) {
    specFiles = opts.files.map((f) => {
      const abs = fs.existsSync(path.resolve(f)) ? path.resolve(f) : path.resolve(repo, f);
      const rel = toPosix(path.relative(repo, abs));
      return { rel: rel.startsWith('..') ? toPosix(abs) : rel, abs };
    });
  } else {
    specFiles = trackedFiles()
      .filter((f) => isSpecFile(f) && underPaths(f))
      .map((rel) => ({ rel, abs: path.join(repo, rel) }));
  }
  if (opts.maxFiles) specFiles = specFiles.slice(0, Number(opts.maxFiles));

  const findings = [];
  const tests = [];
  const filesWithOverride = new Set();
  const allowAllFiles = new Set();
  const unreadable = [];
  let filesExamined = 0;
  let testsExamined = 0;
  let unresolvedHelperTests = 0;
  const e2eFiles = new Set();

  for (const { rel, abs } of specFiles) {
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      unreadable.push(rel);
      continue;
    }
    let result;
    try {
      result = analyzer.scanSpec(rel, text, { collectTests: !!opts.tests });
    } catch (err) {
      unreadable.push(`${rel} (${err.message})`);
      continue;
    }
    filesExamined++;
    if (/e2e/i.test(rel)) e2eFiles.add(rel);
    testsExamined += result.testsExamined;
    unresolvedHelperTests += result.unresolvedHelperTests;
    findings.push(...result.findings);
    tests.push(...result.tests);
    if (result.guardOverrideSeen) filesWithOverride.add(rel);
    if (result.guardAllowAll) allowAllFiles.add(rel);
    scanTextRules(rel, text, 'spec', findings, { secrets: true });
  }

  const srcDirs = (opts.srcDir && opts.srcDir.length ? opts.srcDir : ['src']).map((d) => toPosix(d).replace(/\/+$/, ''));
  const prod = [];
  let prodFilesExamined = 0;
  const specSet = new Set(specFiles.map((f) => f.rel));
  for (const rel of trackedFiles()) {
    if (!underPaths(rel)) continue;
    const inSrc = srcDirs.some((d) => rel.startsWith(`${d}/`));
    if (inSrc && /\.(ts|tsx|js)$/.test(rel) && !SPEC_RE.test(rel) && !/\.d\.ts$/.test(rel) && !PROD_EXCLUDE_RE.test(rel)) {
      let text;
      try {
        text = fs.readFileSync(path.join(repo, rel), 'utf8');
      } catch {
        continue;
      }
      prodFilesExamined++;
      if (!PROD_PREFILTER_RE.test(text)) continue;
      prod.push(...analyzer.scanProdFile(rel, text));
      scanTextRules(rel, text, 'src', findings, { secrets: false });
    } else if (!specSet.has(rel) && FIXTURE_DIR_RE.test(rel) && FIXTURE_EXT_RE.test(rel) && !SPEC_RE.test(rel)) {
      let text;
      try {
        if (fs.statSync(path.join(repo, rel)).size > 512 * 1024) continue;
        text = fs.readFileSync(path.join(repo, rel), 'utf8');
      } catch {
        continue;
      }
      scanTextRules(rel, text, 'fixture', findings, { secrets: true });
    }
  }

  findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  prod.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const summary = {};
  for (const f of [...findings, ...prod]) summary[f.rule] = (summary[f.rule] ?? 0) + 1;

  const e2eWithOverride = [...filesWithOverride].filter((f) => e2eFiles.has(f)).length;
  const report = {
    tool: 'smell-scan',
    version: 1,
    repo: toPosix(repo),
    filesExamined,
    testsExamined,
    prodFilesExamined,
    summary,
    guardOverride: {
      e2eFiles: e2eFiles.size,
      e2eFilesWithOverride: e2eWithOverride,
      filesWithOverride: filesWithOverride.size,
      allowAllFiles: allowAllFiles.size,
      ratio: e2eFiles.size ? Math.round((e2eWithOverride / e2eFiles.size) * 1000) / 1000 : null,
    },
    note: 'Static smells are hypotheses for triage, not verdicts. NO_ASSERT is suppressed when the test calls a helper imported from a relative path (counted in suppressedUnresolvedHelperTests).',
    suppressedUnresolvedHelperTests: unresolvedHelperTests,
    unreadable,
    durationMs: Date.now() - started,
    findings,
    prod,
  };
  if (opts.tests) report.tests = tests;
  return report;
}

function humanSummary(report) {
  const lines = [
    `smell-scan: ${report.filesExamined} spec files, ${report.testsExamined} tests, ${report.prodFilesExamined} prod files in ${(report.durationMs / 1000).toFixed(1)}s`,
  ];
  for (const [rule, n] of Object.entries(report.summary).sort((a, b) => b[1] - a[1])) lines.push(`  ${rule}: ${n}`);
  const g = report.guardOverride;
  lines.push(`  guard override: ${g.filesWithOverride} files (${g.allowAllFiles} allow-all), e2e ratio ${g.ratio ?? 'n/a'}`);
  if (report.unreadable.length) lines.push(`  unreadable: ${report.unreadable.length}`);
  return `${lines.join('\n')}\n`;
}

export async function main(argv) {
  const opts = parseArgs(argv, {
    repo: 'string',
    paths: 'list',
    files: 'list',
    'src-dir': 'list',
    out: 'string',
    'max-files': 'string',
    tests: 'boolean',
    ts: 'string',
    'no-git': 'boolean',
    help: 'boolean',
  });
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const repo = path.resolve(opts.repo ?? '.');
  const ts = loadTypescript(repo, opts.ts);
  if (!ts) {
    process.stderr.write(`smell-scan: cannot resolve "typescript" from ${repo}. Install it in the target repo or pass --ts <path-to-typescript-module>.\n`);
    return 3;
  }
  const report = scanRepo(ts, { ...opts, repo });
  writeJson(report, opts.out);
  process.stderr.write(humanSummary(report));
  if (report.filesExamined === 0) {
    process.stderr.write('smell-scan: no spec file was read; an unread input is never clean.\n');
    return 2;
  }
  return 0;
}

if (isMain(import.meta.url)) runCli(main);
