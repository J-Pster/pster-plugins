import { createHash } from 'node:crypto';
import { buildLineStarts, getLineText, isJsTsLang } from './lexers.mjs';

export const TIER_KEEP = 'KEEP_DETERMINISTIC';
export const TIER_REMOVE = 'REMOVE_DETERMINISTIC';
export const TIER_AMBIGUOUS = 'AMBIGUOUS_RESIDUAL';

// --- Tokenization, Alias Canonicalization, Light Stemming ---

const ALIASES = new Map([
  ['ids', 'id'],
  ['idx', 'index'],
  ['num', 'number'],
  ['nums', 'number'],
  ['cnt', 'count'],
  ['len', 'length'],
  ['str', 'string'],
  ['strs', 'string'],
  ['arr', 'array'],
  ['obj', 'object'],
  ['fn', 'function'],
  ['func', 'function'],
  ['funcs', 'function'],
  ['cb', 'callback'],
  ['err', 'error'],
  ['errs', 'error'],
  ['exc', 'exception'],
  ['req', 'request'],
  ['reqs', 'request'],
  ['res', 'response'],
  ['resp', 'response'],
  ['ctx', 'context'],
  ['cfg', 'config'],
  ['conf', 'config'],
  ['config', 'configuration'],
  ['env', 'environment'],
  ['usr', 'user'],
  ['usrs', 'user'],
  ['org', 'organization'],
  ['orgs', 'organization'],
  ['auth', 'authentication'],
  ['val', 'value'],
  ['vals', 'value'],
  ['msg', 'message'],
  ['msgs', 'message'],
  ['btn', 'button'],
  ['nav', 'navigation'],
  ['el', 'element'],
  ['elem', 'element'],
  ['doc', 'document'],
  ['docs', 'document'],
  ['db', 'database'],
  ['tx', 'transaction'],
  ['txn', 'transaction'],
  ['repo', 'repository'],
  ['svc', 'service'],
  ['ctrl', 'controller'],
  ['mgr', 'manager'],
  ['dir', 'directory'],
  ['src', 'source'],
  ['dst', 'destination'],
  ['dest', 'destination'],
  ['tmp', 'temp'],
  ['prev', 'previous'],
  ['curr', 'current'],
  ['max', 'maximum'],
  ['min', 'minimum'],
  ['avg', 'average'],
  ['calc', 'calculate'],
  ['init', 'initialize'],
  ['fmt', 'format'],
  ['param', 'parameter'],
  ['params', 'parameter'],
  ['arg', 'argument'],
  ['args', 'argument'],
  ['prop', 'property'],
  ['props', 'property'],
  ['attr', 'attribute'],
  ['attrs', 'attribute'],
  ['opt', 'option'],
  ['opts', 'option'],
  ['spec', 'specification'],
  ['impl', 'implementation'],
  ['info', 'information'],
  ['addr', 'address'],
  ['pwd', 'password'],
  ['pass', 'password'],
  ['tok', 'token'],
  ['pkg', 'package'],
  ['lib', 'library'],
  ['mod', 'module'],
  ['util', 'utility'],
  ['utils', 'utility'],
  ['bool', 'boolean'],
  ['int', 'integer'],
  ['ret', 'return'],
  ['del', 'delete'],
  ['rem', 'remove'],
  ['ins', 'insert'],
  ['upd', 'update'],
  ['gen', 'generate'],
  ['proc', 'process'],
  ['sync', 'synchronize'],
  ['async', 'asynchronous'],
]);

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'for', 'in', 'on', 'at', 'by', 'from', 'with',
  'into', 'onto', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'this',
  'that', 'these', 'those', 'it', 'its', 'as', 'or', 'and', 'if', 'then',
  'else', 'all', 'any', 'each', 'every', 'new', 'current', 'given', 'specified',
  'corresponding', 'appropriate', 'following', 'below', 'above', 'here', 'we',
  'our', 'us', 'their', 'them', 'my', 'your', 'whether', 'using', 'via', 'per',
  'up', 'out', 'off', 'over', 'down', 'back', 'true', 'false', 'boolean',
  'string', 'number', 'void', 'object', 'array', 'promise', 'function',
]);

const BOILERPLATE_VERBS = new Set([
  'get', 'set', 'return', 'fetch', 'load', 'read', 'write', 'save', 'store',
  'create', 'make', 'build', 'initialize', 'check', 'verify', 'validate',
  'handle', 'process', 'update', 'delete', 'remove', 'add', 'append', 'push',
  'insert', 'find', 'lookup', 'search', 'compute', 'calculate', 'format',
  'parse', 'convert', 'transform', 'map', 'filter', 'sort', 'render',
  'display', 'show', 'log', 'print', 'emit', 'dispatch', 'send', 'call',
  'invoke', 'run', 'execute', 'start', 'stop', 'open', 'close', 'reset',
  'clear', 'increment', 'decrement', 'assign', 'define', 'declare', 'import',
  'export', 'throw', 'catch', 'wait', 'await', 'loop', 'iterate', 'apply',
  'ensure', 'obtain', 'retrieve', 'extract', 'construct', 'prepare', 'register',
  'resolve', 'normalize', 'serialize', 'deserialize', 'encode', 'decode',
]);

// Unconditional rationale/constraint words: signal "why/constraint" even if related words appear in code.
// Domain/technical nouns (e.g. "order", "cache", "retry", "timeout") are caught automatically by
// `novelTokens.length > 0` whenever they are NOT already present in the attached code identifiers!
const UNCONDITIONAL_RATIONALE_CUES = new Set([
  'because', 'since', 'why', 'otherwise', 'instead', 'avoid', 'avoids',
  'prevent', 'prevents', 'workaround', 'hack', 'quirk', 'bug', 'issue',
  'race', 'deadlock', 'must', 'should', 'cannot', 'cant', 'never', 'only',
  'unless', 'except', 'deprecated', 'invariant', 'rfc', 'safari', 'chrome',
  'firefox', 'webkit', 'ios', 'android', 'windows', 'linux', 'macos',
  'temporary', 'temporarily', 'intentionally', 'deliberately', 'important',
  'caveat', 'assumption', 'assumes', 'guarantees', 'guarantee', 'flaky',
  'upstream', 'downstream', 'breaking', 'backward', 'backwards', 'compat',
  'compatibility',
]);

const CAUSAL_NOTE_RE =
  /\b(?:because|since|otherwise|instead|workaround|race|quirk|safari|chrome|firefox|webkit|ios|android|windows|linux|aws|postgres|stripe|spec|required|prevents|avoids|ensures|must|cannot|only|breaks|fails|drops|needed|needed\s+for|due\s+to|in\s+order\s+to)\b/i;

