// transcript.mjs: read grants from the session transcript (JSONL). The human is the only source.
//
// Normalized entries:
//   {kind: 'typed',  text, timestamp}                         a message the human typed
//   {kind: 'answer', answers: [{question, value}], timestamp} a structured answer (AskUserQuestion)
// Dropped: sidechain (subagent) entries, meta entries, compaction summaries, system reminders,
// task notifications, CI events, local-command caveats, session-continuation summaries, and any
// tool result that is not the answer to an AskUserQuestion call (see references/grant-system.md).

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export const MB = 1024 * 1024;
export const TAIL_STEPS = [4 * MB, 32 * MB, Infinity];
export const ASK_TOOL = 'AskUserQuestion';

/** User-role messages the harness writes itself. Extend per project with ignoreUserMessagePrefixes. */
export const MACHINE_PREFIXES = [
  '<task-notification',
  '[SYSTEM NOTIFICATION',
  '<side-sessions-event',
  '<ci-monitor-event',
  '<local-command-',
  'Caveat:',
  'This session is being continued',
];

/**
 * Remove machine blocks, keep slash commands as text. Returns '' for machine-generated messages.
 * @param {string} text
 * @param {string[]} [extraPrefixes]
 */
export function cleanUserText(text, extraPrefixes = []) {
  let t = String(text ?? '');
  t = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '');
  t = t.replace(/<command-message>[\s\S]*?<\/command-message>/g, '');
  t = t.replace(/<command-name>([\s\S]*?)<\/command-name>/g, ' $1 ');
  t = t.replace(/<command-args>([\s\S]*?)<\/command-args>/g, ' $1 ');
  t = t.trim();
  if (!t) return '';
  for (const prefix of [...MACHINE_PREFIXES, ...extraPrefixes]) if (t.startsWith(prefix)) return '';
  return t;
}

function contentBlocks(entry) {
  const c = entry?.message?.content;
  return Array.isArray(c) ? c : [];
}

function entryText(entry) {
  const c = entry?.message?.content;
  if (typeof c === 'string') return c;
  return contentBlocks(entry)
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function answersOf(entry) {
  const raw = entry?.toolUseResult?.answers;
  const out = [];
  const push = (question, value) => {
    if (typeof value === 'string') out.push({ question: String(question ?? ''), value });
    else if (Array.isArray(value)) for (const v of value) if (typeof v === 'string') out.push({ question: String(question ?? ''), value: v });
  };
  if (Array.isArray(raw)) for (const a of raw) push(a?.question, a?.answer ?? a?.value);
  else if (raw && typeof raw === 'object') for (const [q, v] of Object.entries(raw)) push(q, v);
  return out;
}

/** Parse JSONL text; bad lines are skipped. Only lines that can matter are parsed. */
export function parseLines(text) {
  const entries = [];
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    const isUser = /"type"\s*:\s*"user"/.test(line);
    const isAsk = line.includes(ASK_TOOL) && /"type"\s*:\s*"assistant"/.test(line);
    if (!isUser && !isAsk) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      /* partial or corrupt line: skip */
    }
  }
  return entries;
}

/**
 * @param {object[]} rawEntries parsed JSONL objects in file order
 * @param {{extraPrefixes?: string[]}} [opts]
 * @returns {({kind: 'typed', text: string, timestamp: number|null} | {kind: 'answer', answers: object[], timestamp: number|null})[]}
 */
export function normalizeEntries(rawEntries, { extraPrefixes = [] } = {}) {
  const askIds = new Set();
  for (const e of rawEntries) {
    if (e?.type !== 'assistant' || e.isSidechain) continue;
    for (const b of contentBlocks(e)) if (b?.type === 'tool_use' && b.name === ASK_TOOL && b.id) askIds.add(b.id);
  }
  const out = [];
  for (const e of rawEntries) {
    if (e?.type !== 'user' || e.isSidechain || e.isMeta || e.isCompactSummary) continue;
    const ts = typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN;
    const timestamp = Number.isFinite(ts) ? ts : null;
    const results = contentBlocks(e).filter((b) => b?.type === 'tool_result');
    if (results.length > 0 || e.toolUseResult !== undefined) {
      const fromAsk = results.some((b) => askIds.has(b.tool_use_id));
      const answers = fromAsk ? answersOf(e) : [];
      if (answers.length > 0) out.push({ kind: 'answer', answers, timestamp });
      continue; // a tool result is never a typed message
    }
    const text = cleanUserText(entryText(e), extraPrefixes);
    if (text) out.push({ kind: 'typed', text, timestamp });
  }
  return out;
}

