/**
 * Mutant operators. Every operator is a text edit at AST positions from the repo's own TypeScript and is
 * built to keep compiling under strict tsconfigs (noUnusedLocals, noUnusedParameters, noImplicitReturns):
 * code that holds a reference is never deleted, it is made unreachable with a condition the compiler
 * cannot fold (`Date.now() < 0`), so every local, parameter and private member stays used.
 */

export const NEVER = 'Date.now() < 0';
export const ALWAYS = 'Date.now() >= 0';

export const OPERATORS = [
  'EMPTY_BODY',
  'RETURN_DEFAULT',
  'DROP_PROP',
  'CHAIN_DROP',
  'BOUNDARY',
  'EQUALITY',
  'LOGICAL',
  'NEGATE',
  'REMOVE_THROW',
  'REMOVE_CALL',
  'REMOVE_ASSIGN',
  'ARITH',
  'PASSTHROUGH',
];

const PRIORITY = {
  DROP_PROP: 9,
  CHAIN_DROP: 9,
  BOUNDARY: 8,
  LOGICAL: 8,
  EQUALITY: 7,
  NEGATE: 6,
  REMOVE_THROW: 6,
  REMOVE_CALL: 5,
  REMOVE_ASSIGN: 5,
  PASSTHROUGH: 5,
  RETURN_DEFAULT: 4,
  ARITH: 3,
};

const BINARY_SWAPS = {
  '<': ['<=', 'BOUNDARY'],
  '<=': ['<', 'BOUNDARY'],
  '>': ['>=', 'BOUNDARY'],
  '>=': ['>', 'BOUNDARY'],
  '===': ['!==', 'EQUALITY'],
  '!==': ['===', 'EQUALITY'],
  '==': ['!=', 'EQUALITY'],
  '!=': ['==', 'EQUALITY'],
  '&&': ['||', 'LOGICAL'],
  '||': ['&&', 'LOGICAL'],
  '??': ['||', 'LOGICAL'],
  '+': ['-', 'ARITH'],
  '-': ['+', 'ARITH'],
  '*': ['/', 'ARITH'],
  '/': ['*', 'ARITH'],
  '%': ['*', 'ARITH'],
};