export function lightStem(rawWord) {
  let w = rawWord.toLowerCase();
  if (ALIASES.has(w)) w = ALIASES.get(w);
  if (w.length <= 3) return w;

  if (w.endsWith('ies') && w.length > 4) {
    w = w.slice(0, -3) + 'y';
  } else if (w.endsWith('ating') && w.length > 6) {
    w = w.slice(0, -3) + 'e';
  } else if (w.endsWith('ting') && w.length > 6) {
    w = w.slice(0, -3);
  } else if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3);
    // e.g. saving -> save, validating -> validate, updating -> update
    if (/(?:at|iz|sav|updat|creat|delet|remov|pars|handl|stor|defin|declar|resolv|normaliz|serializ|encod|decod|invok|execut|comput|calculat|prepar|configur|initializ|generat|validat|iterat)$/.test(stem)) {
      w = stem + 'e';
    } else if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !/[lsz]$/.test(stem)) {
      w = stem.slice(0, -1);
    } else {
      w = stem;
    }
  } else if (w.endsWith('ation') && w.length > 7) {
    w = w.slice(0, -5) + 'ate';
  } else if (w.endsWith('ied') && w.length > 4) {
    w = w.slice(0, -3) + 'y';
  } else if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2);
    if (/(?:at|iz|sav|updat|creat|delet|remov|pars|handl|stor|defin|declar|resolv|normaliz|serializ|encod|decod|invok|execut|comput|calculat|prepar|configur|initializ|generat|validat|iterat|cach|merg|purg|chang|clos|mov|writ|releas|expos|enforc|reus|disabl|enabl)$/.test(stem)) {
      w = stem + 'e';
    } else {
      w = stem;
    }
  } else if (/(?:shes|ches|xes|zes|ses)$/.test(w) && w.length > 4) {
    w = w.slice(0, -2);
  } else if (w.endsWith('es') && w.length > 4 && /(?:at|iz|sav|updat|creat|delet|remov|pars|handl|stor|defin|declar|resolv|invok|execut|comput|calculat|prepar|generat|validat|iterat)es$/.test(w)) {
    w = w.slice(0, -1);
  } else if (w.endsWith('s') && w.length > 3 && !/(?:ss|us|is|os)$/.test(w)) {
    w = w.slice(0, -1);
  }

  if (ALIASES.has(w)) w = ALIASES.get(w);
  return w;
}

export function tokenizeSubwords(text) {
  if (!text) return [];
  const rawParts = String(text).split(/[^A-Za-z0-9]+/).filter(Boolean);
  const out = [];
  for (const part of rawParts) {
    // Split camelCase / PascalCase / digit boundaries: HTTPResponse2 -> HTTP, Response, 2
    const pieces = part
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-zA-Z])(\d)/g, '$1 $2')
      .replace(/(\d)([a-zA-Z])/g, '$1 $2')
      .split(' ');
    for (const p of pieces) {
      if (p) out.push(p.toLowerCase());
    }
  }
  return out;
}

function extractNumbers(text) {
  const matches = String(text || '').match(/\b\d+(?:\.\d+)?\b/g);
  return matches ? new Set(matches) : new Set();
}

function hasRationaleCue(text) {
  const rawWords = tokenizeSubwords(text);
  for (const w of rawWords) {
    if (UNCONDITIONAL_RATIONALE_CUES.has(w)) return true;
  }
  return false;
}

function analyzeRedundancy(commentText, codeText, extraCodeTokens = []) {
  const commentRawTokens = tokenizeSubwords(commentText);
  const codeRawTokens = [...tokenizeSubwords(codeText), ...extraCodeTokens.flatMap(tokenizeSubwords)];

  const codeStemSet = new Set();
  for (const w of codeRawTokens) {
    codeStemSet.add(w);
    codeStemSet.add(lightStem(w));
    if (ALIASES.has(w)) codeStemSet.add(ALIASES.get(w));
  }

  const commentContentStems = [];
  const novelTokens = [];
  let overlapCount = 0;
  let strongOverlapCount = 0; // overlap on non-boilerplate, non-stop tokens

  for (const w of commentRawTokens) {
    if (/^\d+$/.test(w)) continue;
    const stem = lightStem(w);
    if (STOP_WORDS.has(w) || STOP_WORDS.has(stem)) continue;

    commentContentStems.push(stem);
    const inCode = codeStemSet.has(w) || codeStemSet.has(stem);
    if (inCode) {
      overlapCount++;
      if (!BOILERPLATE_VERBS.has(stem) && !BOILERPLATE_VERBS.has(w)) {
        strongOverlapCount++;
      }
    } else if (!BOILERPLATE_VERBS.has(stem) && !BOILERPLATE_VERBS.has(w)) {
      if (!novelTokens.includes(stem)) {
        novelTokens.push(stem);
      }
    }
  }

  const cCoeff =
    commentContentStems.length === 0
      ? 0
      : Math.round((overlapCount / commentContentStems.length) * 1000) / 1000;

  // Check for novel numeric literals in comment not present in code
  const commentNums = extractNumbers(commentText);
  const codeNums = extractNumbers(codeText);
  const novelNumbers = [];
  for (const n of commentNums) {
    if (!codeNums.has(n)) novelNumbers.push(n);
  }

  return {
    commentContentStems,
    novelTokens,
    novelNumbers,
    overlapCount,
    strongOverlapCount,
    cCoeff,
    rationaleCue: hasRationaleCue(commentText),
  };
}

// --- Stable Content-Based IDs ---

function sanitizeAnchor(raw) {
  if (!raw) return 'top';
  const cleaned = String(raw).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (cleaned || 'top').slice(0, 40);
}

