import { createHash } from 'node:crypto';
import { extname } from 'node:path';

export const EXTENSION_TO_LANG = Object.freeze({
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'tsx',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.jsx': 'jsx',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'html',
  '.htm': 'html',
  '.py': 'py',
  '.sh': 'sh',
  '.bash': 'sh',
  '.zsh': 'sh',
  '.tf': 'hcl',
  '.tfvars': 'hcl',
  '.hcl': 'hcl',
  '.sql': 'sql',
});

export const SUPPORTED_EXTENSIONS = Object.freeze(Object.keys(EXTENSION_TO_LANG));

export function detectLanguage(filePath) {
  if (!filePath) return null;
  const ext = extname(String(filePath)).toLowerCase();
  return EXTENSION_TO_LANG[ext] ?? null;
}

export function isJsTsLang(lang) {
  return lang === 'ts' || lang === 'tsx' || lang === 'js' || lang === 'jsx';
}

export function buildLineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    if (ch === 13) { // \r
      if (source.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    } else if (ch === 10 || ch === 0x2028 || ch === 0x2029) {
      starts.push(i + 1);
    }
  }
  return starts;
}

export function offsetToLineCol(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIdx = Math.max(0, lo - 1);
  return {
    line: lineIdx + 1,
    col: offset - lineStarts[lineIdx] + 1,
  };
}

export function getLineText(source, lineStarts, line1Based) {
  const idx = line1Based - 1;
  if (idx < 0 || idx >= lineStarts.length) return '';
  const start = lineStarts[idx];
  const rawEnd = idx + 1 < lineStarts.length ? lineStarts[idx + 1] : source.length;
  let end = rawEnd;
  while (end > start) {
    const c = source.charCodeAt(end - 1);
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
      end--;
    } else {
      break;
    }
  }
  return source.slice(start, end);
}

export function stripCommentText(raw, kind) {
  if (kind === 'line') {
    if (raw.startsWith('#!')) return raw.slice(2).trim();
    return raw.startsWith('//') ? raw.slice(2).trim() : raw.trim();
  }
  if (kind === 'hash') {
    if (raw.startsWith('#!')) return raw.slice(2).trim();
    return raw.startsWith('#') ? raw.slice(1).trim() : raw.trim();
  }
  if (kind === 'sql_line') {
    return raw.startsWith('--') ? raw.slice(2).trim() : raw.trim();
  }
  if (kind === 'html') {
    let body = raw;
    if (body.startsWith('<!--')) body = body.slice(4);
    if (body.endsWith('-->')) body = body.slice(0, -3);
    return body.trim();
  }
  if (kind === 'block' || kind === 'jsdoc' || kind === 'sql_block') {
    let body = raw;
    if (body.startsWith('/**') && kind === 'jsdoc') {
      body = body.slice(3);
    } else if (body.startsWith('/*')) {
      body = body.slice(2);
    }
    if (body.endsWith('*/')) {
      body = body.slice(0, -2);
    }
    const lines = body.split(/\r\n|\n|\r|\u2028|\u2029/).map((line) =>
      line.replace(/^\s*\*(?!\/)\s?/, '').trimEnd()
    );
    while (lines.length > 0 && lines[0].trim() === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    return lines.join('\n').trim();
  }
  return raw.trim();
}

export function computePlacement(source, pos, end, jsxWrapperSpan = null) {
  const effPos = jsxWrapperSpan ? jsxWrapperSpan.pos : pos;
  const effEnd = jsxWrapperSpan ? jsxWrapperSpan.end : end;

  let onlyWsBefore = true;
  for (let i = effPos - 1; i >= 0; i--) {
    const c = source.charCodeAt(i);
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) break;
    if (c !== 32 && c !== 9) {
      onlyWsBefore = false;
      break;
    }
  }

  let onlyWsAfter = true;
  for (let i = effEnd; i < source.length; i++) {
    const c = source.charCodeAt(i);
    if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) break;
    if (c !== 32 && c !== 9) {
      onlyWsAfter = false;
      break;
    }
  }

  const isStandaloneLine = onlyWsBefore && onlyWsAfter;
  const isTrailing = !onlyWsBefore && onlyWsAfter;
  const isMidLine = !isStandaloneLine && !isTrailing;
  return { isStandaloneLine, isTrailing, isMidLine };
}

function isIdentStart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}

function isIdentPart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 36 ||
    c > 127
  );
}

function isDigit(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isLineBreakCode(code) {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
}

function isHorizWs(ch) {
  return ch === ' ' || ch === '\t' || ch === '\v' || ch === '\f';
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'yield', 'await',
  'in', 'instanceof', 'of', 'new', 'else', 'do', 'export', 'default', 'extends',
]);

const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const REGEX_PRECEDING_PUNCTS = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=>', '!', '~',
  '=', '+=', '-=', '*=', '/=', '%=', '**=', '&=', '|=', '^=',
  '<<=', '>>=', '>>>=', '&&=', '||=', '??=',
  '+', '-', '*', '/', '%', '**', '&', '|', '^', '&&', '||', '??',
  '<', '<=', '>', '>=', '==', '!=', '===', '!==', '<<', '>>', '>>>',
  '...', '@',
]);

function canStartRegex(prevKind, prevVal) {
  if (prevKind === 'start' || prevKind === 'control_rparen' || prevKind === 'stmt_rbrace') {
    return true;
  }
  if (prevKind === 'id' && REGEX_PRECEDING_KEYWORDS.has(prevVal)) {
    return true;
  }
  if (prevKind === 'punct' && REGEX_PRECEDING_PUNCTS.has(prevVal)) {
    return true;
  }
  return false;
}

function canStartJsx(prevKind, prevVal) {
  if (prevKind === 'start' || prevKind === 'control_rparen' || prevKind === 'stmt_rbrace') {
    return true;
  }
  if (prevKind === 'id' && REGEX_PRECEDING_KEYWORDS.has(prevVal)) {
    return true;
  }
  if (prevKind === 'punct' && REGEX_PRECEDING_PUNCTS.has(prevVal)) {
    return true;
  }
  return false;
}

function lookaheadIsJsxTag(source, startPos, lang) {
  const len = source.length;
  if (source[startPos] !== '<') return false;
  const next = source[startPos + 1];
  if (next === '>') return true; // Fragment <>
  if (!isIdentStart(next)) return false;

  let i = startPos + 1;
  while (i < len && (isIdentPart(source[i]) || source[i] === '-' || source[i] === '.' || source[i] === ':')) {
    i++;
  }
  const tagName = source.slice(startPos + 1, i);
  let j = i;
  while (j < len && (source[j] === ' ' || source[j] === '\t' || source[j] === '\n' || source[j] === '\r')) {
    j++;
  }
  const after = source[j];
  if (after === '/') {
    return source[j + 1] === '>';
  }
  if (after === '>') {
    // Disambiguate TSX generic arrow `<T>(x) =>` vs JSX `<div>`
    if (lang === 'tsx') {
      let k = j + 1;
      while (k < len && (source[k] === ' ' || source[k] === '\t')) k++;
      if (source[k] === '(' && /^[A-Z]/.test(tagName) && tagName.length <= 3) {
        return false;
      }
    }
    return true;
  }
  if (lang === 'tsx') {
    // `<T extends U>` or `<T, U>` is TS generic, not JSX
    if (after === ',') return false;
    if (source.startsWith('extends', j) && !isIdentPart(source[j + 7])) return false;
    if (after === '=' && source[j + 1] !== '>') return false;
  }
  if (isIdentStart(after) || after === '{') {
    return true;
  }
  return false;
}

