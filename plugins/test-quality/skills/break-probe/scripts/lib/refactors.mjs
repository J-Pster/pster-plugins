/**
 * Behavior-preserving transforms ("anti-mutants", rule A2). A test that turns red on one of them checks
 * structure, not behavior: it is a change detector, and a kill it makes does not count.
 *   RENAME_LOCAL    rename a local variable or parameter (shorthand properties and destructuring expanded)
 *   RENAME_PRIVATE  rename a private member (`private x`, `#x`, private constructor parameter properties)
 *   REORDER_KEYS    reverse the keys of an object literal whose values have no side effects
 *   GUARD_FORM      `if (c) return x; rest` -> `if (!(c)) { rest } else { return x; }`
 *   LOG_TEXT        change the text of a log message (arid call)
 */
import { ARID_DEFAULT, NOT_ARID_DEFAULT, isFunctionLike, lineOf } from './mutants.mjs';

export const TRANSFORMS = ['RENAME_LOCAL', 'RENAME_PRIVATE', 'REORDER_KEYS', 'GUARD_FORM', 'LOG_TEXT'];

export function normalizeTransform(name) {
  const t = String(name).trim().toUpperCase().replace(/-/g, '_');
  if (!TRANSFORMS.includes(t)) throw new Error(`unknown transform ${name} (known: ${TRANSFORMS.join(', ')})`);
  return t;
}

// Keys whose order is behavior (sort priority, selected columns): never reordered.
const ORDERED_KEY_RE = /^(order|orderBy|sort|sortBy|select|columns|fields|headers)$/i;
const ORDER_REVEALING_CALL_RE = /^(Object\.(keys|values|entries)|JSON\.stringify)$/;

function hasFunctionAncestor(ts, node) {
  for (let up = node.parent; up; up = up.parent) if (isFunctionLike(ts, up) || ts.isConstructorDeclaration(up)) return true;
  return false;
}

function hasDecorators(ts, node) {
  return Boolean(ts.canHaveDecorators?.(node) && ts.getDecorators?.(node)?.length);
}

function isPrivateMember(ts, node) {
  if (ts.isPrivateIdentifier?.(node.name)) return true;
  return (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Private) !== 0;
}

function isPure(ts, e) {
  if (!e) return true;
  if (ts.isIdentifier(e) || ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword, ts.SyntaxKind.ThisKeyword].includes(e.kind)) return true;
  if (ts.isPropertyAccessExpression(e)) return isPure(ts, e.expression);
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return isPure(ts, e.expression);
  if (ts.isPrefixUnaryExpression(e)) return e.operator !== ts.SyntaxKind.PlusPlusToken && e.operator !== ts.SyntaxKind.MinusMinusToken && isPure(ts, e.operand);
  if (ts.isBinaryExpression(e)) {
    const k = e.operatorToken.kind;
    return !(k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment) && isPure(ts, e.left) && isPure(ts, e.right);
  }
  if (ts.isConditionalExpression(e)) return isPure(ts, e.condition) && isPure(ts, e.whenTrue) && isPure(ts, e.whenFalse);
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && isPure(ts, x));
  if (ts.isTemplateExpression(e)) return e.templateSpans.every((s) => isPure(ts, s.expression));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) => (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isPure(ts, p.initializer)) || ts.isShorthandPropertyAssignment(p));
  }
  return false;
}

/**
 * Candidate refactors for the lines in `lineSet` (null = whole file). Each is { id, transform, line,
 * description, edits }; edits of one candidate never overlap.
 */