/** Last `maxBytes` of a file as text, starting at a line boundary. */
export function readTail(path, maxBytes) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const start = maxBytes === Infinity ? 0 : Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    let off = 0;
    while (off < buf.length) {
      const n = readSync(fd, buf, off, buf.length - off, start + off);
      if (n === 0) break;
      off += n;
    }
    let text = buf.subarray(0, off).toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl === -1 ? '' : text.slice(nl + 1);
    }
    return { text, whole: start === 0 };
  } finally {
    closeSync(fd);
  }
}

/** Read a whole file as text in chunks (keeps memory flat for very large transcripts). */
function readWhole(path) {
  const fd = openSync(path, 'r');
  try {
    const decoder = new StringDecoder('utf8');
    const buf = Buffer.alloc(8 * MB);
    let text = '';
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      text += decoder.write(buf.subarray(0, n));
    }
    return text + decoder.end();
  } finally {
    closeSync(fd);
  }
}

/**
 * The latest typed message plus the structured answers given after it. The window expires the
 * moment the human types again. Reads the tail progressively (4 MB, 32 MB, whole file) until a
 * typed message is found, so a long session cannot lose the message.
 * @returns {{found: boolean, typed: string, timestamp: number|null, answers: {question: string, value: string, timestamp: number|null}[]}}
 */
export function latestUserWindow(path, { extraPrefixes = [] } = {}) {
  for (const size of TAIL_STEPS) {
    const { text, whole } = readTail(path, size);
    const entries = normalizeEntries(parseLines(text), { extraPrefixes });
    let idx = -1;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].kind === 'typed') {
        idx = i;
        break;
      }
    }
    if (idx >= 0 || whole) {
      const answers = [];
      for (const e of entries.slice(idx + 1)) {
        if (e.kind === 'answer') for (const a of e.answers) answers.push({ ...a, timestamp: e.timestamp });
      }
      return idx >= 0
        ? { found: true, typed: entries[idx].text, timestamp: entries[idx].timestamp, answers }
        : { found: false, typed: '', timestamp: null, answers };
    }
  }
  return { found: false, typed: '', timestamp: null, answers: [] };
}

/** Every typed message and answer of the whole session, in order. */
export function sessionHistory(path, { extraPrefixes = [] } = {}) {
  const entries = normalizeEntries(parseLines(readWhole(path)), { extraPrefixes });
  const texts = [];
  const answers = [];
  for (const e of entries) {
    if (e.kind === 'typed') texts.push({ text: e.text, timestamp: e.timestamp });
    else for (const a of e.answers) answers.push({ ...a, timestamp: e.timestamp });
  }
  return { texts, answers };
}

/**
 * Typed messages and answers whose timestamp is within ttlMs of nowMs (16 MB tail). An entry
 * without a usable timestamp never counts: no evidence of recency means no grant.
 */
export function recentHistory(path, ttlMs, nowMs, { extraPrefixes = [] } = {}) {
  const { text } = readTail(path, 16 * MB);
  const entries = normalizeEntries(parseLines(text), { extraPrefixes });
  const fresh = (ts) => ts !== null && nowMs - ts <= ttlMs && ts <= nowMs + 60_000;
  const texts = [];
  const answers = [];
  for (const e of entries) {
    if (!fresh(e.timestamp)) continue;
    if (e.kind === 'typed') texts.push({ text: e.text, timestamp: e.timestamp });
    else for (const a of e.answers) answers.push({ ...a, timestamp: e.timestamp });
  }
  return { texts, answers };
}

/** Model of the most recent main-thread assistant message, or ''. */
export function lastAssistantModel(path) {
  for (const size of [2 * MB, 16 * MB]) {
    const { text } = readTail(path, size);
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (!line.includes('"model"') || !/"type"\s*:\s*"assistant"/.test(line)) continue;
      try {
        const e = JSON.parse(line);
        const model = e?.message?.model;
        if (!e.isSidechain && typeof model === 'string' && model && !model.startsWith('<')) return model;
      } catch {
        /* skip */
      }
    }
  }
  return '';
}