function tryReadJsxCommentOnlyExpr(source, openBracePos) {
  const len = source.length;
  let i = openBracePos + 1;
  const comments = [];

  while (i < len) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029') {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i >= len) return null;
      i += 2;
      const raw = source.slice(start, i);
      const isJsdoc = raw.startsWith('/**') && !raw.startsWith('/***') && raw.length >= 5;
      comments.push({ pos: start, end: i, kind: isJsdoc ? 'jsdoc' : 'block' });
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'line' });
      continue;
    }
    if (ch === '}') {
      if (comments.length === 1) {
        return {
          comment: comments[0],
          wrapperEnd: i + 1,
        };
      }
      return null;
    }
    return null;
  }
  return null;
}

function lexJsTs(source, lang) {
  const isJsx = lang === 'jsx' || lang === 'tsx';
  const len = source.length;
  const comments = [];
  const tokens = [];

  let i = 0;
  let prevKind = 'start';
  let prevVal = '';
  let prevWasDot = false;
  let pendingNewline = false;
  const stack = []; // { type: 'paren'|'brace'|'bracket'|'tpl'|'jsx_expr'|'jsx_attr_expr', isControl?, isExprBrace? }
  const jsxStack = []; // tag names ('' for fragment)
  let mode = 'code'; // 'code' | 'tpl' | 'jsx_tag' | 'jsx_text'

  function emitToken(tok, kind, val) {
    if (pendingNewline && tokens.length > 0) {
      tokens.push('NL');
    }
    pendingNewline = false;
    tokens.push(tok);
    prevWasDot = kind === 'punct' && val === '.';
    prevKind = kind;
    prevVal = val;
  }

  // Shebang at byte 0
  if (source.startsWith('#!')) {
    let end = 2;
    while (end < len && !isLineBreakCode(source.charCodeAt(end))) end++;
    comments.push({ pos: 0, end, kind: 'line', isShebang: true, jsxWrapperSpan: null });
    i = end;
  }

  while (i < len) {
    if (mode === 'tpl') {
      const start = i;
      while (i < len) {
        const ch = source[i];
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '`') {
          const chunk = source.slice(start, i);
          i++;
          emitToken(`tpl_end:${chunk}`, 'lit', '`');
          mode = 'code';
          break;
        }
        if (ch === '$' && source[i + 1] === '{') {
          const chunk = source.slice(start, i);
          i += 2;
          emitToken(`tpl_mid:${chunk}`, 'punct', '${');
          stack.push({ type: 'tpl' });
          mode = 'code';
          prevKind = 'punct';
          prevVal = '{';
          break;
        }
        i++;
      }
      continue;
    }

    if (mode === 'jsx_tag') {
      const ch = source[i];
      if (ch === ' ' || ch === '\t' || isLineBreakCode(ch.charCodeAt(0))) {
        i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '>') {
        i += 2;
        emitToken('jsx_self_close:/>', 'jsx_close', '/>');
        jsxStack.pop();
        mode = jsxStack.length > 0 ? 'jsx_text' : 'code';
        continue;
      }
      if (ch === '>') {
        i++;
        emitToken('jsx_tag_end:>', 'jsx_tag_end', '>');
        mode = 'jsx_text';
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        const start = i++;
        while (i < len && source[i] !== quote) {
          i++;
        }
        if (i < len) i++;
        emitToken(`jsx_str:${source.slice(start, i)}`, 'lit', quote);
        continue;
      }
      if (ch === '{') {
        i++;
        emitToken('punct:{', 'punct', '{');
        stack.push({ type: 'jsx_attr_expr' });
        mode = 'code';
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        const start = i;
        i += 2;
        while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
        comments.push({ pos: start, end: i, kind: 'line', isShebang: false, jsxWrapperSpan: null });
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        const start = i;
        i += 2;
        while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
        if (i < len) i += 2;
        const raw = source.slice(start, i);
        const isJsdoc = raw.startsWith('/**') && !raw.startsWith('/***') && raw.length >= 5;
        comments.push({ pos: start, end: i, kind: isJsdoc ? 'jsdoc' : 'block', isShebang: false, jsxWrapperSpan: null });
        continue;
      }
      if (isIdentStart(ch)) {
        const start = i++;
        while (i < len && (isIdentPart(source[i]) || source[i] === '-' || source[i] === ':')) i++;
        emitToken(`jsx_attr:${source.slice(start, i)}`, 'id', source.slice(start, i));
        continue;
      }
      emitToken(`jsx_punct:${ch}`, 'punct', ch);
      i++;
      continue;
    }

    if (mode === 'jsx_text') {
      const ch = source[i];
      if (ch === '{') {
        const commentOnly = tryReadJsxCommentOnlyExpr(source, i);
        if (commentOnly) {
          const { comment, wrapperEnd } = commentOnly;
          comments.push({
            pos: comment.pos,
            end: comment.end,
            kind: comment.kind,
            isShebang: false,
            jsxWrapperSpan: { pos: i, end: wrapperEnd },
          });
          i = wrapperEnd;
          continue;
        }
        i++;
        emitToken('jsx_expr_open:{', 'punct', '{');
        stack.push({ type: 'jsx_expr' });
        mode = 'code';
        continue;
      }
      if (ch === '<') {
        if (source[i + 1] === '/') {
          // Closing JSX tag
          const start = i;
          i += 2;
          while (i < len && source[i] !== '>') i++;
          if (i < len) i++;
          emitToken(`jsx_close:${source.slice(start, i).replace(/\s+/g, '')}`, 'jsx_close', '</>');
          jsxStack.pop();
          mode = jsxStack.length > 0 ? 'jsx_text' : 'code';
          continue;
        }
        if (source[i + 1] === '>') {
          i += 2;
          jsxStack.push('');
          emitToken('jsx_frag_open:<>', 'jsx_tag_end', '>');
          mode = 'jsx_text';
          continue;
        }
        if (isIdentStart(source[i + 1])) {
          const start = i;
          i++;
          while (i < len && (isIdentPart(source[i]) || source[i] === '-' || source[i] === '.' || source[i] === ':')) {
            i++;
          }
          const tag = source.slice(start + 1, i);
          jsxStack.push(tag);
          emitToken(`jsx_open:<${tag}`, 'id', tag);
          mode = 'jsx_tag';
          continue;
        }
      }
      // Consume JSX text up to next `{` or `<`
      const start = i;
      while (i < len && source[i] !== '{' && source[i] !== '<') {
        i++;
      }
      const text = source.slice(start, i);
      const trimmed = text.replace(/\s+/g, ' ').trim();
      if (trimmed.length > 0) {
        emitToken(`jsx_text:${trimmed}`, 'lit', 'jsx_text');
      }
      continue;
    }

    // Normal JS/TS code mode
    const ch = source[i];
    const code = ch.charCodeAt(0);

    if (isLineBreakCode(code)) {
      if (code === 13 && source.charCodeAt(i + 1) === 10) i++;
      i++;
      pendingNewline = true;
      continue;
    }
    if (isHorizWs(ch)) {
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'line', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Block / JSDoc comment
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      let hasNl = false;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (isLineBreakCode(source.charCodeAt(i))) hasNl = true;
        i++;
      }
      if (i < len) i += 2;
      const raw = source.slice(start, i);
      const isJsdoc = raw.startsWith('/**') && !raw.startsWith('/***') && raw.length >= 5;
      comments.push({ pos: start, end: i, kind: isJsdoc ? 'jsdoc' : 'block', isShebang: false, jsxWrapperSpan: null });
      if (hasNl) pendingNewline = true;
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/' && canStartRegex(prevKind, prevVal)) {
      const start = i++;
      let inClass = false;
      let closed = false;
      while (i < len) {
        const c = source[i];
        if (isLineBreakCode(c.charCodeAt(0))) break;
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') {
          inClass = true;
          i++;
          continue;
        }
        if (c === ']' && inClass) {
          inClass = false;
          i++;
          continue;
        }
        if (c === '/' && !inClass) {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (closed) {
        while (i < len && /[a-zA-Z]/.test(source[i])) i++;
        emitToken(`re:${source.slice(start, i)}`, 'lit', 'regex');
        continue;
      }
      // Fallback: treat `/` as division operator if regex did not close on same line
      i = start + 1;
      emitToken('punct:/', 'punct', '/');
      continue;
    }

    // JSX tag start in code mode
    if (isJsx && ch === '<' && canStartJsx(prevKind, prevVal) && lookaheadIsJsxTag(source, i, lang)) {
      if (source[i + 1] === '>') {
        i += 2;
        jsxStack.push('');
        emitToken('jsx_frag_open:<>', 'jsx_tag_end', '>');
        mode = 'jsx_text';
        continue;
      }
      const start = i++;
      while (i < len && (isIdentPart(source[i]) || source[i] === '-' || source[i] === '.' || source[i] === ':')) {
        i++;
      }
      const tag = source.slice(start + 1, i);
      jsxStack.push(tag);
      emitToken(`jsx_open:<${tag}`, 'id', tag);
      mode = 'jsx_tag';
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i++;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        if (isLineBreakCode(c.charCodeAt(0))) break;
        i++;
      }
      emitToken(`str:${source.slice(start, i)}`, 'lit', quote);
      continue;
    }

    // Template literal
    if (ch === '`') {
      i++;
      mode = 'tpl';
      continue;
    }

    // Numbers
    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
      const start = i;
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X' || source[i + 1] === 'b' || source[i + 1] === 'B' || source[i + 1] === 'o' || source[i + 1] === 'O')) {
        i += 2;
        while (i < len && /[0-9a-fA-F_]/.test(source[i])) i++;
      } else {
        while (i < len && /[0-9_]/.test(source[i])) i++;
        if (source[i] === '.' && source[i + 1] !== '.') {
          i++;
          while (i < len && /[0-9_]/.test(source[i])) i++;
        }
        if ((source[i] === 'e' || source[i] === 'E')) {
          let k = i + 1;
          if (source[k] === '+' || source[k] === '-') k++;
          if (isDigit(source[k])) {
            i = k;
            while (i < len && /[0-9_]/.test(source[i])) i++;
          }
        }
      }
      if (source[i] === 'n') i++;
      emitToken(`num:${source.slice(start, i)}`, 'lit', 'num');
      continue;
    }

    // Identifiers & keywords
    if (isIdentStart(ch) || (ch === '#' && isIdentStart(source[i + 1]))) {
      const start = i++;
      while (i < len && isIdentPart(source[i])) i++;
      const word = source.slice(start, i);
      emitToken(`id:${word}`, 'id', word);
      continue;
    }

    // Delimiters with stack tracking
    if (ch === '(') {
      const isControl = !prevWasDot && prevKind === 'id' && CONTROL_PAREN_KEYWORDS.has(prevVal);
      stack.push({ type: 'paren', isControl });
      i++;
      emitToken('punct:(', 'punct', '(');
      continue;
    }
    if (ch === ')') {
      const top = stack.length > 0 && stack[stack.length - 1].type === 'paren' ? stack.pop() : null;
      i++;
      emitToken('punct:)', top && top.isControl ? 'control_rparen' : 'rparen', ')');
      continue;
    }
    if (ch === '{') {
      const isExprBrace = prevKind === 'punct' && (
        prevVal === '=' || prevVal === '(' || prevVal === '[' || prevVal === ',' ||
        prevVal === ':' || prevVal === '?' || prevVal === '=>' || prevVal === 'return'
      );
      stack.push({ type: 'brace', isExprBrace });
      i++;
      emitToken('punct:{', 'punct', '{');
      continue;
    }
    if (ch === '}') {
      const top = stack.length > 0 ? stack[stack.length - 1] : null;
      if (top && top.type === 'tpl') {
        stack.pop();
        i++;
        emitToken('tpl_expr_close:}', 'punct', '}');
        mode = 'tpl';
        continue;
      }
      if (top && top.type === 'jsx_attr_expr') {
        stack.pop();
        i++;
        emitToken('punct:}', 'punct', '}');
        mode = 'jsx_tag';
        continue;
      }
      if (top && top.type === 'jsx_expr') {
        stack.pop();
        i++;
        emitToken('jsx_expr_close:}', 'punct', '}');
        mode = 'jsx_text';
        continue;
      }
      const popped = top && top.type === 'brace' ? stack.pop() : null;
      i++;
      emitToken('punct:}', popped && popped.isExprBrace ? 'expr_rbrace' : 'stmt_rbrace', '}');
      continue;
    }
    if (ch === '[') {
      stack.push({ type: 'bracket' });
      i++;
      emitToken('punct:[', 'punct', '[');
      continue;
    }
    if (ch === ']') {
      if (stack.length > 0 && stack[stack.length - 1].type === 'bracket') stack.pop();
      i++;
      emitToken('punct:]', 'rbracket', ']');
      continue;
    }

    // Multi-char operators
    const four = source.slice(i, i + 4);
    if (four === '>>>=') {
      i += 4;
      emitToken(`punct:${four}`, 'punct', four);
      continue;
    }
    const three = source.slice(i, i + 3);
    if (
      three === '===' || three === '!==' || three === '>>>' || three === '<<=' ||
      three === '>>=' || three === '**=' || three === '&&=' || three === '||=' ||
      three === '??=' || three === '...'
    ) {
      i += 3;
      emitToken(`punct:${three}`, 'punct', three);
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '=>' ||
      two === '&&' || two === '||' || two === '??' || two === '++' || two === '--' ||
      two === '+=' || two === '-=' || two === '*=' || two === '/=' || two === '%=' ||
      two === '&=' || two === '|=' || two === '^=' || two === '<<' || two === '>>' ||
      two === '**' || two === '?.'
    ) {
      i += 2;
      const kind = two === '++' || two === '--' ? 'incdec' : 'punct';
      emitToken(`punct:${two}`, kind, two);
      continue;
    }

    i++;
    emitToken(`punct:${ch}`, 'punct', ch);
  }

  return { comments, tokens };
}