/** Logging, metrics and tracing: statements whose removal no test should be asked to notice. */
export const ARID_DEFAULT =
  /(^|[.\s(])(console|logger|log|debug|verbose|trace|metrics|telemetry|tracer|span|Sentry|analytics)\b|\.(log|debug|info|warn|verbose|trace)\(/;
/** Never arid even when it looks like logging: an audit trail is a published side effect. */
export const NOT_ARID_DEFAULT = /audit/i;

/** Query-builder links and collection filters whose removal keeps the type (they return `this` or the same array). */
export const CHAIN_METHODS =
  /^(where|andWhere|orWhere|having|andHaving|orHaving|innerJoin\w*|leftJoin\w*|orderBy|addOrderBy|take|skip|limit|offset|withDeleted|filter)$/;

/** Accepts EMPTY_BODY, empty-body or empty_body. */
export function normalizeOp(name) {
  const op = String(name).trim().toUpperCase().replace(/-/g, '_');
  if (!OPERATORS.includes(op)) throw new Error(`unknown operator ${name} (known: ${OPERATORS.join(', ')})`);
  return op;
}

export const lineOf = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function defaultFor(ts, checker, type, cast) {
  if (!type) return cast('undefined');
  const flags = type.getFlags();
  if (flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return '';
  if (flags & ts.TypeFlags.NumberLike) return '0';
  if (flags & ts.TypeFlags.StringLike) return "''";
  if (flags & ts.TypeFlags.BooleanLike) return 'false';
  if (checker.isArrayType?.(type)) return '[]';
  return cast('undefined');
}

/** The declared (or inferred) return type of a function, awaited when it is async. */
function returnTypeOf(ts, checker, fn) {
  const signature = checker.getSignatureFromDeclaration(fn);
  let type = signature ? checker.getReturnTypeOfSignature(signature) : undefined;
  const isAsync = fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
  if (isAsync && type && checker.getAwaitedType) type = checker.getAwaitedType(type);
  return type;
}

function functionReturnDefault(ts, checker, fn, cast) {
  if (ts.isConstructorDeclaration(fn) || ts.isSetAccessor(fn)) return '';
  return defaultFor(ts, checker, returnTypeOf(ts, checker, fn), cast);
}

/** Marks the escape value `undefined as any`: only for object types, where no plain value of the type exists. */
const ANY = Symbol('undefined as any');

function plainDefault(ts, checker, type) {
  const flags = type.getFlags();
  const F = ts.TypeFlags;
  if (flags & (F.StringLiteral | F.NumberLiteral | F.BigIntLiteral | F.BooleanLiteral | F.EnumLiteral)) return checker.typeToString(type);
  if (flags & F.NumberLike) return '0';
  if (flags & F.StringLike) return "''";
  if (flags & F.BigIntLike) return '0n';
  if (flags & F.BooleanLike) return 'false';
  if (checker.isArrayType?.(type)) return '[]';
  return null;
}

/**
 * The values EMPTY_BODY tries, in order, each checked by the type checker: `''` means a bare `return;`.
 * Literal and literal-union types get their own first literal (`'USD'`, `Kind.A`), a union with undefined or
 * null gets that, primitives get 0, '', false, arrays []. Only an object type with no plain value gets the
 * `undefined as any` escape: a literal domain is never escaped with a cast (it would return a value the type
 * forbids). When no value type-checks, the mutant is INVALID.
 */
function returnLadder(ts, checker, fn) {
  if (ts.isConstructorDeclaration(fn) || ts.isSetAccessor(fn)) return [''];
  const type = returnTypeOf(ts, checker, fn);
  if (!type) return [ANY];
  const F = ts.TypeFlags;
  if (type.getFlags() & (F.Void | F.Undefined)) return [''];
  let out;
  if (type.isUnion()) {
    out = [];
    if (type.types.some((m) => m.getFlags() & (F.Undefined | F.Void))) out.push('undefined');
    if (type.types.some((m) => m.getFlags() & F.Null)) out.push('null');
    for (const m of type.types) {
      const d = plainDefault(ts, checker, m);
      if (d !== null) out.push(d);
    }
    out = [...new Set(out)];
  } else {
    const d = plainDefault(ts, checker, type);
    out = d === null ? [] : [d];
  }
  if (out.length === 0) return [ANY];
  // No declared return type: the inferred one may be narrower than any value we can name; allow the escape last.
  if (!fn.type && !out.includes(ANY)) out.push(ANY);
  return out;
}

const unwrapParens = (ts, node) => {
  let n = node;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
};

export const isFunctionLike = (ts, n) =>
  ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isGetAccessor(n);

/** A readable name for a function-like node: its own name, or the variable or property it is bound to. */
export function functionName(ts, sf, node) {
  if (node.name) return node.name.getText(sf);
  const parent = node.parent;
  if (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent))) return parent.name.getText(sf);
  return '<anonymous>';
}

/** Lines of a function's statements (never its braces: V8 marks the closing brace of an unexecuted method as covered). */
export function statementPoints(ts, sf, fn) {
  const nodes = ts.isBlock(fn.body) ? fn.body.statements : [fn.body];
  return nodes.map((st) => ({ offset: st.getStart(sf), line: lineOf(sf, st.getStart(sf)) }));
}

/**
 * Candidate mutants for the lines in `lineSet` (null = whole file). Each mutant carries text edits on the
 * original source plus fallback edit sets, tried in order when the primary form does not type-check.
 */
export function generateMutants(ts, checker, sf, { lineSet = null, within = null, arid = ARID_DEFAULT, notArid = NOT_ARID_DEFAULT, ops = null, isTs = true } = {}) {
  const mutants = [];
  const cast = (expr) => (isTs ? `(${expr} as any)` : `(${expr})`);
  const want = (op) => ops === null || ops.includes(op);
  // `within`: source ranges of the named target functions (--function); nothing outside them, never an enclosing function.
  const inRanges = (node) => within === null || within.some((r) => node.getStart(sf) >= r.start && node.getEnd() <= r.end);
  const inScope = (node) => (lineSet === null || lineSet.has(lineOf(sf, node.getStart(sf)))) && inRanges(node);
  const statementOf = (node) => {
    for (let n = node; n && n !== sf; n = n.parent) {
      if (n.kind >= ts.SyntaxKind.FirstStatement && n.kind <= ts.SyntaxKind.LastStatement && !ts.isBlock(n)) return n.getStart(sf);
    }
    return node.getStart(sf);
  };
  const isArid = (text) => arid.test(text) && !notArid.test(text);
  let currentFn = null;
  // `at`: the node whose position names the mutant (a dropped chain link sits on its `.method` line).
  const add = (op, node, description, edits, alternatives = [], at = node) => {
    if (!want(op)) return null;
    const start = at.getStart(sf);
    const mutant = {
      op,
      fn: currentFn,
      line: lineOf(sf, start),
      start,
      description,
      snippet: node.getText(sf).split('\n')[0].slice(0, 120),
      edits,
      alternatives,
      priority: PRIORITY[op] ?? 0,
      stmt: statementOf(node),
      points: [{ offset: start, line: lineOf(sf, start) }],
    };
    mutants.push(mutant);
    return mutant;
  };
  const isChainLink = (node) => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && CHAIN_METHODS.test(node.expression.name.getText(sf));
  const wrapNever = (node) => [{ start: node.getStart(sf), end: node.getEnd(), text: `if (${NEVER}) { ${node.getText(sf)} }` }];

  function visit(node, fn) {
    if (ts.isImportDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isDecorator(node)) return;
    if (ts.isModuleDeclaration(node) && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return;
    if (isFunctionLike(ts, node) && node.body) {
      const points = statementPoints(ts, sf, node);
      const touched = lineSet === null || points.some((p) => lineSet.has(p.line));
      if (touched && inRanges(node) && want('EMPTY_BODY') && !node.asteriskToken && points.length > 0) {
        const ladder = returnLadder(ts, checker, node);
        const name = functionName(ts, sf, node);
        const start = node.getStart(sf);
        const base = { op: 'EMPTY_BODY', line: lineOf(sf, start), start, fn: name, points, priority: 100, snippet: node.getText(sf).split('\n')[0].slice(0, 120) };
        const valueText = (v) => (v === ANY ? cast('undefined') : v);
        if (ts.isBlock(node.body)) {
          const at = node.body.getStart(sf) + 1;
          const forms = ladder.map((v) => [{ start: at, end: at, text: ` if (${ALWAYS}) { return${v === '' ? '' : ` ${valueText(v)}`}; } ` }]);
          const first = ladder[0] === '' ? '' : ` ${valueText(ladder[0])}`;
          mutants.push({ ...base, description: `body of ${name} replaced by "return${first}"`, edits: forms[0], alternatives: forms.slice(1) });
        } else {
          const bodyText = node.body.getText(sf);
          const forms = ladder.map((v) => [{ start: node.body.getStart(sf), end: node.body.getEnd(), text: `(${ALWAYS} ? ${v === '' ? 'undefined' : valueText(v)} : (${bodyText}))` }]);
          const first = ladder[0] === '' ? 'undefined' : valueText(ladder[0]);
          mutants.push({ ...base, description: `expression body of ${name} replaced by ${first}`, edits: forms[0], alternatives: forms.slice(1) });
        }
      }
      ts.forEachChild(node, (child) => visit(child, node));
      return;
    }
    if (fn && (inScope(node) || (isChainLink(node) && inScope(node.expression.name)))) {
      currentFn = functionName(ts, sf, fn);
      mutateNode(node, fn);
    }
    ts.forEachChild(node, (child) => visit(child, fn));
  }

  function mutateNode(node, fn) {
    const own = node.getText(sf);
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      const cond = ts.isIfStatement(node) ? node.expression : node.condition;
      add('NEGATE', cond, `condition negated: !(${cond.getText(sf).slice(0, 60)})`, [{ start: cond.getStart(sf), end: cond.getEnd(), text: `!(${cond.getText(sf)})` }]);
    }
    if (ts.isBinaryExpression(node)) {
      const opText = node.operatorToken.getText(sf);
      const swap = BINARY_SWAPS[opText];
      if (swap) {
        const [to, op] = swap;
        const numeric = op !== 'ARITH' || (checker.getTypeAtLocation(node).getFlags() & ts.TypeFlags.NumberLike) !== 0;
        if (numeric) add(op, node, `${opText} -> ${to}`, [{ start: node.operatorToken.getStart(sf), end: node.operatorToken.getEnd(), text: to }]);
      }
    }
    if (ts.isExpressionStatement(node) && !isArid(own) && !/^super\s*\(/.test(own)) {
      const e = node.expression;
      const isAssign = ts.isBinaryExpression(e) && e.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && e.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
      const isUpdate = ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e);
      add(isAssign || isUpdate ? 'REMOVE_ASSIGN' : 'REMOVE_CALL', node, `statement removed: ${own.replace(/\s+/g, ' ').slice(0, 60)}`, wrapNever(node));
    }
    if (ts.isThrowStatement(node)) add('REMOVE_THROW', node, 'throw removed', wrapNever(node));
    if (ts.isReturnStatement(node) && node.expression) {
      const expr = node.expression.getText(sf);
      const type = checker.getTypeAtLocation(node.expression);
      const isBool = (type.getFlags() & ts.TypeFlags.BooleanLike) !== 0;
      const dflt = isBool ? null : functionReturnDefault(ts, checker, fn, cast) || 'undefined';
      const replacement = isBool ? `return !(${expr});` : `return (${ALWAYS} ? ${dflt === 'undefined' ? cast('undefined') : cast(dflt)} : (${expr}));`;
      // `return 0` replaced by 0 is the same program: never generate a syntactically equivalent mutant.
      const same = (!isBool && [dflt, cast('undefined')].includes(expr.trim().replace(/^""$/, "''"))) || (!isBool && /^\(?(undefined|void 0)\)?$/.test(expr.trim()) && /undefined/.test(dflt));
      if (!same) add('RETURN_DEFAULT', node, isBool ? 'boolean return negated' : `return value replaced by ${dflt}`, [{ start: node.getStart(sf), end: node.getEnd(), text: replacement }]);
      passThrough(node.expression, fn);
    }
    if (fn && ts.isArrowFunction(fn) && node === fn.body && !ts.isBlock(node)) passThrough(node, fn);
    if (isChainLink(node) && inScope(node.expression.name)) {
      const receiver = node.expression.expression.getText(sf);
      const span = { start: node.getStart(sf), end: node.getEnd() };
      // Fallbacks when the dropped arguments held the only use of a local (TS6133 under noUnusedLocals):
      // keep them referenced through `void [...]`, which the compiler cannot call side-effect free (no TS2695).
      const kept = node.arguments.length ? `(void [${node.arguments.map((a) => a.getText(sf)).join(', ')}], ${receiver})` : null;
      add('CHAIN_DROP', node, `.${node.expression.name.getText(sf)}(...) removed from the chain`, [{ ...span, text: receiver }], [
        ...(kept ? [[{ ...span, text: kept }]] : []),
        [{ ...span, text: cast(receiver) }],
        ...(kept ? [[{ ...span, text: cast(kept) }]] : []),
      ], node.expression.name);
    }
    if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isObjectLiteralExpression(node.parent)) {
      // Only literals that flow into a call, `new` or `return`: query options, payloads, DTOs sent out.
      let top = node.parent;
      while (ts.isObjectLiteralExpression(top.parent) || ts.isPropertyAssignment(top.parent)) top = top.parent;
      if (ts.isCallExpression(top.parent) || ts.isNewExpression(top.parent) || ts.isReturnStatement(top.parent)) {
        const lit = node.parent;
        const kept = lit.properties.filter((p) => p !== node).map((p) => p.getText(sf));
        const without = kept.length ? `{ ${kept.join(', ')} }` : '{}';
        const valueText = ts.isShorthandPropertyAssignment(node) ? node.name.getText(sf) : node.initializer.getText(sf);
        const span = { start: lit.getStart(sf), end: lit.getEnd() };
        let depth = 0;
        for (let up = node.parent; up && up !== top.parent; up = up.parent) depth += 1;
        const m = add('DROP_PROP', node, `property "${node.name.getText(sf)}" removed from object literal`, [{ ...span, text: without }], [
          [{ ...span, text: `(void (${valueText}), ${without})` }],
          [{ ...span, text: cast(`void (${valueText}), ${without}`) }],
        ]);
        if (m) m.priority += depth / 100; // innermost key first (where.organizationId over where)
      }
    }
  }

  /**
   * PASSTHROUGH: a returned call, `new` or object literal built from a parameter becomes that parameter, the
   * "mapping replaced by pass-through" bug (a DTO mapper, a normalizer, a `.map`). Only parameters whose type
   * is assignable to the return type: the mutant never needs a cast.
   */
  function passThrough(expr, fn) {
    if (!want('PASSTHROUGH') || !fn) return;
    let inner = unwrapParens(ts, expr);
    if (ts.isAwaitExpression(inner)) inner = unwrapParens(ts, inner.expression);
    if (!ts.isCallExpression(inner) && !ts.isNewExpression(inner) && !ts.isObjectLiteralExpression(inner)) return;
    const target = returnTypeOf(ts, checker, fn);
    const params = new Map();
    for (const p of fn.parameters ?? []) {
      if (!ts.isIdentifier(p.name)) continue;
      const symbol = checker.getSymbolAtLocation(p.name);
      if (symbol) params.set(symbol, p);
    }
    const used = [];
    const walk = (n) => {
      if (ts.isIdentifier(n)) {
        const symbol = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n);
        const p = params.get(symbol);
        if (p && !used.includes(p)) used.push(p);
      }
      ts.forEachChild(n, walk);
    };
    walk(inner);
    const fits = used.filter((p) => {
      if (!target || !checker.isTypeAssignableTo) return true;
      return checker.isTypeAssignableTo(checker.getTypeAtLocation(p.name), target);
    });
    if (fits.length === 0) return;
    const span = { start: expr.getStart(sf), end: expr.getEnd() };
    const form = (p) => [{ ...span, text: `(${ALWAYS} ? ${p.name.getText(sf)} : (${expr.getText(sf)}))` }];
    add('PASSTHROUGH', expr, `returns the parameter "${fits[0].name.getText(sf)}" instead of the value built from it`, form(fits[0]), fits.slice(1).map(form));
  }

  visit(sf, null);
  return mutants.map((m, i) => ({ ...m, id: `M${i + 1}` }));
}

