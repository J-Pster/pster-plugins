import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import {
  buildLineStarts,
  computePlacement,
  detectLanguage,
  getLineText,
  offsetToLineCol,
  stripCommentText,
} from './lexers.mjs';

const require = createRequire(import.meta.url);

function tryRequireTs(candidatePath) {
  try {
    const mod = require(candidatePath);
    if (mod && typeof mod.createSourceFile === 'function' && mod.SyntaxKind) {
      return mod;
    }
  } catch {
    // Fall through
  }
  return null;
}

export function loadTypeScript(tsPathOrRoot) {
  if (!tsPathOrRoot) return null;
  const resolved = resolve(String(tsPathOrRoot));

  // Direct path (file or package directory)
  const direct = tryRequireTs(resolved);
  if (direct) return direct;

  // Walk upward from root looking for node_modules/typescript
  let dir = resolved;
  try {
    if (existsSync(dir) && statSync(dir).isFile()) {
      dir = dirname(dir);
    }
  } catch {
    return null;
  }

  for (let depth = 0; depth < 6; depth++) {
    const candidate = join(dir, 'node_modules', 'typescript');
    if (existsSync(candidate)) {
      const mod = tryRequireTs(candidate);
      if (mod) return mod;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return null;
}

export function getScriptKind(ts, lang) {
  switch (lang) {
    case 'ts':
      return ts.ScriptKind.TS;
    case 'tsx':
      return ts.ScriptKind.TSX;
    case 'js':
      return ts.ScriptKind.JS;
    case 'jsx':
      return ts.ScriptKind.JSX;
    default:
      return ts.ScriptKind.TSX;
  }
}

function getMeaningfulOwnerSet(ts) {
  return new Set([
    ts.SyntaxKind.FunctionDeclaration,
    ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.ArrowFunction,
    ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.MethodSignature,
    ts.SyntaxKind.Constructor,
    ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
    ts.SyntaxKind.ClassDeclaration,
    ts.SyntaxKind.ClassExpression,
    ts.SyntaxKind.InterfaceDeclaration,
    ts.SyntaxKind.TypeAliasDeclaration,
    ts.SyntaxKind.EnumDeclaration,
    ts.SyntaxKind.EnumMember,
    ts.SyntaxKind.ModuleDeclaration,
    ts.SyntaxKind.PropertyDeclaration,
    ts.SyntaxKind.PropertySignature,
    ts.SyntaxKind.PropertyAssignment,
    ts.SyntaxKind.ShorthandPropertyAssignment,
    ts.SyntaxKind.Parameter,
    ts.SyntaxKind.VariableStatement,
    ts.SyntaxKind.VariableDeclaration,
    ts.SyntaxKind.ImportDeclaration,
    ts.SyntaxKind.ExportDeclaration,
    ts.SyntaxKind.ExportAssignment,
    ts.SyntaxKind.ExpressionStatement,
    ts.SyntaxKind.ReturnStatement,
    ts.SyntaxKind.ThrowStatement,
    ts.SyntaxKind.IfStatement,
    ts.SyntaxKind.ForStatement,
    ts.SyntaxKind.ForInStatement,
    ts.SyntaxKind.ForOfStatement,
    ts.SyntaxKind.WhileStatement,
    ts.SyntaxKind.DoStatement,
    ts.SyntaxKind.SwitchStatement,
    ts.SyntaxKind.CaseClause,
    ts.SyntaxKind.DefaultClause,
    ts.SyntaxKind.TryStatement,
    ts.SyntaxKind.CatchClause,
    ts.SyntaxKind.Block,
    ts.SyntaxKind.CallExpression,
    ts.SyntaxKind.NewExpression,
    ts.SyntaxKind.BinaryExpression,
    ts.SyntaxKind.JsxElement,
    ts.SyntaxKind.JsxSelfClosingElement,
    ts.SyntaxKind.JsxFragment,
    ts.SyntaxKind.JsxExpression,
    ts.SyntaxKind.JsxAttribute,
  ]);
}

function getEnclosingNodeSet(ts) {
  return new Set([
    ts.SyntaxKind.FunctionDeclaration,
    ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.ArrowFunction,
    ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.Constructor,
    ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
    ts.SyntaxKind.ClassDeclaration,
    ts.SyntaxKind.ClassExpression,
    ts.SyntaxKind.InterfaceDeclaration,
    ts.SyntaxKind.ModuleDeclaration,
    ts.SyntaxKind.IfStatement,
    ts.SyntaxKind.ForStatement,
    ts.SyntaxKind.ForInStatement,
    ts.SyntaxKind.ForOfStatement,
    ts.SyntaxKind.WhileStatement,
    ts.SyntaxKind.DoStatement,
    ts.SyntaxKind.SwitchStatement,
    ts.SyntaxKind.TryStatement,
    ts.SyntaxKind.CatchClause,
  ]);
}

function getBitwiseOperatorKinds(ts) {
  return new Set([
    ts.SyntaxKind.AmpersandToken,
    ts.SyntaxKind.BarToken,
    ts.SyntaxKind.CaretToken,
    ts.SyntaxKind.TildeToken,
    ts.SyntaxKind.LessThanLessThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
    ts.SyntaxKind.AmpersandEqualsToken,
    ts.SyntaxKind.BarEqualsToken,
    ts.SyntaxKind.CaretEqualsToken,
    ts.SyntaxKind.LessThanLessThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanEqualsToken,
    ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  ]);
}

function getNodeNameText(ts, node, sourceFile) {
  if (!node) return null;
  if (node.name && typeof node.name.getText === 'function') {
    return node.name.getText(sourceFile);
  }
  if (node.kind === ts.SyntaxKind.VariableStatement) {
    const first = node.declarationList?.declarations?.[0];
    if (first?.name && typeof first.name.getText === 'function') {
      return first.name.getText(sourceFile);
    }
  }
  if (node.kind === ts.SyntaxKind.Constructor) return 'constructor';
  if (node.kind === ts.SyntaxKind.IfStatement) return 'if';
  if (node.kind === ts.SyntaxKind.ForStatement || node.kind === ts.SyntaxKind.ForInStatement || node.kind === ts.SyntaxKind.ForOfStatement) {
    return 'for';
  }
  if (node.kind === ts.SyntaxKind.WhileStatement || node.kind === ts.SyntaxKind.DoStatement) return 'while';
  if (node.kind === ts.SyntaxKind.SwitchStatement) return 'switch';
  if (node.kind === ts.SyntaxKind.TryStatement) return 'try';
  if (node.kind === ts.SyntaxKind.CatchClause) return 'catch';
  return null;
}

function extractFunctionMeta(ts, node, sourceFile) {
  let fn = null;
  if (
    node.kind === ts.SyntaxKind.FunctionDeclaration ||
    node.kind === ts.SyntaxKind.FunctionExpression ||
    node.kind === ts.SyntaxKind.ArrowFunction ||
    node.kind === ts.SyntaxKind.MethodDeclaration ||
    node.kind === ts.SyntaxKind.MethodSignature ||
    node.kind === ts.SyntaxKind.Constructor ||
    node.kind === ts.SyntaxKind.GetAccessor ||
    node.kind === ts.SyntaxKind.SetAccessor
  ) {
    fn = node;
  } else if (node.kind === ts.SyntaxKind.VariableStatement) {
    const first = node.declarationList?.declarations?.[0];
    if (
      first?.initializer &&
      (first.initializer.kind === ts.SyntaxKind.ArrowFunction ||
        first.initializer.kind === ts.SyntaxKind.FunctionExpression)
    ) {
      fn = first.initializer;
    }
  } else if (node.kind === ts.SyntaxKind.VariableDeclaration || node.kind === ts.SyntaxKind.PropertyDeclaration || node.kind === ts.SyntaxKind.PropertyAssignment) {
    if (
      node.initializer &&
      (node.initializer.kind === ts.SyntaxKind.ArrowFunction ||
        node.initializer.kind === ts.SyntaxKind.FunctionExpression)
    ) {
      fn = node.initializer;
    }
  }

  if (!fn) return { paramNames: [], returnTypeText: null };

  const paramNames = [];
  if (Array.isArray(fn.parameters)) {
    for (const p of fn.parameters) {
      if (p.name && typeof p.name.getText === 'function') {
        paramNames.push(p.name.getText(sourceFile));
      }
    }
  }
  const returnTypeText = fn.type && typeof fn.type.getText === 'function' ? fn.type.getText(sourceFile) : null;
  return { paramNames, returnTypeText };
}

function nodeHasRegexOrBitwise(ts, node, sourceFile, bitwiseKinds) {
  if (!node) return false;
  let found = false;
  const maxDepth = 6;
  function scan(n, depth) {
    if (found || !n || depth > maxDepth) return;
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      found = true;
      return;
    }
    if (n.kind === ts.SyntaxKind.NewExpression && n.expression?.getText?.(sourceFile) === 'RegExp') {
      found = true;
      return;
    }
    if (n.kind === ts.SyntaxKind.BinaryExpression && bitwiseKinds.has(n.operatorToken?.kind)) {
      found = true;
      return;
    }
    if (n.kind === ts.SyntaxKind.PrefixUnaryExpression && n.operator === ts.SyntaxKind.TildeToken) {
      found = true;
      return;
    }
    if (n.kind === ts.SyntaxKind.NumericLiteral) {
      const raw = n.getText(sourceFile);
      if (/^0[xXbB]/.test(raw)) {
        found = true;
        return;
      }
    }
    // Don't descend into nested function bodies when checking a function's header/statement
    if (
      depth > 0 &&
      (n.kind === ts.SyntaxKind.Block ||
        n.kind === ts.SyntaxKind.FunctionDeclaration ||
        n.kind === ts.SyntaxKind.FunctionExpression ||
        n.kind === ts.SyntaxKind.ArrowFunction ||
        n.kind === ts.SyntaxKind.MethodDeclaration)
    ) {
      return;
    }
    ts.forEachChild(n, (child) => scan(child, depth + 1));
  }
  scan(node, 0);
  return found;
}

function getAttachedCodeText(ts, node, sourceFile, source, lineStarts, commentLine, commentEndLine, isTrailing, commentPos) {
  if (isTrailing) {
    const startOfLine = lineStarts[commentLine - 1];
    return source.slice(startOfLine, commentPos).trim().slice(0, 400);
  }
  if (node && node.kind !== ts.SyntaxKind.SourceFile && node.kind !== ts.SyntaxKind.EndOfFileToken) {
    const start = node.getStart(sourceFile, false);
    const end = Math.min(node.getEnd(), start + 400);
    let snippet = source.slice(start, end);
    // For functions/classes, keep signature + first line of body so narration comparison focuses on declaration
    const firstNewline = snippet.indexOf('\n');
    if (
      firstNewline !== -1 &&
      (node.kind === ts.SyntaxKind.ClassDeclaration ||
        node.kind === ts.SyntaxKind.InterfaceDeclaration ||
        node.kind === ts.SyntaxKind.FunctionDeclaration ||
        node.kind === ts.SyntaxKind.MethodDeclaration)
    ) {
      const secondNewline = snippet.indexOf('\n', firstNewline + 1);
      snippet = snippet.slice(0, secondNewline !== -1 ? secondNewline : snippet.length);
    }
    return snippet.trim();
  }
  const nextLine = commentEndLine < lineStarts.length ? getLineText(source, lineStarts, commentEndLine + 1).trim() : '';
  return nextLine.slice(0, 400);
}

export function extractCommentsWithTs(ts, filePath, source, lang = detectLanguage(filePath)) {
  const scriptKind = getScriptKind(ts, lang);
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind);
  const lineStarts = buildLineStarts(source);
  const meaningfulOwners = getMeaningfulOwnerSet(ts);
  const enclosingSet = getEnclosingNodeSet(ts);
  const bitwiseKinds = getBitwiseOperatorKinds(ts);

  // Map `${pos}:${end}` -> { range, ownerNode, depth, isTrailingHint, enclosingNode }
  const seen = new Map();
  // Empty JSX expressions `{/* ... */}`: array of { pos, end }
  const emptyJsxWrappers = [];

  function recordRange(range, node, depth, isTrailingHint, enclosingNode) {
    const key = `${range.pos}:${range.end}`;
    const existing = seen.get(key);
    const isMeaningful = meaningfulOwners.has(node.kind);

    if (!existing) {
      seen.set(key, {
        range,
        ownerNode: node,
        depth,
        isMeaningful,
        isTrailingHint,
        enclosingNode,
      });
      return;
    }

    // Prefer deeper meaningful owner over shallow parent (e.g., FunctionDeclaration over SourceFile)
    // but do NOT downgrade from a meaningful declaration to a bare leaf token/modifier.
    if (isMeaningful && (!existing.isMeaningful || depth >= existing.depth)) {
      seen.set(key, {
        range,
        ownerNode: node,
        depth,
        isMeaningful,
        isTrailingHint,
        enclosingNode,
      });
    } else if (!existing.isMeaningful && depth > existing.depth) {
      seen.set(key, {
        range,
        ownerNode: node,
        depth,
        isMeaningful,
        isTrailingHint,
        enclosingNode,
      });
    }
  }

  function scanNodeTrivia(node, ownerNode, depth, enclosingNode) {
    const leading = ts.getLeadingCommentRanges(source, node.pos);
    if (leading) {
      for (const r of leading) {
        recordRange(r, ownerNode, depth, false, enclosingNode);
      }
    }
    const trailing = ts.getTrailingCommentRanges(source, node.end);
    if (trailing) {
      for (const r of trailing) {
        recordRange(r, ownerNode, depth, true, enclosingSet.has(ownerNode.kind) ? ownerNode : enclosingNode);
      }
    }
  }

  function walk(node, depth, currentEnclosing, currentOwner, inJsxChildren = false) {
    if (!node) return;

    // Never scan raw JSX text as JavaScript comments
    if (node.kind === ts.SyntaxKind.JsxText) {
      return;
    }

    const isMeaningful = meaningfulOwners.has(node.kind);
    const nextOwner = isMeaningful ? node : currentOwner || node;

    if (node.kind === ts.SyntaxKind.JsxExpression && node.expression === undefined) {
      const wPos = node.getStart(sourceFile, false);
      const wEnd = node.getEnd();
      emptyJsxWrappers.push({ pos: wPos, end: wEnd });
    }

    // Only scan JS comment trivia when NOT directly in raw JSX children text context
    if (!inJsxChildren && node.kind !== ts.SyntaxKind.JsxClosingElement && node.kind !== ts.SyntaxKind.JsxClosingFragment) {
      scanNodeTrivia(node, nextOwner, depth, currentEnclosing);
    }

    let nextEnclosing = currentEnclosing;
    if (enclosingSet.has(node.kind)) {
      nextEnclosing = node;
    } else if (
      node.kind === ts.SyntaxKind.VariableDeclaration &&
      node.initializer &&
      (node.initializer.kind === ts.SyntaxKind.ArrowFunction || node.initializer.kind === ts.SyntaxKind.FunctionExpression)
    ) {
      nextEnclosing = node;
    }

    // Handle JsxElement / JsxFragment explicitly so their `.children` are visited with inJsxChildren = true
    if (node.kind === ts.SyntaxKind.JsxElement) {
      walk(node.openingElement, depth + 1, nextEnclosing, node.openingElement, false);
      for (const child of node.children) {
        walk(child, depth + 1, nextEnclosing, nextOwner, true);
      }
      walk(node.closingElement, depth + 1, nextEnclosing, node.closingElement, true);
      return;
    }
    if (node.kind === ts.SyntaxKind.JsxFragment) {
      for (const child of node.children) {
        walk(child, depth + 1, nextEnclosing, nextOwner, true);
      }
      return;
    }

    // Inside JsxExpression (`{ ... }`), normal JS lexing resumes for its tokens & expression
    const childInJsxChildren = node.kind === ts.SyntaxKind.JsxExpression ? false : inJsxChildren;

    // Use getChildren(sourceFile) so keyword/operator/brace token boundaries (like `return/*c*/foo`,
    // `const x = /*#__PURE__*/ fn()`, `{/* jsx */}`) are visited!
    const children = typeof node.getChildren === 'function' ? node.getChildren(sourceFile) : [];
    for (const child of children) {
      // Skip JSDoc child nodes (already covered as block comments on the declaration)
      if (
        ts.SyntaxKind.FirstJSDocNode !== undefined &&
        ts.SyntaxKind.LastJSDocNode !== undefined &&
        child.kind >= ts.SyntaxKind.FirstJSDocNode &&
        child.kind <= ts.SyntaxKind.LastJSDocNode
      ) {
        continue;
      }
      walk(child, depth + 1, nextEnclosing, nextOwner, childInJsxChildren);
    }
  }

  walk(sourceFile, 0, null, sourceFile, false);

  // Explicitly inspect endOfFileToken for trailing/EOF comments
  if (sourceFile.endOfFileToken) {
    const eof = sourceFile.endOfFileToken;
    const leading = ts.getLeadingCommentRanges(source, eof.pos);
    if (leading) {
      for (const r of leading) {
        recordRange(r, eof, 1, false, null);
      }
    }
    const trailing = ts.getTrailingCommentRanges(source, eof.end);
    if (trailing) {
      for (const r of trailing) {
        recordRange(r, eof, 1, true, null);
      }
    }
  }

  // Ensure byte-0 shebang is captured even if TS stripped it as trivia
  if (source.startsWith('#!')) {
    let end = 2;
    while (end < source.length && source[end] !== '\n' && source[end] !== '\r') end++;
    const key = `0:${end}`;
    if (!seen.has(key)) {
      seen.set(key, {
        range: { pos: 0, end, kind: ts.SyntaxKind.SingleLineCommentTrivia },
        ownerNode: sourceFile,
        depth: 0,
        isMeaningful: false,
        isTrailingHint: false,
        enclosingNode: null,
      });
    }
  }

  // Associate empty JSX expression wrapper spans only when exactly 1 comment lies inside that span
  const wrapperToComments = new Map();
  for (const w of emptyJsxWrappers) {
    wrapperToComments.set(`${w.pos}:${w.end}`, { span: w, keys: [] });
  }
  for (const [key, entry] of seen.entries()) {
    for (const w of wrapperToComments.values()) {
      if (entry.range.pos >= w.span.pos && entry.range.end <= w.span.end) {
        w.keys.push(key);
      }
    }
  }
  const commentKeyToWrapper = new Map();
  for (const w of wrapperToComments.values()) {
    if (w.keys.length === 1) {
      commentKeyToWrapper.set(w.keys[0], w.span);
    }
  }

  const records = [];
  for (const [key, entry] of seen.entries()) {
    const { range, ownerNode, enclosingNode } = entry;
    const raw = source.slice(range.pos, range.end);
    const isShebang = range.pos === 0 && raw.startsWith('#!');
    let kind;
    if (isShebang || range.kind === ts.SyntaxKind.SingleLineCommentTrivia) {
      kind = 'line';
    } else if (raw.startsWith('/**') && !raw.startsWith('/***') && raw.length >= 5) {
      kind = 'jsdoc';
    } else {
      kind = 'block';
    }

    const jsxWrapperSpan = commentKeyToWrapper.get(key) ?? null;
    const startLC = offsetToLineCol(lineStarts, range.pos);
    const endLC = offsetToLineCol(lineStarts, range.end);
    const placement = computePlacement(source, range.pos, range.end, jsxWrapperSpan);
    const hasLineTerminator = /\r|\n|\u2028|\u2029/.test(raw);
    const text = stripCommentText(raw, kind);

    const { paramNames, returnTypeText } = extractFunctionMeta(ts, ownerNode, sourceFile);
    const identifier = getNodeNameText(ts, ownerNode, sourceFile);
    const enclosingName = getNodeNameText(ts, enclosingNode, sourceFile);
    const enclosingKind = enclosingNode ? ts.SyntaxKind[enclosingNode.kind] : null;
    const prevLineText = startLC.line > 1 ? getLineText(source, lineStarts, startLC.line - 1) : '';
    const nextLineText = endLC.line < lineStarts.length ? getLineText(source, lineStarts, endLC.line + 1) : '';
    const attachedCodeText = getAttachedCodeText(
      ts,
      ownerNode,
      sourceFile,
      source,
      lineStarts,
      startLC.line,
      endLC.line,
      placement.isTrailing,
      range.pos
    );

    // Check regex/bitwise in AST owner AND on the immediate line for trailing comments
    let nearRegexOrBitwise = nodeHasRegexOrBitwise(ts, ownerNode, sourceFile, bitwiseKinds);
    if (!nearRegexOrBitwise && placement.isTrailing) {
      nearRegexOrBitwise =
        /\/[^/\s*][^/\n]*\/[gimsuy]*/.test(attachedCodeText) ||
        /\bnew\s+RegExp\s*\(/.test(attachedCodeText) ||
        /(?:^|[^&])&(?:[^&=]|$)|(?:^|[^|])\|(?:[^|=]|$)|<<|>>>?|\^|~|\b0x[0-9a-fA-F]+\b/.test(attachedCodeText);
    }

    records.push({
      pos: range.pos,
      end: range.end,
      line: startLC.line,
      col: startLC.col,
      endLine: endLC.line,
      endCol: endLC.col,
      kind,
      raw,
      text,
      hasLineTerminator,
      isStandaloneLine: placement.isStandaloneLine,
      isTrailing: placement.isTrailing,
      isMidLine: placement.isMidLine,
      isShebang,
      jsxWrapperSpan,
      attached: {
        astKind: ownerNode ? ts.SyntaxKind[ownerNode.kind] : null,
        identifier,
        paramNames,
        returnTypeText,
        enclosingKind,
        enclosingName,
        nearRegexOrBitwise,
        nextLineText,
        prevLineText,
        attachedCodeText,
      },
    });
  }

  records.sort((a, b) => a.pos - b.pos || a.end - b.end);
  return records;
}

export function computeTsAstHash(ts, filePath, source, lang = detectLanguage(filePath)) {
  const scriptKind = getScriptKind(ts, lang);
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, scriptKind);
  const parseDiagnosticsCount = Array.isArray(sourceFile.parseDiagnostics)
    ? sourceFile.parseDiagnostics.length
    : 0;

  const hash = createHash('sha256');
  hash.update(`ts-ast:${lang}\0`);

  const semanticFlagsMask =
    (ts.NodeFlags.Let ?? 0) |
    (ts.NodeFlags.Const ?? 0) |
    (ts.NodeFlags.NestedNamespace ?? 0) |
    (ts.NodeFlags.ExportContext ?? 0) |
    (ts.NodeFlags.AwaitContext ?? 0) |
    (ts.NodeFlags.YieldContext ?? 0) |
    (ts.NodeFlags.Using ?? 0) |
    (ts.NodeFlags.AwaitUsing ?? 0);

  function visit(node) {
    if (!node) return;

    // Skip JSDoc trivia nodes
    if (
      ts.SyntaxKind.FirstJSDocNode !== undefined &&
      ts.SyntaxKind.LastJSDocNode !== undefined &&
      node.kind >= ts.SyntaxKind.FirstJSDocNode &&
      node.kind <= ts.SyntaxKind.LastJSDocNode
    ) {
      return;
    }

    // Skip whitespace-only JsxText trivia nodes (removing `{/* c */}` merges adjacent whitespace JsxText)
    if (node.kind === ts.SyntaxKind.JsxText && node.containsOnlyTriviaWhiteSpaces) {
      return;
    }

    // Skip comment-only empty JsxExpression `{/* ... */}` so removing it matches `{/* ... */}` -> ``,
    // while keeping non-comment empty `{}` so a broken remover that leaves `{}` FAILS equivalence!
    if (node.kind === ts.SyntaxKind.JsxExpression && node.expression === undefined) {
      const rawSlice = source.slice(node.getStart(sourceFile, false), node.getEnd());
      if (rawSlice.includes('/*') || rawSlice.includes('//')) {
        return;
      }
    }

    const semFlags = (node.flags ?? 0) & semanticFlagsMask;
    hash.update(`(${node.kind}:${semFlags}`);

    if (
      node.kind === ts.SyntaxKind.Identifier ||
      node.kind === ts.SyntaxKind.PrivateIdentifier ||
      node.kind === ts.SyntaxKind.StringLiteral ||
      node.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral ||
      node.kind === ts.SyntaxKind.TemplateHead ||
      node.kind === ts.SyntaxKind.TemplateMiddle ||
      node.kind === ts.SyntaxKind.TemplateTail
    ) {
      hash.update(`:${node.text}`);
    } else if (
      node.kind === ts.SyntaxKind.NumericLiteral ||
      node.kind === ts.SyntaxKind.BigIntLiteral ||
      node.kind === ts.SyntaxKind.RegularExpressionLiteral
    ) {
      hash.update(`:${node.getText(sourceFile)}`);
    } else if (node.kind === ts.SyntaxKind.JsxText) {
      hash.update(`:${String(node.text ?? '').replace(/\s+/g, ' ').trim()}`);
    }

    ts.forEachChild(node, visit);
    hash.update(')');
  }

  visit(sourceFile);
  return {
    hash: hash.digest('hex'),
    parseDiagnosticsCount,
  };
}