export function generateRefactors(ts, checker, sf, { lineSet = null, arid = ARID_DEFAULT, notArid = NOT_ARID_DEFAULT, transforms = null } = {}) {
  const text = sf.getFullText();
  const want = (t) => transforms === null || transforms.includes(t);
  const inScope = (node) => lineSet === null || lineSet.has(lineOf(sf, node.getStart(sf)));
  const isArid = (s) => arid.test(s) && !notArid.test(s);
  const out = [];
  const names = new Set();
  const refs = [];
  const collect = (node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier?.(node)) {
      names.add(node.text);
      refs.push(node);
    } else if (ts.isStringLiteral(node) && ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node) {
      refs.push(node);
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);
  const fresh = (base) => {
    const plain = base.replace(/^#/, '');
    let candidate = `${plain}Bp`;
    for (let i = 2; names.has(candidate); i += 1) candidate = `${plain}Bp${i}`;
    names.add(candidate);
    return base.startsWith('#') ? `#${candidate}` : candidate;
  };
  const push = (transform, node, description, edits) => {
    if (edits.length === 0) return;
    out.push({ transform, line: lineOf(sf, node.getStart(sf)), description, edits });
  };

  /** Every reference of the symbol(s) declared by `decl`, renamed; shorthand and binding shorthand expanded. */
  const renameEdits = (decl, oldName, newName, isLocal) => {
    const edits = [];
    for (const id of refs) {
      const parent = id.parent;
      if (ts.isStringLiteral(id)) {
        const sym = checker.getSymbolAtLocation(id);
        if (sym?.declarations?.includes(decl)) edits.push({ start: id.getStart(sf) + 1, end: id.getEnd() - 1, text: newName });
        continue;
      }
      if (isLocal && ts.isShorthandPropertyAssignment(parent) && parent.name === id) {
        const value = checker.getShorthandAssignmentValueSymbol(parent);
        if (value?.declarations?.includes(decl)) edits.push({ start: id.getStart(sf), end: id.getEnd(), text: `${oldName}: ${newName}` });
        continue;
      }
      if (isLocal && id === decl.name && ts.isBindingElement(decl) && !decl.propertyName && ts.isObjectBindingPattern(decl.parent)) {
        edits.push({ start: id.getStart(sf), end: id.getEnd(), text: `${oldName}: ${newName}` });
        continue;
      }
      const sym = checker.getSymbolAtLocation(id);
      if (sym?.declarations?.includes(decl)) edits.push({ start: id.getStart(sf), end: id.getEnd(), text: newName });
    }
    return edits;
  };

  const chosenSpans = { REORDER_KEYS: [], GUARD_FORM: [] };
  const insideChosen = (kind, node) => chosenSpans[kind].some(([a, b]) => node.getStart(sf) >= a && node.getEnd() <= b);

  const visit = (node) => {
    // RENAME_LOCAL
    if (want('RENAME_LOCAL') && inScope(node) && hasFunctionAncestor(ts, node)) {
      const isLocalDecl =
        (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) ||
        (ts.isBindingElement(node) && ts.isIdentifier(node.name)) ||
        (ts.isParameter(node) && ts.isIdentifier(node.name) && node.name.text !== 'this' && !node.modifiers?.some((m) => m.kind !== ts.SyntaxKind.Decorator));
      if (isLocalDecl && !(ts.isVariableDeclaration(node) && ts.isCatchClause(node.parent))) {
        const oldName = node.name.text;
        const newName = fresh(oldName);
        push('RENAME_LOCAL', node, `local "${oldName}" renamed to "${newName}"`, renameEdits(node, oldName, newName, true));
      }
    }
    // RENAME_PRIVATE
    if (want('RENAME_PRIVATE') && inScope(node)) {
      const isMember =
        (ts.isPropertyDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) &&
        (ts.isIdentifier(node.name) || ts.isPrivateIdentifier?.(node.name)) && isPrivateMember(ts, node) && !hasDecorators(ts, node);
      const isParamProperty = ts.isParameter(node) && ts.isIdentifier(node.name) && ts.isConstructorDeclaration(node.parent) &&
        (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Private) !== 0;
      if (isMember || isParamProperty) {
        const oldName = node.name.text ?? node.name.getText(sf);
        const newName = fresh(oldName);
        push('RENAME_PRIVATE', node, `private member "${oldName}" renamed to "${newName}"`, renameEdits(node, oldName, newName, false));
      }
    }
    // REORDER_KEYS
    if (want('REORDER_KEYS') && ts.isObjectLiteralExpression(node) && inScope(node) && hasFunctionAncestor(ts, node) && !insideChosen('REORDER_KEYS', node)) {
      const props = node.properties;
      const keyName = (p) => (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null);
      const ok =
        props.length >= 2 &&
        props.every((p) => (ts.isPropertyAssignment(p) && keyName(p) !== null && isPure(ts, p.initializer)) || ts.isShorthandPropertyAssignment(p)) &&
        new Set(props.map((p) => p.name.getText(sf))).size === props.length &&
        !props.some((p) => /^\d+$/.test(keyName(p) ?? p.name.getText(sf)));
      const owner = node.parent;
      const ordered = (ts.isPropertyAssignment(owner) && ORDERED_KEY_RE.test(owner.name.getText(sf))) ||
        (ts.isCallExpression(owner) && ORDER_REVEALING_CALL_RE.test(owner.expression.getText(sf)));
      if (ok && !ordered) {
        const start = props[0].getStart(sf);
        const end = props[props.length - 1].getEnd();
        const reversed = [...props].reverse().map((p) => p.getText(sf)).join(', ');
        chosenSpans.REORDER_KEYS.push([node.getStart(sf), node.getEnd()]);
        push('REORDER_KEYS', node, `keys reordered: ${props.map((p) => p.name.getText(sf)).reverse().join(', ')}`, [{ start, end, text: reversed }]);
      }
    }
    // GUARD_FORM
    if (want('GUARD_FORM') && ts.isIfStatement(node) && !node.elseStatement && ts.isBlock(node.parent) && inScope(node) && !insideChosen('GUARD_FORM', node)) {
      const then = node.thenStatement;
      const exit = ts.isBlock(then) ? (then.statements.length === 1 ? then.statements[0] : null) : then;
      const statements = node.parent.statements;
      const at = statements.indexOf(node);
      if (exit && (ts.isReturnStatement(exit) || ts.isThrowStatement(exit)) && at < statements.length - 1 && hasFunctionAncestor(ts, node)) {
        const last = statements[statements.length - 1];
        const rest = text.slice(node.getEnd(), last.getEnd()).replace(/^\s*\n/, '');
        const replacement = `if (!(${node.expression.getText(sf)})) {\n${rest}\n} else {\n${exit.getText(sf)}\n}`;
        chosenSpans.GUARD_FORM.push([node.getStart(sf), last.getEnd()]);
        push('GUARD_FORM', node, `guard "if (${node.expression.getText(sf).slice(0, 40)}) ${ts.isReturnStatement(exit) ? 'return' : 'throw'}" rewritten as if/else`, [
          { start: node.getStart(sf), end: last.getEnd(), text: replacement },
        ]);
      }
    }
    // LOG_TEXT
    if (want('LOG_TEXT') && ts.isExpressionStatement(node) && inScope(node) && ts.isCallExpression(node.expression) && isArid(node.getText(sf))) {
      const arg = node.expression.arguments.find((a) => ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) || ts.isTemplateExpression(a));
      if (arg) push('LOG_TEXT', node, `log text changed: ${arg.getText(sf).slice(0, 50)}`, [{ start: arg.getEnd() - 1, end: arg.getEnd() - 1, text: ' [refactor]' }]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out.map((r, i) => ({ ...r, id: `R${i + 1}` }));
}

/** True when two edit lists touch overlapping spans. */
export function overlaps(a, b) {
  return a.some((x) => b.some((y) => x.start < y.end && y.start < x.end) || b.some((y) => x.start === y.start));
}