function lexCss(source, isScss) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;
  let inDeclValue = false;
  let braceDepth = 0;
  let parenDepth = 0;
  let hadWsSinceLastToken = false;

  function emit(tok, isSelectorSensitive = false) {
    if (hadWsSinceLastToken && isSelectorSensitive && !inDeclValue && parenDepth === 0 && tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      if (
        prev !== '{' && prev !== '}' && prev !== ';' && prev !== ',' &&
        prev !== '>' && prev !== '+' && prev !== '~' && prev !== '(' && prev !== 'WS'
      ) {
        tokens.push('WS');
      }
    }
    hadWsSinceLastToken = false;
    tokens.push(tok);
  }

  while (i < len) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      hadWsSinceLastToken = true;
      i++;
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i < len) i += 2;
      comments.push({ pos: start, end: i, kind: 'block', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Line comment (SCSS only)
    if (isScss && ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'line', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i++;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      emit(`str:${source.slice(start, i)}`, false);
      continue;
    }

    // Unquoted url(...) per CSS Syntax Level 3
    if (
      (ch === 'u' || ch === 'U') &&
      source.slice(i, i + 3).toLowerCase() === 'url' &&
      source[i + 3] === '('
    ) {
      const start = i;
      let j = i + 4;
      while (j < len && (source[j] === ' ' || source[j] === '\t' || source[j] === '\n' || source[j] === '\r')) {
        j++;
      }
      if (source[j] !== '"' && source[j] !== "'") {
        // Unquoted URL token: consume until unescaped `)`
        while (j < len && source[j] !== ')') {
          if (source[j] === '\\') {
            j += 2;
            continue;
          }
          j++;
        }
        if (j < len) j++;
        emit(`url:${source.slice(start, j)}`, false);
        i = j;
        continue;
      }
    }

    // Numbers / dimensions / percentages
    if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
      const start = i;
      while (i < len && isDigit(source[i])) i++;
      if (source[i] === '.' && isDigit(source[i + 1])) {
        i++;
        while (i < len && isDigit(source[i])) i++;
      }
      if (source[i] === '%') {
        i++;
      } else if (isIdentStart(source[i]) || source[i] === '-') {
        while (i < len && (isIdentPart(source[i]) || source[i] === '-')) i++;
      }
      emit(`num:${source.slice(start, i)}`, true);
      continue;
    }

    // Identifiers / at-rules / custom props / hash
    if (isIdentStart(ch) || ch === '@' || ch === '#' || (ch === '-' && (isIdentStart(source[i + 1]) || source[i + 1] === '-'))) {
      const start = i++;
      while (i < len && (isIdentPart(source[i]) || source[i] === '-')) i++;
      const word = source.slice(start, i);
      if (source[i] === '(') {
        i++;
        parenDepth++;
        emit(`fn:${word}(`, false);
      } else {
        emit(`id:${word}`, true);
      }
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      inDeclValue = false;
      emit('{', false);
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      inDeclValue = false;
      emit('}', false);
      i++;
      continue;
    }
    if (ch === ';') {
      inDeclValue = false;
      emit(';', false);
      i++;
      continue;
    }
    if (ch === ':') {
      if (braceDepth > 0 && source[i + 1] !== ':') {
        inDeclValue = true;
      }
      emit(':', false);
      i++;
      continue;
    }
    if (ch === '(') {
      parenDepth++;
      emit('(', false);
      i++;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      emit(')', false);
      i++;
      continue;
    }

    emit(ch, ch === '.' || ch === '[' || ch === '*');
    i++;
  }

  return { comments, tokens };
}