export function applyEdits(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

const statementKey = (m) => m.stmt ?? `line:${m.line}`;

/** Candidates grouped by statement (first line order), each group best priority first. */
function statementGroups(all) {
  const groups = new Map();
  for (const m of all.filter((x) => x.op !== 'EMPTY_BODY')) {
    const key = statementKey(m);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const list = [...groups.values()].map((g) => [...g].sort((a, b) => b.priority - a.priority || a.line - b.line));
  return list.sort((a, b) => Math.min(...a.map((m) => m.line)) - Math.min(...b.map((m) => m.line)));
}

/** `k` items of `list` evenly spread over it (ends included), then the others in their order. */
function spread(list, k) {
  if (k <= 0 || k >= list.length) return list;
  const picks = k === 1 ? [0] : Array.from({ length: k }, (_, i) => Math.round((i * (list.length - 1)) / (k - 1)));
  const chosen = new Set(picks);
  return [...picks.map((i) => list[i]), ...list.filter((_, i) => !chosen.has(i))];
}

/**
 * Selection order: every EMPTY_BODY first (one per function), then rounds over statements: round 1 is the
 * best mutant of each statement, round 2 the second best, at most `perStatement` per statement. When the
 * budget cannot cover a round, the picks spread evenly over the statements instead of taking the first ones.
 */
export function selectionOrder(all, { perStatement = 2, max = Infinity } = {}) {
  const extreme = all.filter((m) => m.op === 'EMPTY_BODY');
  const groups = statementGroups(all);
  const out = [...extreme];
  for (let round = 0; round < perStatement; round += 1) {
    const members = groups.map((g) => g[round]).filter(Boolean);
    out.push(...spread(members, Math.max(0, max - out.length)));
  }
  return out;
}

/** Google-style selection: EMPTY_BODY per function, then one mutant per statement and a second per statement, capped. */
export function selectMutants(all, { perStatement = 2, max = 20 } = {}) {
  if (max <= 0) return [];
  return selectionOrder(all, { perStatement, max }).slice(0, max);
}

/**
 * Draws mutants for a budget of RUNS. `invalid(m)` frees the slot (an INVALID mutant never runs) and puts
 * the next candidate of the same statement first; `ran(m)` consumes one. At most `perStatement` runs per
 * statement; EMPTY_BODY has its own type ladder and no replacement.
 */
export function createPicker(all, { max = 20, perStatement = 2 } = {}) {
  const queue = selectionOrder(all, { perStatement, max });
  const groups = new Map(statementGroups(all).map((g) => [statementKey(g[0]), g]));
  const taken = new Set();
  const runsPer = new Map();
  let runs = 0;
  return {
    next() {
      while (runs < max && queue.length) {
        const m = queue.shift();
        if (taken.has(m)) continue;
        if (m.op !== 'EMPTY_BODY' && (runsPer.get(statementKey(m)) ?? 0) >= perStatement) continue;
        taken.add(m);
        return m;
      }
      return null;
    },
    ran(m) {
      runs += 1;
      if (m.op !== 'EMPTY_BODY') runsPer.set(statementKey(m), (runsPer.get(statementKey(m)) ?? 0) + 1);
    },
    invalid(m) {
      if (m.op === 'EMPTY_BODY') return;
      const next = (groups.get(statementKey(m)) ?? []).find((x) => !taken.has(x));
      if (next) queue.unshift(next);
    },
  };
}