export function buildStableId(relFile, comment, seenCounts) {
  const normFile = String(relFile).replace(/\\/g, '/').replace(/^\.\//, '');
  const anchor = sanitizeAnchor(comment.attached?.identifier || comment.attached?.enclosingName || 'top');
  const normText = comment.text.replace(/\s+/g, ' ').trim();
  const sha8 = createHash('sha256').update(normText).digest('hex').slice(0, 8);
  const baseId = `${normFile}#${comment.kind}#${anchor}#${sha8}`;
  const count = (seenCounts.get(baseId) ?? 0) + 1;
  seenCounts.set(baseId, count);
  return count === 1 ? baseId : `${baseId}#${count}`;
}

// --- Tier 1: KEEP_DETERMINISTIC ---

const TOOL_DIRECTIVE_PATTERNS = [
  // Python encoding / file pragmas
  /\bcoding[:=]\s*[-\w.]+/i,
  /^\s*@(?:format|noflow|flow|generated)\b/,
  // ESLint
  /\beslint(?:-disable(?:-next-line|-line)?|-enable|-env)?\b/i,
  /^\s*(?:global|exported)\s+[A-Za-z_$]/,
  // TypeScript
  /@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^\/\s*<(?:reference|amd-module|amd-dependency)\b/,
  // Biome, Oxlint, Prettier, dprint
  /\bbiome-ignore\b/i,
  /\boxlint-(?:disable|enable)(?:-next-line|-line)?\b/i,
  /\bprettier-ignore(?:-(?:start|end|attribute))?\b/i,
  /\bdprint-ignore(?:-file|-start|-end)?\b/i,
  // Stylelint, PurgeCSS
  /\bstylelint-(?:disable|enable)(?:-next-line|-line)?\b/i,
  /\bpurgecss\s+(?:start|end)?\s*ignore\b/i,
  // Coverage
  /\b(?:istanbul|c8|v8)\s+ignore\b/i,
  /\bnode:coverage\s+(?:disable|enable|ignore)\b/i,
  // Bundlers, minifiers, sourcemaps
  /[@#]__PURE__\b/,
  /[@#]__NO_SIDE_EFFECTS__\b/,
  /\bwebpack(?:ChunkName|Mode|Prefetch|Preload|Include|Exclude|Ignore|Exports)\b/,
  /@vite-ignore\b/,
  /[#@]\s*source(?:Mapping)?URL=/,
  // SAST, Secrets, IaC, ShellCheck
  /\bNOSONAR\b/,
  /\bnosemgrep\b/i,
  /\bcodeql\b/i,
  /\blgtm\b/i,
  /\bgitleaks:allow\b/i,
  /\btrivy:ignore\b/i,
  /\bcheckov:skip\b/i,
  /\btfsec:ignore\b/i,
  /\bast-grep-ignore\b/i,
  /\btflint-ignore\b/i,
  /\bshellcheck\s+(?:disable|source|shell)=/i,
  // Python linters/typecheckers/formatters
  /\bnoqa\b/i,
  /\btype:\s*ignore\b/i,
  /\bpyright:\s*ignore\b/i,
  /\bmypy:/i,
  /\bpragma:\s*no\s+cover\b/i,
  /\bfmt:\s*(?:off|on|skip)\b/i,
  /\bisort:\s*(?:skip|off|on|split)\b/i,
  /\bpylint:\s*(?:disable|enable)=/i,
  /\bnosec\b/i,
  // Test / Framework / Behavior contract
  /@jest-environment\b/,
  /@vitest-environment\b/,
  /\[claim:[^\]]+\]/,
  /\bbehavior-contract-mutant\b/,
  /@jsx(?:ImportSource|Frag|Runtime)?\b/,
];

const LEGAL_PATTERNS = [
  /\bSPDX-License-Identifier:/i,
  /\bCopyright\s*(?:\(c\)|©|\d{4})/i,
  /@license\b/i,
  /@preserve\b/i,
  /\bLicensed\s+under\b/i,
  /\bAll\s+rights\s+reserved\b/i,
];

const SUBSTANTIVE_JSDOC_TAGS_RE =
  /(?:^|\s)@(?:deprecated|internal|public|beta|alpha|see|throws|exception|example|remarks|default|defaultValue|template|override|readonly|security|invariant|since|inheritDoc|typedef|callback)\b/;

const URL_RE = /https?:\/\/[^\s)]+/i;
const TICKET_OR_STD_REF_RE =
  /\b(?:[A-Z]{2,10}-\d+|CVE-\d{4}-\d{4,}|CWE-\d+|ASVS-[\d.]+|RFC\s*-?\s*\d{3,5})\b|\b(?:issue|pr|gh|bug)\s*#\d+\b/i;

const WARNING_MARKER_RE =
  /\b(?:INVARIANT|WARNING|CAUTION|DANGER|HACK|WORKAROUND|SECURITY|SAFETY|PERF|FIXME|BUG|XXX)\s*:/i;
const PROHIBITION_RE = /\b(?:DO\s+NOT|MUST\s+NOT|NEVER)\b/;
const TODO_STRUCTURED_RE = /\bTODO\s*\([^)]+\)\s*:?\s*\S+/i;
const NOTE_PREFIX_RE = /\bNOTE\s*:\s*(.+)/is;

function checkTier1Keep(comment, lang) {
  const { raw, text, kind, isShebang, attached } = comment;

  // K1_DIRECTIVE
  if (isShebang || raw.startsWith('#!')) {
    return { tier: TIER_KEEP, rule: 'K1_DIRECTIVE', reason: 'Shebang directive' };
  }
  if ((lang === 'sql' && (raw.startsWith('/*+') || raw.startsWith('/*!'))) ||
      ((lang === 'css' || lang === 'scss' || isJsTsLang(lang)) && raw.startsWith('/*!'))) {
    return { tier: TIER_KEEP, rule: 'K1_DIRECTIVE', reason: 'Preserved directive / hint comment' };
  }
  for (const pat of TOOL_DIRECTIVE_PATTERNS) {
    if (pat.test(text) || pat.test(raw)) {
      return { tier: TIER_KEEP, rule: 'K1_DIRECTIVE', reason: 'Tool or compiler directive' };
    }
  }

  // K2_LEGAL
  for (const pat of LEGAL_PATTERNS) {
    if (pat.test(text)) {
      return { tier: TIER_KEEP, rule: 'K2_LEGAL', reason: 'License or copyright notice' };
    }
  }

  // K3_JSDOC_SEMANTIC
  if ((kind === 'jsdoc' || kind === 'block') && SUBSTANTIVE_JSDOC_TAGS_RE.test(text)) {
    return { tier: TIER_KEEP, rule: 'K3_JSDOC_SEMANTIC', reason: 'Substantive JSDoc/TSDoc tag' };
  }

  // K4_RATIONALE_REF
  if (URL_RE.test(text)) {
    return { tier: TIER_KEEP, rule: 'K4_RATIONALE_REF', reason: 'Contains reference URL' };
  }
  if (TICKET_OR_STD_REF_RE.test(text)) {
    return { tier: TIER_KEEP, rule: 'K4_RATIONALE_REF', reason: 'Contains ticket/CVE/RFC/CWE/ASVS reference' };
  }

  // K5_WARNING_INVARIANT
  if (WARNING_MARKER_RE.test(text) || PROHIBITION_RE.test(text)) {
    return { tier: TIER_KEEP, rule: 'K5_WARNING_INVARIANT', reason: 'Explicit warning, invariant, or prohibition' };
  }

  // K6_TODO_STRUCTURED
  if (TODO_STRUCTURED_RE.test(text)) {
    return { tier: TIER_KEEP, rule: 'K6_TODO_STRUCTURED', reason: 'Structured TODO with ticket/owner' };
  }

  // K7_NOTE_SUBSTANTIVE
  const noteMatch = text.match(NOTE_PREFIX_RE);
  if (noteMatch) {
    const body = noteMatch[1].trim();
    const nonStopWords = tokenizeSubwords(body).filter(
      (w) => w.length > 1 && !STOP_WORDS.has(w) && !STOP_WORDS.has(lightStem(w))
    );
    if (nonStopWords.length >= 4 || CAUSAL_NOTE_RE.test(body)) {
      return { tier: TIER_KEEP, rule: 'K7_NOTE_SUBSTANTIVE', reason: 'Substantive NOTE rationale' };
    }
  }

  // K8_COMPLEX_CONTEXT (regex / bitwise / hex)
  if (attached?.nearRegexOrBitwise) {
    const words = tokenizeSubwords(text).filter((w) => /[a-z]/.test(w));
    if (words.length >= 2) {
      return { tier: TIER_KEEP, rule: 'K8_COMPLEX_CONTEXT', reason: 'Explains regex, bitwise, or hex expression' };
    }
  }

  return null;
}

// --- Tier 2: REMOVE_DETERMINISTIC ---

function extractInnerBody(raw, kind) {
  if (kind === 'line') return raw.startsWith('//') ? raw.slice(2) : raw;
  if (kind === 'hash') return raw.startsWith('#') ? raw.slice(1) : raw;
  if (kind === 'sql_line') return raw.startsWith('--') ? raw.slice(2) : raw;
  if (kind === 'html') {
    let b = raw;
    if (b.startsWith('<!--')) b = b.slice(4);
    if (b.endsWith('-->')) b = b.slice(0, -3);
    return b;
  }
  if (kind === 'jsdoc') {
    let b = raw;
    if (b.startsWith('/**')) b = b.slice(3);
    if (b.endsWith('*/')) b = b.slice(0, -2);
    return b;
  }
  if (kind === 'block' || kind === 'sql_block') {
    let b = raw;
    if (b.startsWith('/*')) b = b.slice(2);
    if (b.endsWith('*/')) b = b.slice(0, -2);
    return b;
  }
  return raw;
}

function checkEmptyOrBanner(comment) {
  const { raw, kind, text } = comment;
  const inner = extractInnerBody(raw, kind);
  const noWs = inner.replace(/\s+/g, '');

  // Empty comment: `//`, `/* */`, `/** */`
  if (noWs.length === 0 || text.trim().length === 0) {
    // Check if inner actually had decorative stars like `/* **** */`
    const bannerCharsOnly = /^[=*\-_~#+─━═╔╗╚╝║┌┐└┘│┼]+$/;
    if (noWs.length >= 4 && bannerCharsOnly.test(noWs)) {
      return { tier: TIER_REMOVE, rule: 'R2_BANNER', reason: 'Decorative ASCII or box-drawing banner' };
    }
    return { tier: TIER_REMOVE, rule: 'R1_EMPTY', reason: 'Empty or whitespace-only comment' };
  }

  // Pure decorative banner (4+ divider/box chars, zero alphanumerics)
  const bannerCharsOnly = /^[=*\-_~#+─━═╔╗╚╝║┌┐└┘│┼/\\]+$/;
  if (noWs.length >= 4 && bannerCharsOnly.test(noWs)) {
    return { tier: TIER_REMOVE, rule: 'R2_BANNER', reason: 'Decorative ASCII or box-drawing banner' };
  }

  // Short punctuation-only comment (e.g. `// ---`, `// ...`, `// !`)
  if (!/[A-Za-z0-9]/.test(text)) {
    return { tier: TIER_REMOVE, rule: 'R1_EMPTY', reason: 'Punctuation-only comment' };
  }

  return null;
}

const CLOSING_BRACE_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'try', 'catch', 'finally',
  'function', 'fn', 'func', 'method', 'class', 'interface', 'namespace',
  'module', 'block', 'loop', 'case', 'constructor', 'get', 'set', 'component',
  'service', 'controller', 'handler', 'hook', 'enum', 'struct', 'type',
]);

function checkClosingBrace(comment) {
  if (!comment.isTrailing) return null;
  const codeBefore = (comment.attached?.attachedCodeText || '').trim();
  const isClosingToken =
    /[}\])]\s*[;,]?\s*$/.test(codeBefore) ||
    /\b(?:fi|done|esac|end)\s*;?\s*$/.test(codeBefore);
  if (!isClosingToken) return null;

  const text = comment.text.trim();
  // `} // end`, `} // end if`, `} // end of function`, `} // end handleSubmit`
  const endMatch = text.match(/^end(?:\s+of)?(?:\s+([A-Za-z_$][\w$.]*))?(?:\s+([A-Za-z_$][\w$.]*))?$/i);
  if (endMatch) {
    const w1 = endMatch[1]?.toLowerCase();
    const w2 = endMatch[2];
    const enc = comment.attached?.enclosingName;
    if (!w1) {
      return { tier: TIER_REMOVE, rule: 'R3_CLOSING_BRACE', reason: 'Redundant closing-brace end comment' };
    }
    if (CLOSING_BRACE_KEYWORDS.has(w1)) {
      if (!w2 || !enc || w2.toLowerCase() === enc.toLowerCase()) {
        return { tier: TIER_REMOVE, rule: 'R3_CLOSING_BRACE', reason: 'Redundant closing-brace end comment' };
      }
    }
    if (enc && w1 === enc.toLowerCase() && !w2) {
      return { tier: TIER_REMOVE, rule: 'R3_CLOSING_BRACE', reason: 'Redundant closing-brace comment matching enclosing block' };
    }
  }

  // `} // handleSubmit` or `} // function handleSubmit` matching enclosing name
  const encName = comment.attached?.enclosingName;
  if (encName) {
    const cleaned = text.replace(/^(?:function|class|method|interface|if|for|while|switch)\s+/i, '').trim();
    if (cleaned.toLowerCase() === encName.toLowerCase()) {
      return { tier: TIER_REMOVE, rule: 'R3_CLOSING_BRACE', reason: 'Redundant closing-brace comment matching enclosing name' };
    }
  }

  return null;
}