const HTML_RAW_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function lexHtml(source) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;

  function appendText(str) {
    const normalized = str.replace(/\s+/g, ' ');
    if (!normalized) return;
    if (tokens.length > 0 && tokens[tokens.length - 1].startsWith('text:')) {
      const merged = (tokens[tokens.length - 1].slice(5) + normalized).replace(/\s+/g, ' ');
      tokens[tokens.length - 1] = `text:${merged}`;
    } else {
      tokens.push(`text:${normalized}`);
    }
  }

  while (i < len) {
    const ch = source[i];
    if (ch === '<') {
      // HTML comment
      if (source.startsWith('<!--', i)) {
        const start = i;
        const closeIdx = source.indexOf('-->', i + 4);
        i = closeIdx === -1 ? len : closeIdx + 3;
        comments.push({ pos: start, end: i, kind: 'html', isShebang: false, jsxWrapperSpan: null });
        continue;
      }

      // Markup declaration (DOCTYPE, CDATA, etc.)
      if (source[i + 1] === '!') {
        const start = i;
        const closeIdx = source.indexOf('>', i + 2);
        i = closeIdx === -1 ? len : closeIdx + 1;
        tokens.push(`decl:${source.slice(start, i)}`);
        continue;
      }

      // Opening or closing tag
      const isClosing = source[i + 1] === '/';
      let j = i + (isClosing ? 2 : 1);
      if (j < len && /[a-zA-Z]/.test(source[j])) {
        const nameStart = j;
        while (j < len && /[a-zA-Z0-9:-]/.test(source[j])) j++;
        const tagName = source.slice(nameStart, j).toLowerCase();

        // Scan tag attributes respecting quotes
        let k = j;
        while (k < len && source[k] !== '>') {
          if (source[k] === '"' || source[k] === "'") {
            const q = source[k++];
            while (k < len && source[k] !== q) k++;
            if (k < len) k++;
            continue;
          }
          k++;
        }
        const selfClosing = k > i && source[k - 1] === '/';
        if (k < len) k++;
        tokens.push(`tag:${source.slice(i, k)}`);
        i = k;

        // Raw-text / RCDATA state for script, style, textarea, title
        if (!isClosing && !selfClosing && HTML_RAW_TAGS.has(tagName)) {
          const rawStart = i;
          const endRe = new RegExp(`</${tagName}\\s*>`, 'ig');
          endRe.lastIndex = i;
          const m = endRe.exec(source);
          if (m) {
            tokens.push(`raw:${source.slice(rawStart, m.index)}`);
            tokens.push(`tag:${m[0]}`);
            i = m.index + m[0].length;
          } else {
            tokens.push(`raw:${source.slice(rawStart)}`);
            i = len;
          }
        }
        continue;
      }
    }

    const start = i++;
    while (i < len && source[i] !== '<') i++;
    appendText(source.slice(start, i));
  }

  return { comments, tokens };
}

function isPyStringPrefix(source, idx) {
  let j = idx;
  while (j < idx + 3 && j < source.length && /[rRuUbBfF]/.test(source[j])) {
    j++;
  }
  if (j > idx && (source[j] === '"' || source[j] === "'")) {
    return { prefix: source.slice(idx, j).toLowerCase(), quotePos: j };
  }
  return null;
}

