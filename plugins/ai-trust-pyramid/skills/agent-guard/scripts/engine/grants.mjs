// grants.mjs: decide whether the human granted a rule's action.
//
// A grant is the triple (source, window, phrase):
//   source  "typed" (the human's typed words, plus structured answers inside the window)
//           or "answer:<question regex>=<exact value>" (a structured answer to a matching question)
//   window  "last-message" | "session" | "ttl:<n>(m|h|d)" | "none"
//   phrase  list of regex strings, any one matches (typed source only)
// Matching is negation-aware: "do not commit" is not consent. The pool of words comes from
// ctx.grantPool(window) and ultimately from transcript.mjs, never from tool output.

export const DEFAULT_NEGATIONS = ['nao', 'não', 'nunca', 'sem', 'nem', "don't", 'dont', 'do not', 'never', 'no', 'not'];

/** @returns {{kind: 'last-message'|'session'|'none'} | {kind: 'ttl', ms: number}} */
export function parseWindow(value = 'last-message') {
  if (value === 'last-message' || value === 'session' || value === 'none') return { kind: value };
  const m = /^ttl:(\d+)(m|h|d)$/.exec(String(value));
  if (!m) throw new Error(`invalid grant window "${value}" (use last-message, session, none or ttl:<n>m|h|d)`);
  const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return { kind: 'ttl', ms: Number(m[1]) * unit };
}

/** @returns {{type: 'typed'} | {type: 'answer', question: string, value: string}} */
export function parseSource(value = 'typed') {
  if (value === 'typed') return { type: 'typed' };
  const m = /^answer:([\s\S]+)=([^=]+)$/.exec(String(value));
  if (!m) throw new Error(`invalid grant source "${value}" (use typed or answer:<question regex>=<exact value>)`);
  return { type: 'answer', question: m[1], value: m[2].trim() };
}

function negated(text, matchStart, negations) {
  const before = text.slice(Math.max(0, matchStart - 60), matchStart);
  const alt = negations.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?:^|[\\s,;:.!?(])(?:${alt})[,;:]?(?:\\s+[^\\s,;:.!?]+){0,2}\\s*$`, 'iu').test(before);
}

/**
 * Split a leading `^(?=[\s\S]*A)(?=[\s\S]*B)` pattern into its lookahead bodies. Such a pattern
 * matches at index 0 with zero width, so a negation check on the match position would see nothing
 * before it; the bodies are located (and negation-checked) on their own instead.
 * @returns {string[] | null}
 */
function lookaheadBodies(src) {
  if (!src.startsWith('^')) return null;
  const head = String.raw`(?=[\s\S]*`;
  const bodies = [];
  let i = 1;
  while (src.startsWith(head, i)) {
    let depth = 1;
    let j = i + head.length;
    for (; j < src.length && depth > 0; j += 1) {
      if (src[j] === '\\') j += 1;
      else if (src[j] === '(') depth += 1;
      else if (src[j] === ')') depth -= 1;
    }
    if (depth !== 0) return null;
    bodies.push(src.slice(i + head.length, j - 1));
    i = j;
  }
  return bodies.length > 0 ? bodies : null;
}

/** Is there an occurrence of `re` in text that no negation word precedes? */
function hasUnnegatedMatch(text, re, negations, negationAware) {
  for (const m of text.matchAll(re)) {
    if (!negationAware || !negated(text, m.index ?? 0, negations)) return true;
    if (m[0] === '') break;
  }
  return false;
}

/**
 * True when at least one phrase matches at a position that is not negated. Negation is judged on
 * the words before the matched text, whatever anchors the pattern uses (a `^(?=...)` pattern is
 * judged per lookahead body).
 * @param {string} text
 * @param {string[]} phrases regex sources
 * @param {{negationAware?: boolean, negations?: string[]}} [opts]
 */
export function phraseMatches(text, phrases, { negationAware = true, negations = DEFAULT_NEGATIONS } = {}) {
  for (const src of phrases) {
    if (!new RegExp(src, 'iu').test(text)) continue;
    const bodies = negationAware ? lookaheadBodies(src) : null;
    if (bodies) {
      if (bodies.every((b) => hasUnnegatedMatch(text, new RegExp(b, 'giu'), negations, true))) return true;
      continue;
    }
    if (hasUnnegatedMatch(text, new RegExp(src, 'giu'), negations, negationAware)) return true;
  }
  return false;
}

/**
 * @param {object|object[]|undefined} grant a grant or a list of alternatives (any satisfies)
 * @param {{grantPool: (win: object) => {texts: {text: string}[], answers: {question: string, value: string}[]}}} ctx
 * @returns {boolean}
 */
export function grantSatisfied(grant, ctx) {
  if (!grant) return false;
  if (Array.isArray(grant)) return grant.some((g) => grantSatisfied(g, ctx));
  const win = parseWindow(grant.window);
  if (win.kind === 'none') return false;
  const source = parseSource(grant.source);
  const pool = ctx.grantPool(win);
  if (source.type === 'answer') {
    const q = new RegExp(source.question, 'iu');
    return pool.answers.some((a) => a.value.trim() === source.value && q.test(a.question));
  }
  const phrases = grant.phrase ?? [];
  if (phrases.length === 0) return false;
  const opts = { negations: grant.negations ?? DEFAULT_NEGATIONS };
  const words = [...pool.texts.map((t) => t.text), ...pool.answers.map((a) => a.value)];
  return words.some((w) => phraseMatches(w, phrases, opts));
}