const OBVIOUS_STRUCTURAL_HEADERS = new Set([
  'import', 'imports', 'export', 'exports',
  'helper', 'helpers', 'helper function', 'helper functions',
  'util', 'utils', 'utility', 'utilities', 'utility function', 'utility functions',
  'constant', 'constants', 'const', 'consts',
  'type', 'types', 'type definition', 'type definitions',
  'interface', 'interfaces', 'enum', 'enums', 'model', 'models', 'schema', 'schemas',
  'property', 'properties', 'field', 'fields', 'attribute', 'attributes',
  'variable', 'variables', 'local variable', 'local variables', 'state',
  'constructor', 'constructors',
  'method', 'methods', 'public method', 'public methods', 'private method', 'private methods',
  'protected method', 'protected methods', 'static method', 'static methods',
  'instance method', 'instance methods',
  'getter', 'getters', 'setter', 'setters', 'getters and setters', 'getters setters',
  'lifecycle', 'lifecycle method', 'lifecycle methods', 'lifecycle hook', 'lifecycle hooks',
  'hook', 'hooks', 'event handler', 'event handlers', 'handler', 'handlers',
  'callback', 'callbacks', 'listener', 'listeners',
  'route', 'routes', 'endpoint', 'endpoints', 'middleware', 'middlewares',
  'setup', 'teardown', 'cleanup', 'init', 'initialization',
  'config', 'configuration', 'styles', 'styling', 'render', 'rendering',
  'template', 'markup', 'main', 'entry point',
  'private', 'public', 'protected', 'internal',
  'dependency', 'dependencies', 'declaration', 'declarations', 'definition', 'definitions',
  'function', 'functions', 'class', 'classes', 'component', 'components',
  'directive', 'directives', 'pipe', 'pipes', 'service', 'services',
  'provider', 'providers', 'selector', 'selectors', 'action', 'actions',
  'reducer', 'reducers', 'effect', 'effects',
  'test', 'tests', 'unit test', 'unit tests', 'mock', 'mocks', 'fixture', 'fixtures',
]);