function lexPython(source) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;

  let atLineStart = true;
  let currentIndent = 0;
  let lineHasCode = false;
  let parenDepth = 0;
  // f-string stack entries: { quote, isTriple, isRaw, exprBraceDepth, inFormatSpec }
  const fstack = [];

  function flushLineIfCode() {
    if (lineHasCode) {
      tokens.push('NL');
    }
    atLineStart = true;
    currentIndent = 0;
    lineHasCode = false;
  }

  function emit(tok) {
    if (atLineStart && parenDepth === 0 && fstack.length === 0) {
      tokens.push(`INDENT:${currentIndent}`);
    }
    atLineStart = false;
    lineHasCode = true;
    tokens.push(tok);
  }

  // Byte-0 shebang
  if (source.startsWith('#!')) {
    let end = 2;
    while (end < len && !isLineBreakCode(source.charCodeAt(end))) end++;
    comments.push({ pos: 0, end, kind: 'hash', isShebang: true, jsxWrapperSpan: null });
    i = end;
  }

  function scanFStringLiteral() {
    const frame = fstack[fstack.length - 1];
    const q = frame.quote;
    const triple = frame.isTriple;
    const isRaw = frame.isRaw;
    const start = i;

    while (i < len) {
      const ch = source[i];
      if (ch === '\\' && !isRaw) {
        i += 2;
        continue;
      }
      if (ch === '\\' && isRaw) {
        if (source[i + 1] === q) {
          i += 2;
          continue;
        }
        i++;
        continue;
      }
      if (triple && ch === q && source[i + 1] === q && source[i + 2] === q) {
        const chunk = source.slice(start, i);
        i += 3;
        emit(`fstr_end:${chunk}`);
        fstack.pop();
        return;
      }
      if (!triple && ch === q) {
        const chunk = source.slice(start, i);
        i++;
        emit(`fstr_end:${chunk}`);
        fstack.pop();
        return;
      }
      if (!frame.inFormatSpec) {
        if (ch === '{' && source[i + 1] === '{') {
          i += 2;
          continue;
        }
        if (ch === '}' && source[i + 1] === '}') {
          i += 2;
          continue;
        }
        if (ch === '{') {
          const chunk = source.slice(start, i);
          i++;
          emit(`fstr_expr:${chunk}{`);
          frame.exprBraceDepth = 1;
          return;
        }
      } else {
        if (ch === '{') {
          i++;
          frame.exprBraceDepth = 1;
          frame.inFormatSpec = false;
          emit('fstr_fmt_expr:{');
          return;
        }
        if (ch === '}') {
          const chunk = source.slice(start, i);
          i++;
          emit(`fstr_fmt_end:${chunk}}`);
          frame.inFormatSpec = false;
          frame.exprBraceDepth = 0;
          continue;
        }
      }
      if (!triple && isLineBreakCode(ch.charCodeAt(0))) {
        emit(`fstr_unterminated:${source.slice(start, i)}`);
        fstack.pop();
        return;
      }
      i++;
    }
    emit(`fstr_eof:${source.slice(start, i)}`);
    fstack.pop();
  }

  while (i < len) {
    // If we are inside an f-string literal part (not in its `{...}` expression), scan it
    if (fstack.length > 0 && fstack[fstack.length - 1].exprBraceDepth === 0) {
      scanFStringLiteral();
      continue;
    }

    const ch = source[i];
    const code = ch.charCodeAt(0);

    if (atLineStart && (ch === ' ' || ch === '\t')) {
      currentIndent += ch === '\t' ? 8 : 1;
      i++;
      continue;
    }

    if (isLineBreakCode(code)) {
      if (code === 13 && source.charCodeAt(i + 1) === 10) i++;
      i++;
      if (parenDepth === 0 && fstack.length === 0) {
        flushLineIfCode();
      }
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\f') {
      i++;
      continue;
    }

    // Explicit line continuation backslash
    if (ch === '\\' && (source[i + 1] === '\n' || (source[i + 1] === '\r' && source[i + 2] === '\n'))) {
      i += source[i + 1] === '\r' ? 3 : 2;
      continue;
    }

    // Comment `#`
    if (ch === '#') {
      const start = i;
      i++;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'hash', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Check closing `}` or format spec `:` for top f-string expression
    if (fstack.length > 0 && fstack[fstack.length - 1].exprBraceDepth > 0) {
      const frame = fstack[fstack.length - 1];
      if (ch === '{') {
        frame.exprBraceDepth++;
        emit('{');
        i++;
        continue;
      }
      if (ch === '}') {
        frame.exprBraceDepth--;
        emit('}');
        i++;
        continue;
      }
      if (ch === ':' && frame.exprBraceDepth === 1 && parenDepth === 0) {
        // Enter format spec until matching `}`
        frame.inFormatSpec = true;
        frame.exprBraceDepth = 0;
        emit('fstr_fmt_start::');
        i++;
        continue;
      }
    }

    // Prefixed string or plain string (including triple-quoted docstrings!)
    const pref = isPyStringPrefix(source, i);
    if (pref || ch === '"' || ch === "'") {
      const start = i;
      const prefix = pref ? pref.prefix : '';
      const qPos = pref ? pref.quotePos : i;
      const q = source[qPos];
      const isTriple = source[qPos + 1] === q && source[qPos + 2] === q;
      const isRaw = prefix.includes('r');
      const isF = prefix.includes('f');

      if (isF) {
        i = qPos + (isTriple ? 3 : 1);
        emit(`fstr_start:${prefix}${isTriple ? q.repeat(3) : q}`);
        fstack.push({ quote: q, isTriple, isRaw, exprBraceDepth: 0, inFormatSpec: false });
        continue;
      }

      i = qPos + (isTriple ? 3 : 1);
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (isTriple && source[i] === q && source[i + 1] === q && source[i + 2] === q) {
          i += 3;
          break;
        }
        if (!isTriple && source[i] === q) {
          i++;
          break;
        }
        if (!isTriple && isLineBreakCode(source.charCodeAt(i))) break;
        i++;
      }
      emit(`str:${source.slice(start, i)}`);
      continue;
    }

    // Track parens/brackets
    if (ch === '(' || ch === '[') {
      parenDepth++;
      emit(ch);
      i++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      parenDepth = Math.max(0, parenDepth - 1);
      emit(ch);
      i++;
      continue;
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < len && isIdentPart(source[i])) i++;
      emit(`id:${source.slice(start, i)}`);
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      const start = i++;
      while (i < len && /[0-9a-fA-FxXoObB_.eEjJ]/.test(source[i])) i++;
      emit(`num:${source.slice(start, i)}`);
      continue;
    }

    // Two/three-char operators
    const two = source.slice(i, i + 2);
    if (
      two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '->' ||
      two === ':=' || two === '**' || two === '//' || two === '<<' || two === '>>' ||
      two === '+=' || two === '-=' || two === '*=' || two === '/='
    ) {
      emit(`op:${two}`);
      i += 2;
      continue;
    }

    emit(`p:${ch}`);
    i++;
  }

  flushLineIfCode();
  return { comments, tokens };
}

