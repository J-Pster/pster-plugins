import { computeNormalizedTokenHash, isJsTsLang } from './lexers.mjs';
import { computeTsAstHash } from './ts-extractor.mjs';

export function verifySemanticEquivalence(before, after, { filePath = 'file.ts', lang, ts = null }) {
  if (isJsTsLang(lang) && ts) {
    const b = computeTsAstHash(ts, filePath, before, lang);
    const a = computeTsAstHash(ts, filePath, after, lang);
    const ok = b.hash === a.hash && a.parseDiagnosticsCount <= b.parseDiagnosticsCount;
    return {
      ok,
      method: 'ts-ast',
      beforeHash: b.hash,
      afterHash: a.hash,
      beforeDiagnostics: b.parseDiagnosticsCount,
      afterDiagnostics: a.parseDiagnosticsCount,
    };
  }

  const beforeHash = computeNormalizedTokenHash(before, lang);
  const afterHash = computeNormalizedTokenHash(after, lang);
  return {
    ok: beforeHash === afterHash,
    method: 'lexer-tokens',
    beforeHash,
    afterHash,
  };
}

function isWordChar(ch) {
  return Boolean(ch) && /[\w$]/.test(ch);
}

function isDigit(ch) {
  return Boolean(ch) && ch >= '0' && ch <= '9';
}

export function needsSpaceBetween(prevChar, nextChar, lang) {
  if (!prevChar || !nextChar) return false;
  if (/\s/.test(prevChar) || /\s/.test(nextChar)) return false;

  // Adjacent identifiers / keywords / numbers / units:
  // e.g. `return/*c*/foo`, `SELECT/*c*/1`, `1px/*c*/solid`, `a/*c*/b`
  if (isWordChar(prevChar) && isWordChar(nextChar)) return true;

  // Number followed by `.` (`1/*c*/.toString()` -> `1 .toString()`)
  if (isDigit(prevChar) && nextChar === '.') return true;

  // Dot followed by dot (`..` / `...`)
  if (prevChar === '.' && nextChar === '.') return true;

  // Operator & comment-delimiter merging hazards across languages
  const pair = prevChar + nextChar;
  const hazardousPairs = new Set([
    '++', '+=',
    '--', '-=', '->',
    '//', '/*', '/=',
    '**', '*/', '*=',
    '<<', '<=', '<!', '<>',
    '>>', '>=',
    '==', '=>',
    '!=',
    '&&', '&=',
    '||', '|=',
    '??', '?.',
    '::', ':=',
    '^=', '%=',
    '#{', '${',
  ]);
  if (hazardousPairs.has(pair)) return true;

  // JS/TS word followed by `/` (`a/*c*//b`, `return/*c*//re/`)
  if (isJsTsLang(lang) && isWordChar(prevChar) && nextChar === '/') return true;

  // CSS-specific hazards: `calc(100%/*c*/- 10px)`, `calc(10px/*c*/- 2px)`, `100%/*c*/solid`
  if (lang === 'css' || lang === 'scss') {
    if (prevChar === '%' && (nextChar === '-' || nextChar === '+' || isWordChar(nextChar))) {
      return true;
    }
    if ((isWordChar(prevChar) || prevChar === ')') && (nextChar === '-' || nextChar === '+')) {
      return true;
    }
    if (prevChar === '-' && isWordChar(nextChar)) {
      return true;
    }
  }

  // SQL-specific hazards: `-/*c*/-1` already caught by `--`; `word/*c*/-` or `/*!`
  if (lang === 'sql') {
    if (prevChar === '<' && nextChar === '>') return true;
  }

  return false;
}

function endsWithUnescapedBackslash(str) {
  let count = 0;
  for (let i = str.length - 1; i >= 0 && str[i] === '\\'; i--) {
    count++;
  }
  return count % 2 === 1;
}

function findLineBounds(text, pos, end) {
  let lineStart = pos;
  while (lineStart > 0 && text[lineStart - 1] !== '\n' && text[lineStart - 1] !== '\r') {
    lineStart--;
  }

  let lineEnd = end;
  while (lineEnd < text.length && text[lineEnd] !== '\n' && text[lineEnd] !== '\r') {
    lineEnd++;
  }

  let eolLen = 0;
  if (text[lineEnd] === '\r' && text[lineEnd + 1] === '\n') {
    eolLen = 2;
  } else if (text[lineEnd] === '\n' || text[lineEnd] === '\r') {
    eolLen = 1;
  }

  return { lineStart, lineEnd, eolLen };
}