function checkObviousHeader(comment) {
  if (!comment.isStandaloneLine || comment.kind === 'jsdoc') return null;
  // Strip surrounding decorative divider chars and colons: `// --- Imports ---` -> `imports`
  const cleaned = comment.text
    .replace(/^[=*\-_~#─━═:\s]+/, '')
    .replace(/[=*\-_~#─━═:\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;
  const words = cleaned.split(/\s+/);
  if (words.length < 1 || words.length > 3) return null;
  const key = cleaned.toLowerCase().replace(/\//g, ' ');
  if (OBVIOUS_STRUCTURAL_HEADERS.has(key)) {
    return { tier: TIER_REMOVE, rule: 'R4_OBVIOUS_HEADER', reason: 'Obvious structural section header' };
  }
  return null;
}

// --- R5: Commented-Out Code (2-Stage Detector) ---

const PROSE_COMMON_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'this', 'that', 'these', 'those', 'we', 'you', 'they', 'should', 'would',
  'could', 'will', 'can', 'may', 'might', 'must', 'when', 'where', 'which',
  'who', 'what', 'why', 'how', 'because', 'since', 'while', 'although', 'though',
  'with', 'without', 'from', 'into', 'about', 'after', 'before', 'between',
  'through', 'during', 'above', 'below', 'under', 'over', 'again', 'only',
  'also', 'just', 'very', 'more', 'most', 'some', 'such', 'other', 'than',
  'then', 'there', 'their', 'here', 'note', 'please', 'make', 'sure', 'need',
  'needs', 'used', 'using', 'instead', 'otherwise', 'always', 'never',
]);

function failsCommentedCodePreFilter(text, kind) {
  if (kind === 'jsdoc') return true;
  if (!text || text.trim().length < 3) return true;
  if (/@example\b/i.test(text) || text.includes('```') || URL_RE.test(text)) return true;

  const trimmed = text.trim();
  // Reject bare single identifier or filename (`foo`, `user_id`, `config.json`)
  if (/^[A-Za-z_$][\w$.-]*$/.test(trimmed)) return true;
  // Reject bare `Label: words` prose like `Note: refactor`, `Reason: faster`
  if (/^[A-Za-z][A-Za-z0-9 _-]{0,24}:\s+[A-Za-z][A-Za-z0-9 ,._-]*$/.test(trimmed) && !/[;(){}=[\]<>]/.test(trimmed)) {
    return true;
  }
  // Reject bare slash-separated or dash-separated prose (`a / b`, `read / write`, `foo - bar`)
  if (/^[A-Za-z][A-Za-z0-9 ]*\s+[/-]\s+[A-Za-z][A-Za-z0-9 ]*$/.test(trimmed)) return true;

  // Reject clear English prose sentences lacking strong code syntax tokens
  const hasStrongSyntax = /[;{}]|=>|===|!==|==|!=|:=|\+=|-=|\*=|\(\s*[^)]*\)\s*[{;]?$|<\/?[a-zA-Z]/.test(trimmed);
  if (!hasStrongSyntax) {
    const words = trimmed.toLowerCase().match(/[a-z]+/g) || [];
    const proseHits = words.filter((w) => PROSE_COMMON_WORDS.has(w)).length;
    if (words.length >= 4 && proseHits >= 2) return true;
    // Plain words separated only by spaces and trailing period
    if (/^[A-Za-z][A-Za-z0-9 ,'"-]+\.?$/.test(trimmed)) return true;
  }

  return false;
}

function isTsCommentedCodeStage2A(ts, candidate) {
  if (!ts) return false;
  const trimmed = candidate.trim();
  if (!/[(){};=<>[\].]/.test(trimmed) && !/^(?:return|throw|break|continue|import|export)\b/.test(trimmed)) {
    return false;
  }

  let sf;
  try {
    sf = ts.createSourceFile('__probe__.tsx', trimmed, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  } catch {
    return false;
  }

  const diags = Array.isArray(sf.parseDiagnostics) ? sf.parseDiagnostics : [];
  if (diags.length > 0 || !sf.statements || sf.statements.length === 0) {
    return false;
  }

  let hasGenuineCodeStmt = false;

  for (const stmt of sf.statements) {
    const k = stmt.kind;
    if (k === ts.SyntaxKind.LabeledStatement) {
      // Reject bare JS labels like `Note: refactor` or `TODO: fix`
      const inner = stmt.statement;
      if (
        inner &&
        inner.kind === ts.SyntaxKind.ExpressionStatement &&
        (inner.expression.kind === ts.SyntaxKind.Identifier ||
          inner.expression.kind === ts.SyntaxKind.StringLiteral ||
          inner.expression.kind === ts.SyntaxKind.NumericLiteral)
      ) {
        return false;
      }
      // Even labeled non-trivial statements in comments are almost always `Step 1: ...` or `Foo: bar()` prose;
      // real commented code rarely uses JS labels.
      return false;
    }

    if (
      k === ts.SyntaxKind.VariableStatement ||
      k === ts.SyntaxKind.FunctionDeclaration ||
      k === ts.SyntaxKind.ClassDeclaration ||
      k === ts.SyntaxKind.InterfaceDeclaration ||
      k === ts.SyntaxKind.TypeAliasDeclaration ||
      k === ts.SyntaxKind.EnumDeclaration ||
      k === ts.SyntaxKind.ImportDeclaration ||
      k === ts.SyntaxKind.ExportDeclaration ||
      k === ts.SyntaxKind.ExportAssignment ||
      k === ts.SyntaxKind.IfStatement ||
      k === ts.SyntaxKind.ForStatement ||
      k === ts.SyntaxKind.ForInStatement ||
      k === ts.SyntaxKind.ForOfStatement ||
      k === ts.SyntaxKind.WhileStatement ||
      k === ts.SyntaxKind.DoStatement ||
      k === ts.SyntaxKind.SwitchStatement ||
      k === ts.SyntaxKind.TryStatement ||
      k === ts.SyntaxKind.ThrowStatement
    ) {
      hasGenuineCodeStmt = true;
      continue;
    }

    if (k === ts.SyntaxKind.ReturnStatement) {
      // Require either an expression with code tokens or semicolon
      if (stmt.expression || trimmed.endsWith(';')) {
        hasGenuineCodeStmt = true;
      }
      continue;
    }

    if (k === ts.SyntaxKind.ExpressionStatement) {
      const expr = stmt.expression;
      const ek = expr.kind;

      // Reject bare identifiers, bare literals, `a / b`, `foo - bar`, `config.json`
      if (
        ek === ts.SyntaxKind.Identifier ||
        ek === ts.SyntaxKind.StringLiteral ||
        ek === ts.SyntaxKind.NumericLiteral ||
        ek === ts.SyntaxKind.PropertyAccessExpression
      ) {
        continue;
      }
      if (ek === ts.SyntaxKind.BinaryExpression) {
        const op = expr.operatorToken?.kind;
        if (
          op === ts.SyntaxKind.EqualsToken ||
          op === ts.SyntaxKind.PlusEqualsToken ||
          op === ts.SyntaxKind.MinusEqualsToken ||
          op === ts.SyntaxKind.AsteriskEqualsToken ||
          op === ts.SyntaxKind.SlashEqualsToken ||
          op === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
          op === ts.SyntaxKind.BarBarEqualsToken ||
          op === ts.SyntaxKind.QuestionQuestionEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsEqualsToken
        ) {
          hasGenuineCodeStmt = true;
          continue;
        }
        // Reject `a / b` or `foo - bar`
        if (
          (op === ts.SyntaxKind.SlashToken || op === ts.SyntaxKind.MinusToken) &&
          expr.left?.kind === ts.SyntaxKind.Identifier &&
          expr.right?.kind === ts.SyntaxKind.Identifier
        ) {
          return false;
        }
        continue;
      }
      if (
        ek === ts.SyntaxKind.CallExpression ||
        ek === ts.SyntaxKind.NewExpression ||
        ek === ts.SyntaxKind.AwaitExpression ||
        ek === ts.SyntaxKind.ArrowFunction ||
        ek === ts.SyntaxKind.FunctionExpression ||
        ek === ts.SyntaxKind.PostfixUnaryExpression ||
        ek === ts.SyntaxKind.PrefixUnaryExpression ||
        ek === ts.SyntaxKind.DeleteExpression ||
        ek === ts.SyntaxKind.JsxElement ||
        ek === ts.SyntaxKind.JsxSelfClosingElement ||
        ek === ts.SyntaxKind.JsxFragment
      ) {
        hasGenuineCodeStmt = true;
        continue;
      }
    }
  }

  return hasGenuineCodeStmt;
}

function isCommentedCodeStage2B(candidate, lang) {
  const lines = candidate
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;

  let codeLineHits = 0;
  let firstLineHit = false;
  let lastLineHit = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    let hit = false;
    if (isJsTsLang(lang)) {
      if (
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var)\s+[A-Za-z_$][\w${},\s]*\s*[:=]/.test(line) ||
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b.*[({]/.test(line) ||
        /^(?:export\s+)?(?:abstract\s+)?(?:class|interface|type|enum)\s+[A-Za-z_$][\w$]*\s*[={<]/.test(line) ||
        /^import\s+(?:type\s+)?(?:[\w*{}\s,]+\s+from\s+)?['"][^'"]+['"];?$/.test(line) ||
        /^(?:if|for|while|switch|catch)\s*\([^)]*\)\s*\{?$/.test(line) ||
        /^(?:return|throw|await)\s+[^?]+;$/.test(line) ||
        /^(?:await\s+)?[A-Za-z_$][\w$.]*\s*\([^)]*\)\s*;?$/.test(line) ||
        /^[A-Za-z_$][\w$.[\]]*\s*(?:=|\+=|-=|\*=)\s*.+;$/.test(line) ||
        /^[}\])](?:\s*,\s*[\w.'"`[\]{}()\s]+)*[;,]?$/.test(line)
      ) {
        hit = true;
      }
    } else if (lang === 'py') {
      if (
        /^(?:async\s+)?def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->\s*[^:]+)?:\s*$/.test(line) ||
        /^class\s+[A-Za-z_]\w*(?:\([^)]*\))?:\s*$/.test(line) ||
        /^(?:from\s+[\w.]+\s+)?import\s+[\w.,\s*]+$/.test(line) ||
        /^(?:if|elif|while)\s+.+:\s*$/.test(line) ||
        /^for\s+[A-Za-z_][\w,\s]*\s+in\s+.+:\s*$/.test(line) ||
        /^(?:return|raise)\s+[\w.(\[\]{}'"0-9, +*/-]+$/.test(line) ||
        /^[A-Za-z_][\w.]*\s*\([^)]*\)\s*$/.test(line) ||
        /^[A-Za-z_][\w.[\]]*\s*(?:=|\+=|-=)\s*[\w.(\[\]{}'"0-9]/.test(line)
      ) {
        hit = true;
      }
    } else if (lang === 'sql') {
      if (
        /^(?:SELECT\s+.+\s+FROM\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|ALTER\s+TABLE\b|CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|INDEX|VIEW|FUNCTION)\b|DROP\s+(?:TABLE|INDEX|VIEW)\b|WHERE\s+[\w."]+\s*(?:=|!=|<>|IN\s*\(|IS\s+))/i.test(
          line
        )
      ) {
        hit = true;
      }
    } else if (lang === 'css' || lang === 'scss') {
      if (
        /^[a-z-]+\s*:\s*[^;{}]+;\s*$/i.test(line) ||
        /^(?:[.#@][a-zA-Z0-9_-]+|[a-z]+\.[a-zA-Z0-9_-]+)\s*\{/.test(line) ||
        /^\$[a-zA-Z0-9_-]+\s*:\s*[^;]+;\s*$/.test(line)
      ) {
        hit = true;
      }
    } else if (lang === 'html') {
      if (
        /^<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^>]*)?\/?>\s*$/.test(line) ||
        /^<[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^>]*)?>.*<\/[a-zA-Z][a-zA-Z0-9-]*>\s*$/.test(line)
      ) {
        hit = true;
      }
    } else if (lang === 'hcl') {
      if (
        /^(?:resource|data|variable|output|locals|module|provider)\s+(?:"[^"]+"\s*)+\{/.test(line) ||
        /^[a-z_][a-z0-9_]*\s*=\s*(?:"[^"]*"|\d+|true|false|\[|\{|var\.|local\.)/.test(line)
      ) {
        hit = true;
      }
    } else if (lang === 'sh') {
      if (
        /^(?:export\s+[A-Z_][A-Z0-9_]*=|local\s+[a-z_]\w*=|[A-Z_][A-Z0-9_]*=\S+|echo\s+|curl\s+|rm\s+-|mkdir\s+|chmod\s+|if\s+\[|for\s+\w+\s+in\s+|fi$|done$)/.test(
          line
        )
      ) {
        hit = true;
      }
    }
    if (hit) {
      codeLineHits++;
      if (idx === 0) firstLineHit = true;
      if (idx === lines.length - 1) lastLineHit = true;
    }
  }

  // Require strong majority of non-empty lines to look like code, with code on both boundary lines
  // (preventing adjacent prose comments from being swallowed into a multi-line code block).
  const hasNonDelimiterHit = lines.some((l) => !/^[}\])](?:\s*,\s*[\w.'"`[\]{}()\s]+)*[;,]?$/.test(l));
  return firstLineHit && lastLineHit && hasNonDelimiterHit && codeLineHits >= 1 && codeLineHits / lines.length >= 0.7;
}

function isCommentedCode(candidate, kind, lang, ts) {
  if (failsCommentedCodePreFilter(candidate, kind)) return false;
  if (isJsTsLang(lang) && ts) {
    if (isTsCommentedCodeStage2A(ts, candidate)) return true;
  }
  return isCommentedCodeStage2B(candidate, lang);
}

// --- R7: Redundant JSDoc in TS/TSX ---

const REDUNDANT_JSDOC_ALLOWED_TAGS = new Set(['param', 'arg', 'argument', 'returns', 'return', 'type']);

function checkRedundantJsdoc(comment, lang) {
  if (comment.kind !== 'jsdoc') return null;
  if (lang !== 'ts' && lang !== 'tsx') return null;

  const attached = comment.attached;
  const codeText = attached?.attachedCodeText || '';
  if (!codeText) return null;

  const extraCodeTokens = [
    attached.identifier || '',
    ...(attached.paramNames || []),
    attached.returnTypeText || '',
  ];

  const lines = comment.text.split(/\r?\n/);
  const summaryLines = [];
  const tags = [];
  let currentTag = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const tagMatch = line.match(/^@([A-Za-z0-9_-]+)(?:\s+(.*))?$/);
    if (tagMatch) {
      currentTag = { name: tagMatch[1].toLowerCase(), rest: (tagMatch[2] || '').trim() };
      tags.push(currentTag);
    } else if (currentTag) {
      if (line) currentTag.rest = `${currentTag.rest} ${line}`.trim();
    } else if (line) {
      summaryLines.push(line);
    }
  }

  // If ANY unknown/semantic tag is present, not redundant
  for (const tag of tags) {
    if (!REDUNDANT_JSDOC_ALLOWED_TAGS.has(tag.name)) return null;
  }

  // Check summary
  const summary = summaryLines.join(' ').trim();
  if (summary) {
    if (summary.includes('?')) return null;
    const res = analyzeRedundancy(summary, codeText, extraCodeTokens);
    if (res.rationaleCue || res.novelTokens.length > 0 || res.novelNumbers.length > 0) {
      return null;
    }
  }

  // Check each tag
  for (const tag of tags) {
    let rest = tag.rest;
    // Strip optional JSDoc `{Type}` annotation
    rest = rest.replace(/^\{[^}]*\}\s*/, '').trim();

    if (tag.name === 'type') {
      // `@type {Foo}` in TS is pure type duplication if no extra rationale text
      const afterType = rest.replace(/^[A-Za-z_$][\w$.<>[\]|&\s]*$/, '').trim();
      if (afterType) {
        const res = analyzeRedundancy(afterType, codeText, extraCodeTokens);
        if (res.rationaleCue || res.novelTokens.length > 0 || res.novelNumbers.length > 0) return null;
      }
      continue;
    }

    if (tag.name === 'param' || tag.name === 'arg' || tag.name === 'argument') {
      // Strip param name (optionally `[param]` or `[param=default]`)
      const pMatch = rest.match(/^(\[?[A-Za-z_$][\w$.]*(?:=[^\]]*)?\]?)(?:\s*[-:]?\s*(.*))?$/);
      const paramNameRaw = pMatch ? pMatch[1].replace(/^\[|\]$/g, '').split('=')[0] : '';
      const desc = pMatch ? (pMatch[2] || '').trim() : rest;
      if (desc) {
        if (desc.includes('?')) return null;
        const res = analyzeRedundancy(desc, `${codeText} ${paramNameRaw}`, extraCodeTokens);
        if (res.rationaleCue || res.novelTokens.length > 0 || res.novelNumbers.length > 0) {
          return null;
        }
      }
      continue;
    }

    if (tag.name === 'returns' || tag.name === 'return') {
      const desc = rest.replace(/^[-:]\s*/, '').trim();
      if (desc) {
        if (desc.includes('?')) return null;
        const res = analyzeRedundancy(desc, codeText, extraCodeTokens);
        if (res.rationaleCue || res.novelTokens.length > 0 || res.novelNumbers.length > 0) {
          return null;
        }
      }
    }
  }

  return {
    tier: TIER_REMOVE,
    rule: 'R7_REDUNDANT_JSDOC',
    reason: 'Redundant JSDoc restating TypeScript signature with zero novel tokens',
  };
}

// --- R8: Step Narration ---

const STEP_PREFIX_RE = /^(?:step\s+\d+\s*[:.)-]\s*|\d+\s*[.)]\s+)/i;

function checkStepNarration(comment) {
  if (comment.kind === 'jsdoc') return null;
  const text = comment.text.trim();
  if (!STEP_PREFIX_RE.test(text)) return null;

  const stripped = text.replace(STEP_PREFIX_RE, '').trim();
  if (!stripped || stripped.includes('?')) return null;

  const codeText = comment.attached?.attachedCodeText || '';
  if (!codeText) return null;

  const extraCodeTokens = [
    comment.attached?.identifier || '',
    ...(comment.attached?.paramNames || []),
  ];
  const res = analyzeRedundancy(stripped, codeText, extraCodeTokens);
  if (
    !res.rationaleCue &&
    res.novelTokens.length === 0 &&
    res.novelNumbers.length === 0 &&
    res.overlapCount >= 1
  ) {
    return {
      tier: TIER_REMOVE,
      rule: 'R8_STEP_NARRATION',
      reason: 'Step-numbered narration with zero novel tokens over attached code',
    };
  }
  return null;
}

// --- R6: Redundant Narration ---

function checkRedundantNarration(comment, analysis) {
  if (comment.kind === 'jsdoc') return null;
  const text = comment.text.trim();
  if (!text || text.includes('?')) return null;
  // Never auto-remove multi-sentence or long prose paragraphs
  const words = text.split(/\s+/);
  if (words.length > 14) return null;

  const codeText = comment.attached?.attachedCodeText || '';
  if (!codeText) return null;

  if (
    !analysis.rationaleCue &&
    analysis.novelTokens.length === 0 &&
    analysis.novelNumbers.length === 0 &&
    analysis.commentContentStems.length >= 1 &&
    analysis.strongOverlapCount >= 1
  ) {
    return {
      tier: TIER_REMOVE,
      rule: 'R6_REDUNDANT_NARRATION',
      reason: 'Redundant narration restating code identifiers with zero novel tokens',
    };
  }

  return null;
}

// --- Context Snippet for Tier 3 Residual Workers ---

function buildContextSnippet(source, lineStarts, startLine, endLine) {
  const from = Math.max(1, startLine - 3);
  const to = Math.min(lineStarts.length, endLine + 5);
  const out = [];
  for (let l = from; l <= to; l++) {
    const marker = l >= startLine && l <= endLine ? '>' : ' ';
    out.push(`${marker}${String(l).padStart(4, ' ')} | ${getLineText(source, lineStarts, l)}`);
  }
  return out.join('\n');
}

// --- Contiguous Single-Line Commented-Code Block Detection ---

function detectContiguousCommentedCodeIndices(comments, source, lineStarts, lang, ts, tier1Set) {
  const codeBlockIndices = new Set();
  const singleLineKinds = new Set(['line', 'hash', 'sql_line']);

  let i = 0;
  while (i < comments.length) {
    const c = comments[i];
    if (!c.isStandaloneLine || !singleLineKinds.has(c.kind) || tier1Set.has(i)) {
      i++;
      continue;
    }

    const baseIndent = getLineText(source, lineStarts, c.line).match(/^[ \t]*/)[0];
    const group = [i];
    let j = i + 1;
    while (j < comments.length) {
      const prev = comments[group[group.length - 1]];
      const next = comments[j];
      if (
        !next.isStandaloneLine ||
        next.kind !== c.kind ||
        next.line !== prev.endLine + 1 ||
        tier1Set.has(j)
      ) {
        break;
      }
      const nextIndent = getLineText(source, lineStarts, next.line).match(/^[ \t]*/)[0];
      if (nextIndent !== baseIndent) break;
      group.push(j);
      j++;
    }

    if (group.length >= 2) {
      // Try full group first, then shrink leading/trailing prose lines if needed
      let matched = false;
      for (let start = 0; start < group.length && !matched; start++) {
        for (let end = group.length; end - start >= 2 && !matched; end--) {
          const slice = group.slice(start, end);
          // Skip slices whose first line is clearly prose or blank
          const firstText = comments[slice[0]].text.trim();
          const lastText = comments[slice[slice.length - 1]].text.trim();
          if (!firstText || !lastText) continue;
          const joined = slice.map((idx) => comments[idx].text).join('\n');
          if (isCommentedCode(joined, c.kind, lang, ts)) {
            for (const idx of slice) codeBlockIndices.add(idx);
            matched = true;
          }
        }
      }
    }

    i = j;
  }

  return codeBlockIndices;
}

// --- Main Entry Point ---

export function classifyFileComments({ relFile, source, lang, comments, ts = null }) {
  const lineStarts = buildLineStarts(source);
  const seenIds = new Map();

  // Pass 1: Pre-compute Tier 1 KEEP so contiguous R5 blocks never swallow Tier 1 comments
  const tier1Results = new Array(comments.length).fill(null);
  const tier1Set = new Set();
  for (let i = 0; i < comments.length; i++) {
    const k = checkTier1Keep(comments[i], lang);
    if (k) {
      tier1Results[i] = k;
      tier1Set.add(i);
    }
  }

  // Pass 2: Group contiguous single-line commented-out code blocks
  const groupedCodeIndices = detectContiguousCommentedCodeIndices(
    comments,
    source,
    lineStarts,
    lang,
    ts,
    tier1Set
  );

  // Pass 3: Strict priority classification
  return comments.map((comment, idx) => {
    const id = buildStableId(relFile, comment, seenIds);
    const extraCodeTokens = [
      comment.attached?.identifier || '',
      ...(comment.attached?.paramNames || []),
      comment.attached?.returnTypeText || '',
    ];
    const analysis = analyzeRedundancy(
      comment.text,
      comment.attached?.attachedCodeText || '',
      extraCodeTokens
    );

    let verdict = tier1Results[idx];

    if (!verdict) {
      verdict =
        checkEmptyOrBanner(comment) ||
        checkClosingBrace(comment) ||
        checkObviousHeader(comment) ||
        (groupedCodeIndices.has(idx)
          ? { tier: TIER_REMOVE, rule: 'R5_COMMENTED_CODE', reason: 'Contiguous commented-out code block' }
          : null) ||
        (isCommentedCode(comment.text, comment.kind, lang, ts)
          ? { tier: TIER_REMOVE, rule: 'R5_COMMENTED_CODE', reason: 'Commented-out code' }
          : null) ||
        checkRedundantJsdoc(comment, lang) ||
        checkStepNarration(comment) ||
        checkRedundantNarration(comment, analysis);
    }

    if (!verdict) {
      verdict = {
        tier: TIER_AMBIGUOUS,
        rule: 'RESIDUAL',
        reason: 'Requires bounded human/agent adjudication',
      };
    }

    const record = {
      id,
      file: String(relFile).replace(/\\/g, '/'),
      lang,
      tier: verdict.tier,
      rule: verdict.rule,
      reason: verdict.reason,
      pos: comment.pos,
      end: comment.end,
      line: comment.line,
      col: comment.col,
      endLine: comment.endLine,
      endCol: comment.endCol,
      kind: comment.kind,
      raw: comment.raw,
      text: comment.text,
      hasLineTerminator: comment.hasLineTerminator,
      isStandaloneLine: comment.isStandaloneLine,
      isTrailing: comment.isTrailing,
      isMidLine: comment.isMidLine,
      isShebang: comment.isShebang,
      jsxWrapperSpan: comment.jsxWrapperSpan,
      cCoeff: analysis.cCoeff,
      novelTokens: analysis.novelTokens,
      attached: comment.attached,
    };

    if (verdict.tier === TIER_AMBIGUOUS) {
      record.contextSnippet = buildContextSnippet(source, lineStarts, comment.line, comment.endLine);
    }

    return record;
  });
}