function lexShell(source) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;
  let atWordStart = true;
  let lineHasCode = false;
  const pendingHeredocs = [];
  let paramDepth = 0;

  function emit(tok) {
    lineHasCode = true;
    tokens.push(tok);
  }

  if (source.startsWith('#!')) {
    let end = 2;
    while (end < len && !isLineBreakCode(source.charCodeAt(end))) end++;
    comments.push({ pos: 0, end, kind: 'hash', isShebang: true, jsxWrapperSpan: null });
    i = end;
  }

  function consumeHeredocs() {
    while (pendingHeredocs.length > 0 && i < len) {
      const hd = pendingHeredocs.shift();
      const bodyStart = i;
      while (i < len) {
        const lineStart = i;
        while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
        const line = source.slice(lineStart, i);
        if (i < len) {
          if (source.charCodeAt(i) === 13 && source.charCodeAt(i + 1) === 10) i += 2;
          else i++;
        }
        const cmp = hd.stripTabs ? line.replace(/^\t+/, '') : line;
        if (cmp === hd.delimiter) {
          emit(`heredoc:${source.slice(bodyStart, lineStart)}`);
          break;
        }
      }
    }
  }

  while (i < len) {
    const ch = source[i];
    const code = ch.charCodeAt(0);

    if (isLineBreakCode(code)) {
      if (code === 13 && source.charCodeAt(i + 1) === 10) i++;
      i++;
      if (pendingHeredocs.length > 0) {
        consumeHeredocs();
      }
      if (lineHasCode) {
        tokens.push('NL');
        lineHasCode = false;
      }
      atWordStart = true;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      i++;
      atWordStart = true;
      continue;
    }

    // Comment `#` only at word start and outside `${...}`
    if (ch === '#' && atWordStart && paramDepth === 0) {
      const start = i;
      i++;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'hash', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Backslash escape
    if (ch === '\\') {
      if (source[i + 1] === '\n' || (source[i + 1] === '\r' && source[i + 2] === '\n')) {
        i += source[i + 1] === '\r' ? 3 : 2;
        continue;
      }
      emit(`esc:${source.slice(i, i + 2)}`);
      i += 2;
      atWordStart = false;
      continue;
    }

    // ANSI-C quoting $'...'
    if (ch === '$' && source[i + 1] === "'") {
      const start = i;
      i += 2;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      emit(`ansic:${source.slice(start, i)}`);
      atWordStart = false;
      continue;
    }

    // Parameter expansion ${...}
    if (ch === '$' && source[i + 1] === '{') {
      paramDepth++;
      emit('${');
      i += 2;
      atWordStart = false;
      continue;
    }
    if (ch === '}' && paramDepth > 0) {
      paramDepth--;
      emit('}');
      i++;
      atWordStart = false;
      continue;
    }

    // Single-quoted string (literal, no escapes)
    if (ch === "'") {
      const start = i++;
      while (i < len && source[i] !== "'") i++;
      if (i < len) i++;
      emit(`sstr:${source.slice(start, i)}`);
      atWordStart = false;
      continue;
    }

    // Double-quoted string
    if (ch === '"') {
      const start = i++;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      emit(`dstr:${source.slice(start, i)}`);
      atWordStart = false;
      continue;
    }

    // Heredoc `<<` / `<<-` (not `<<<`)
    if (ch === '<' && source[i + 1] === '<' && source[i + 2] !== '<') {
      let j = i + 2;
      let stripTabs = false;
      if (source[j] === '-') {
        stripTabs = true;
        j++;
      }
      while (j < len && (source[j] === ' ' || source[j] === '\t')) j++;
      let delim = '';
      if (source[j] === "'" || source[j] === '"') {
        const q = source[j++];
        const dStart = j;
        while (j < len && source[j] !== q && !isLineBreakCode(source.charCodeAt(j))) j++;
        delim = source.slice(dStart, j);
        if (source[j] === q) j++;
      } else {
        while (j < len && !/[ \t\r\n;&|()<>]/.test(source[j])) {
          if (source[j] === '\\' && j + 1 < len) {
            j++;
          }
          delim += source[j++];
        }
      }
      if (delim.length > 0) {
        pendingHeredocs.push({ delimiter: delim, stripTabs });
        emit(`heredoc_op:${source.slice(i, j)}`);
        i = j;
        atWordStart = false;
        continue;
      }
    }

    // Command separators reset word start
    if (ch === ';' || ch === '&' || ch === '|' || ch === '(' || ch === ')') {
      emit(`sep:${ch}`);
      i++;
      atWordStart = true;
      continue;
    }

    // Word chunk (consumes non-special characters including embedded `#` like `foo#bar` or `$#`)
    const start = i;
    while (i < len) {
      const c = source[i];
      if (
        c === ' ' || c === '\t' || isLineBreakCode(c.charCodeAt(0)) ||
        c === ';' || c === '&' || c === '|' || c === '(' || c === ')' ||
        c === "'" || c === '"' || c === '\\' ||
        (c === '$' && (source[i + 1] === '{' || source[i + 1] === "'")) ||
        (c === '<' && source[i + 1] === '<' && source[i + 2] !== '<') ||
        (c === '}' && paramDepth > 0)
      ) {
        break;
      }
      i++;
    }
    if (i > start) {
      emit(`w:${source.slice(start, i)}`);
      atWordStart = false;
    } else {
      emit(`c:${ch}`);
      i++;
      atWordStart = false;
    }
  }

  return { comments, tokens };
}