function collapseBlankLinesAtSite(text, sitePos, eol) {
  // Find contiguous blank lines immediately before and after `sitePos`.
  // `sitePos` is at the start of a line (after a standalone line removal).
  let blankStart = sitePos;
  let blankBefore = 0;
  while (blankStart > 0) {
    // Expect line ending right before `blankStart`
    let prevEolLen = 0;
    if (blankStart >= 2 && text[blankStart - 2] === '\r' && text[blankStart - 1] === '\n') {
      prevEolLen = 2;
    } else if (text[blankStart - 1] === '\n' || text[blankStart - 1] === '\r') {
      prevEolLen = 1;
    } else {
      break;
    }
    let prevLineStart = blankStart - prevEolLen;
    while (
      prevLineStart > 0 &&
      text[prevLineStart - 1] !== '\n' &&
      text[prevLineStart - 1] !== '\r'
    ) {
      prevLineStart--;
    }
    const lineContent = text.slice(prevLineStart, blankStart - prevEolLen);
    if (/^[ \t]*$/.test(lineContent)) {
      blankBefore++;
      blankStart = prevLineStart;
    } else {
      break;
    }
  }

  let blankEnd = sitePos;
  let blankAfter = 0;
  while (blankEnd < text.length) {
    let nextLineEnd = blankEnd;
    while (nextLineEnd < text.length && text[nextLineEnd] !== '\n' && text[nextLineEnd] !== '\r') {
      nextLineEnd++;
    }
    const lineContent = text.slice(blankEnd, nextLineEnd);
    if (!/^[ \t]*$/.test(lineContent)) break;

    let nextEolLen = 0;
    if (text[nextLineEnd] === '\r' && text[nextLineEnd + 1] === '\n') {
      nextEolLen = 2;
    } else if (text[nextLineEnd] === '\n' || text[nextLineEnd] === '\r') {
      nextEolLen = 1;
    } else {
      // Blank trailing whitespace at EOF
      if (blankAfter > 0 || blankBefore > 0) {
        blankEnd = nextLineEnd;
      }
      break;
    }
    blankAfter++;
    blankEnd = nextLineEnd + nextEolLen;
  }

  // If the removal reached byte 0, trim leading blank lines
  if (blankStart === 0 && blankEnd > 0) {
    return text.slice(blankEnd);
  }

  // Collapse 3+ consecutive blank lines at edit site to 2
  const totalBlankLines = blankBefore + blankAfter;
  if (totalBlankLines >= 3) {
    return text.slice(0, blankStart) + eol + eol + text.slice(blankEnd);
  }

  return text;
}

export function applyRemovals(source, commentsToRemove, lang, options = {}) {
  const { filePath = `file.${lang || 'txt'}`, ts = null, skipProof = false } = options;

  if (!Array.isArray(commentsToRemove) || commentsToRemove.length === 0) {
    return {
      ok: true,
      changed: false,
      output: source,
      removedCount: 0,
      proof: { ok: true, method: 'noop' },
    };
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';

  // Deduplicate and sort descending by effective pos (back-to-front safe splicing)
  const normalized = commentsToRemove
    .map((c) => {
      const effPos = c.jsxWrapperSpan ? c.jsxWrapperSpan.pos : c.pos;
      const effEnd = c.jsxWrapperSpan ? c.jsxWrapperSpan.end : c.end;
      return { comment: c, effPos, effEnd };
    })
    .sort((a, b) => b.effPos - a.effPos || b.effEnd - a.effEnd);

  // Drop exact duplicates or overlapping spans safely
  const nonOverlapping = [];
  let minStartSeen = Infinity;
  for (const item of normalized) {
    if (item.effEnd > minStartSeen) continue;
    nonOverlapping.push(item);
    minStartSeen = item.effPos;
  }

  let current = source;
  let removedCount = 0;

  for (const { comment, effPos, effEnd } of nonOverlapping) {
    if (effPos < 0 || effEnd > current.length || effPos >= effEnd) continue;

    const { lineStart, lineEnd, eolLen } = findLineBounds(current, effPos, effEnd);
    const beforeOnLine = current.slice(lineStart, effPos);
    const afterOnLine = current.slice(effEnd, lineEnd);

    const onlyWsBefore = /^[ \t]*$/.test(beforeOnLine);
    const onlyWsAfter = /^[ \t]*$/.test(afterOnLine);

    if (onlyWsBefore && onlyWsAfter) {
      // Case 1: Full-line standalone comment (single-line or multi-line block / JSX wrapper)
      const removeEnd = lineEnd + eolLen;
      current = current.slice(0, lineStart) + current.slice(removeEnd);
      current = collapseBlankLinesAtSite(current, lineStart, eol);
      removedCount++;
    } else if (!onlyWsBefore && onlyWsAfter) {
      // Case 2: Trailing inline comment
      // Trim horizontal whitespace immediately preceding the comment
      let trimStart = effPos;
      while (trimStart > lineStart && (current[trimStart - 1] === ' ' || current[trimStart - 1] === '\t')) {
        trimStart--;
      }
      // Guard against turning a trailing `\` (which was escaping whitespace) into a line continuation!
      const codeBefore = current.slice(lineStart, trimStart);
      if (trimStart < effPos && endsWithUnescapedBackslash(codeBefore)) {
        // Keep one space so `\` does not glue onto EOL
        current = current.slice(0, trimStart) + ' ' + current.slice(lineEnd);
      } else {
        current = current.slice(0, trimStart) + current.slice(lineEnd);
      }
      removedCount++;
    } else {
      // Case 3: Mid-expression / inline comment (code follows on the end line)
      let replacement = '';
      if (comment.jsxWrapperSpan) {
        replacement = '';
      } else if (isJsTsLang(lang) && comment.hasLineTerminator) {
        // Preserve ECMAScript §12.4/§12.9 ASI semantics when a multiline block comment had a line terminator
        replacement = eol;
      } else {
        const prevChar = effPos > 0 ? current[effPos - 1] : '';
        const nextChar = effEnd < current.length ? current[effEnd] : '';
        if (needsSpaceBetween(prevChar, nextChar, lang)) {
          replacement = ' ';
        }
      }
      current = current.slice(0, effPos) + replacement + current.slice(effEnd);
      removedCount++;
    }
  }

  if (skipProof) {
    return {
      ok: true,
      changed: current !== source,
      output: current,
      removedCount,
      proof: { ok: true, method: 'skipped' },
    };
  }

  const proof = verifySemanticEquivalence(source, current, { filePath, lang, ts });
  if (!proof.ok) {
    return {
      ok: false,
      error: 'EQUIVALENCE_PROOF_FAILED',
      changed: false,
      output: null,
      removedCount: 0,
      proof,
    };
  }

  return {
    ok: true,
    changed: current !== source,
    output: current,
    removedCount,
    proof,
  };
}