function lexHcl(source) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;

  // Stack for string/heredoc template interpolations `${...}` / `%{...}`
  // entry: { type: 'str' | 'heredoc', delimiter?, stripTabs?, braceDepth }
  const tplStack = [];

  function scanHclStringOrHeredoc() {
    const frame = tplStack[tplStack.length - 1];
    const start = i;
    if (frame.type === 'str') {
      while (i < len) {
        const ch = source[i];
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if ((ch === '$' && source[i + 1] === '$' && source[i + 2] === '{') ||
            (ch === '%' && source[i + 1] === '%' && source[i + 2] === '{')) {
          i += 3;
          continue;
        }
        if ((ch === '$' || ch === '%') && source[i + 1] === '{') {
          tokens.push(`hcl_str:${source.slice(start, i)}${ch}{`);
          i += 2;
          frame.braceDepth = 1;
          return;
        }
        if (ch === '"') {
          tokens.push(`hcl_str_end:${source.slice(start, i)}"`);
          i++;
          tplStack.pop();
          return;
        }
        i++;
      }
      tokens.push(`hcl_str_eof:${source.slice(start, i)}`);
      tplStack.pop();
      return;
    }

    // Heredoc body
    while (i < len) {
      // Check if current position is at start of a line matching delimiter
      const atSol = i === 0 || source[i - 1] === '\n' || source[i - 1] === '\r';
      if (atSol) {
        let lineEnd = i;
        while (lineEnd < len && !isLineBreakCode(source.charCodeAt(lineEnd))) lineEnd++;
        const line = source.slice(i, lineEnd);
        const trimmed = frame.stripTabs ? line.trimStart() : line;
        if (trimmed === frame.delimiter) {
          tokens.push(`hcl_hd_end:${source.slice(start, i)}${frame.delimiter}`);
          i = lineEnd;
          tplStack.pop();
          return;
        }
      }
      const ch = source[i];
      if ((ch === '$' && source[i + 1] === '$' && source[i + 2] === '{') ||
          (ch === '%' && source[i + 1] === '%' && source[i + 2] === '{')) {
        i += 3;
        continue;
      }
      if ((ch === '$' || ch === '%') && source[i + 1] === '{') {
        tokens.push(`hcl_hd:${source.slice(start, i)}${ch}{`);
        i += 2;
        frame.braceDepth = 1;
        return;
      }
      i++;
    }
    tokens.push(`hcl_hd_eof:${source.slice(start, i)}`);
    tplStack.pop();
  }

  while (i < len) {
    if (tplStack.length > 0 && tplStack[tplStack.length - 1].braceDepth === 0) {
      scanHclStringOrHeredoc();
      continue;
    }

    const ch = source[i];
    if (ch === ' ' || ch === '\t' || isLineBreakCode(ch.charCodeAt(0))) {
      i++;
      continue;
    }

    // Comments `#`, `//`, `/* */`
    if (ch === '#') {
      const start = i++;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'hash', isShebang: false, jsxWrapperSpan: null });
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const start = i;
      i += 2;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'line', isShebang: false, jsxWrapperSpan: null });
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i < len) i += 2;
      comments.push({ pos: start, end: i, kind: 'block', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Template interpolation brace tracking
    if (tplStack.length > 0 && tplStack[tplStack.length - 1].braceDepth > 0) {
      if (ch === '{') {
        tplStack[tplStack.length - 1].braceDepth++;
        tokens.push('{');
        i++;
        continue;
      }
      if (ch === '}') {
        tplStack[tplStack.length - 1].braceDepth--;
        tokens.push('}');
        i++;
        continue;
      }
    }

    // Double-quoted string with template support
    if (ch === '"') {
      i++;
      tokens.push('hcl_str_open:"');
      tplStack.push({ type: 'str', braceDepth: 0 });
      continue;
    }

    // Heredoc `<<EOF` / `<<-EOF`
    if (ch === '<' && source[i + 1] === '<') {
      let j = i + 2;
      let stripTabs = false;
      if (source[j] === '-') {
        stripTabs = true;
        j++;
      }
      const dStart = j;
      if (j < len && /[A-Za-z_]/.test(source[j])) {
        while (j < len && /[A-Za-z0-9_-]/.test(source[j])) j++;
        const delimiter = source.slice(dStart, j);
        let k = j;
        while (k < len && (source[k] === ' ' || source[k] === '\t')) k++;
        if (k < len && isLineBreakCode(source.charCodeAt(k))) {
          if (source.charCodeAt(k) === 13 && source.charCodeAt(k + 1) === 10) k += 2;
          else k++;
          tokens.push(`hcl_hd_open:${source.slice(i, j)}`);
          i = k;
          tplStack.push({ type: 'heredoc', delimiter, stripTabs, braceDepth: 0 });
          continue;
        }
      }
    }

    if (isIdentStart(ch)) {
      const start = i++;
      while (i < len && (isIdentPart(source[i]) || source[i] === '-')) i++;
      tokens.push(`id:${source.slice(start, i)}`);
      continue;
    }
    if (isDigit(ch)) {
      const start = i++;
      while (i < len && /[0-9.eE+-]/.test(source[i])) i++;
      tokens.push(`num:${source.slice(start, i)}`);
      continue;
    }

    tokens.push(`p:${ch}`);
    i++;
  }

  return { comments, tokens };
}

function tryReadDollarTag(source, startPos) {
  if (source[startPos] !== '$') return null;
  let j = startPos + 1;
  if (source[j] === '$') {
    return { tag: '$$', endPos: j + 1 };
  }
  if (j < source.length && /[A-Za-z_]/.test(source[j])) {
    while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j++;
    if (source[j] === '$') {
      return { tag: source.slice(startPos, j + 1), endPos: j + 1 };
    }
  }
  return null;
}

function lexSql(source) {
  const len = source.length;
  const comments = [];
  const tokens = [];
  let i = 0;

  while (i < len) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || isLineBreakCode(ch.charCodeAt(0))) {
      i++;
      continue;
    }

    // `--` line comment
    if (ch === '-' && source[i + 1] === '-') {
      const start = i;
      i += 2;
      while (i < len && !isLineBreakCode(source.charCodeAt(i))) i++;
      comments.push({ pos: start, end: i, kind: 'sql_line', isShebang: false, jsxWrapperSpan: null });
      continue;
    }

    // Nested `/* ... */` block comment (including `/*+ hint */` and `/*! executable */`)
    if (ch === '/' && source[i + 1] === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (source[i] === '/' && source[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (source[i] === '*' && source[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      const raw = source.slice(start, i);
      comments.push({ pos: start, end: i, kind: 'sql_block', isShebang: false, jsxWrapperSpan: null });
      // Optimizer hints and MySQL executable comments carry runtime semantics: preserve in token hash too
      if (raw.startsWith('/*+') || raw.startsWith('/*!')) {
        tokens.push(`sql_hint:${raw}`);
      }
      continue;
    }

    // PostgreSQL escape string `E'...'` / `e'...'`
    if ((ch === 'E' || ch === 'e') && source[i + 1] === "'") {
      const start = i;
      i += 2;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === "'") {
          if (source[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push(`estr:${source.slice(start, i)}`);
      continue;
    }

    // Single-quoted SQL string `'...'` with `''` escape
    if (ch === "'") {
      const start = i++;
      while (i < len) {
        if (source[i] === "'") {
          if (source[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push(`str:${source.slice(start, i)}`);
      continue;
    }

    // Double-quoted identifier `"..."` with `""` escape
    if (ch === '"') {
      const start = i++;
      while (i < len) {
        if (source[i] === '"') {
          if (source[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      tokens.push(`qid:${source.slice(start, i)}`);
      continue;
    }

    // PostgreSQL dollar-quoting `$tag$...$tag$`
    if (ch === '$') {
      const dollar = tryReadDollarTag(source, i);
      if (dollar) {
        const start = i;
        const closeIdx = source.indexOf(dollar.tag, dollar.endPos);
        i = closeIdx === -1 ? len : closeIdx + dollar.tag.length;
        tokens.push(`dstr:${source.slice(start, i)}`);
        continue;
      }
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const start = i++;
      while (i < len && isIdentPart(source[i])) i++;
      tokens.push(`id:${source.slice(start, i)}`);
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      const start = i++;
      while (i < len && /[0-9._eE]/.test(source[i])) i++;
      tokens.push(`num:${source.slice(start, i)}`);
      continue;
    }

    // Multi-char SQL operators
    const two = source.slice(i, i + 2);
    if (two === '<>' || two === '!=' || two === '<=' || two === '>=' || two === '||' || two === '::' || two === '->' || two === '->>') {
      tokens.push(`op:${two}`);
      i += 2;
      continue;
    }

    tokens.push(`p:${ch}`);
    i++;
  }

  return { comments, tokens };
}

function runLexer(source, lang) {
  switch (lang) {
    case 'ts':
    case 'tsx':
    case 'js':
    case 'jsx':
      return lexJsTs(source, lang);
    case 'css':
      return lexCss(source, false);
    case 'scss':
      return lexCss(source, true);
    case 'html':
      return lexHtml(source);
    case 'py':
      return lexPython(source);
    case 'sh':
      return lexShell(source);
    case 'hcl':
      return lexHcl(source);
    case 'sql':
      return lexSql(source);
    default:
      return { comments: [], tokens: [source] };
  }
}

function inferFallbackAttachment(source, lineStarts, comment, lang) {
  const { line, endLine, isTrailing, pos } = comment;
  const lineText = getLineText(source, lineStarts, line);
  const prevLineText = line > 1 ? getLineText(source, lineStarts, line - 1) : '';
  const nextLineText = endLine < lineStarts.length ? getLineText(source, lineStarts, endLine + 1) : '';

  let attachedCodeText = '';
  if (isTrailing) {
    const startOfLine = lineStarts[line - 1];
    attachedCodeText = source.slice(startOfLine, pos).trim();
  } else {
    // Look forward up to 3 non-blank lines for the code this comment describes
    const collected = [];
    for (let l = endLine + 1; l <= Math.min(lineStarts.length, endLine + 4); l++) {
      const t = getLineText(source, lineStarts, l).trim();
      if (!t) {
        if (collected.length > 0) break;
        continue;
      }
      // Stop if next line is another comment
      if (/^(?:\/\/|\/\*|#|--|<!--)/.test(t)) {
        if (collected.length > 0) break;
        continue;
      }
      collected.push(t);
      if (collected.length >= 2) break;
    }
    attachedCodeText = collected.join(' ');
  }

  // Lightweight identifier extraction for fallback anchor and R6/R7
  let identifier = null;
  let astKind = null;
  const paramNames = [];
  let returnTypeText = null;
  const target = attachedCodeText;

  const fnMatch =
    target.match(/(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s+|def\s+)([A-Za-z_$][\w$]*)\s*\(([^)]*)\)(?:\s*:\s*([^{=;]+))?/) ||
    target.match(/(?:public|private|protected|static|readonly|async|\s)*([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*([^{=;]+))?\s*\{/);
  const clsMatch = target.match(/(?:export\s+)?(?:abstract\s+)?(?:class|interface|type|enum|struct)\s+([A-Za-z_$][\w$]*)/);
  const varMatch = target.match(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
  const hclMatch = target.match(/^(?:resource|data|variable|output|module)\s+"[^"]+"\s*(?:"([^"]+)")?/);

  if (clsMatch) {
    identifier = clsMatch[1];
    astKind = 'ClassOrTypeDeclaration';
  } else if (fnMatch && !['if', 'for', 'while', 'switch', 'catch'].includes(fnMatch[1])) {
    identifier = fnMatch[1];
    astKind = 'FunctionLike';
    if (fnMatch[2]) {
      for (const part of fnMatch[2].split(',')) {
        const clean = part.trim().replace(/^\.\.\./, '').split(/[:=?\s]/)[0];
        if (clean && /^[A-Za-z_$][\w$]*$/.test(clean)) paramNames.push(clean);
      }
    }
    if (fnMatch[3]) returnTypeText = fnMatch[3].trim();
  } else if (varMatch) {
    identifier = varMatch[1];
    astKind = 'VariableStatement';
  } else if (hclMatch && hclMatch[1]) {
    identifier = hclMatch[1];
    astKind = 'HclBlock';
  }

  // Enclosing name heuristic for closing-brace comments `} // end handleSubmit`
  let enclosingName = null;
  let enclosingKind = null;
  if (isTrailing && /^\s*\}/.test(attachedCodeText)) {
    // Walk backwards to find nearest unindented or enclosing function/class/if/for header
    const indent = lineText.match(/^[ \t]*/)[0].length;
    for (let l = line - 1; l >= Math.max(1, line - 80); l--) {
      const candidate = getLineText(source, lineStarts, l);
      if (!candidate.trim()) continue;
      const candIndent = candidate.match(/^[ \t]*/)[0].length;
      if (candIndent <= indent) {
        const m =
          candidate.match(/\b(?:function|class|interface|namespace)\s+([A-Za-z_$][\w$]*)/) ||
          candidate.match(/\b(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{/) ||
          candidate.match(/\b(if|for|while|switch|try|catch)\s*\(/);
        if (m) {
          enclosingName = m[1];
          enclosingKind = ['if', 'for', 'while', 'switch', 'try', 'catch'].includes(m[1]) ? m[1] : 'block';
          break;
        }
      }
    }
  }

  // Detect regex or bitwise or hex context ONLY on the attached code (never the comment text itself)
  const nearRegexOrBitwise = isJsTsLang(lang)
    ? /\/[^/\s*][^/\n]*\/[gimsuy]*/.test(attachedCodeText) ||
      /\bnew\s+RegExp\s*\(/.test(attachedCodeText) ||
      /(?:^|[^&])&(?:[^&=]|$)|(?:^|[^|])\|(?:[^|=]|$)|<<|>>>?|\^|~|\b0x[0-9a-fA-F]+\b/.test(attachedCodeText)
    : lang === 'py'
      ? /\bre\.(?:compile|match|search|sub|findall|fullmatch)\s*\(/.test(attachedCodeText) ||
        /(?:^|[^&])&(?:[^&=]|$)|(?:^|[^|])\|(?:[^|=]|$)|<<|>>|\^|~|\b0x[0-9a-fA-F]+\b/.test(attachedCodeText)
      : false;

  return {
    astKind,
    identifier,
    paramNames,
    returnTypeText,
    enclosingKind,
    enclosingName,
    nearRegexOrBitwise,
    nextLineText,
    prevLineText,
    attachedCodeText: attachedCodeText.slice(0, 400),
  };
}

export function extractCommentsWithLexer(filePath, source, lang = detectLanguage(filePath)) {
  if (!lang) return [];
  const lineStarts = buildLineStarts(source);
  const { comments } = runLexer(source, lang);

  return comments.map((c) => {
    const startLC = offsetToLineCol(lineStarts, c.pos);
    const endLC = offsetToLineCol(lineStarts, c.end);
    const raw = source.slice(c.pos, c.end);
    const text = stripCommentText(raw, c.kind);
    const hasLineTerminator = /\r|\n|\u2028|\u2029/.test(raw);
    const placement = computePlacement(source, c.pos, c.end, c.jsxWrapperSpan);

    const record = {
      pos: c.pos,
      end: c.end,
      line: startLC.line,
      col: startLC.col,
      endLine: endLC.line,
      endCol: endLC.col,
      kind: c.kind,
      raw,
      text,
      hasLineTerminator,
      isStandaloneLine: placement.isStandaloneLine,
      isTrailing: placement.isTrailing,
      isMidLine: placement.isMidLine,
      isShebang: Boolean(c.isShebang),
      jsxWrapperSpan: c.jsxWrapperSpan ?? null,
      attached: null,
    };

    record.attached = inferFallbackAttachment(source, lineStarts, record, lang);
    return record;
  });
}

export function computeNormalizedTokenHash(source, lang) {
  const { tokens } = runLexer(source, lang);
  const hash = createHash('sha256');
  hash.update(`lang:${lang}\0`);
  for (const tok of tokens) {
    hash.update(tok);
    hash.update('\0');
  }
  return hash.digest('hex');
}
