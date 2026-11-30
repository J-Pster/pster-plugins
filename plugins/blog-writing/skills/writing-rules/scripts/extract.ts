import { readFileSync } from 'node:fs';
import type { Doc, Format, Lang, Role, Segment } from './types.ts';

/** Carousel fields that are not João's sentences (type, path, number, source, button). */
const NON_PROSE_KEYS = new Set(['kind', 'src', 'display', 'source', 'button', 'value', 'highlight', 'lang', 'topic']);

const PT_WORDS = new Set(['que', 'não', 'de', 'o', 'a', 'é', 'eu', 'pra', 'do', 'da', 'um', 'uma', 'com', 'no', 'na', 'meu', 'você']);
const EN_WORDS = new Set(['the', 'and', 'is', 'you', 'of', 'to', 'i', 'my', 'it', 'in', 'that', 'with', 'for', 'a']);

export function guessLang(text: string): Lang {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const pt = words.filter((w) => PT_WORDS.has(w)).length;
  const en = words.filter((w) => EN_WORDS.has(w)).length;
  return en > pt ? 'en' : 'pt';
}

function langFromPath(path: string): Lang | undefined {
  const p = path.replaceAll('\\', '/');
  if (/\/(en)\/|-en\.json$/.test(p)) return 'en';
  if (/\/(es)\/|-es\.json$/.test(p)) return 'es';
  if (/\/(pt)\/|-pt\.json$/.test(p)) return 'pt';
  return undefined;
}

/** Strips markdown syntax that is not prose: inline code, link targets, URLs, html, emphasis marks. */
export function plainText(line: string): string {
  return line
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- carousel ----------

function roleForKey(key: string, slideKind: string): Role {
  if (key === 'title') return 'title';
  if (key === 'items') return 'item';
  if (key === 'label' && slideKind !== 'stat') return 'item';
  return 'body';
}

function carouselSegments(spec: { lang: Lang; slides: Record<string, unknown>[] }): Segment[] {
  const out: Segment[] = [];
  const walk = (node: unknown, path: string, key: string, kind: string): void => {
    if (typeof node === 'string') {
      out.push({ text: node.replaceAll('**', ''), role: roleForKey(key, kind), lang: spec.lang, where: path, slideKind: kind });
    } else if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`, key, kind));
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (!NON_PROSE_KEYS.has(k)) walk(v, `${path}.${k}`, k, kind);
      }
    }
  };
  spec.slides.forEach((slide, i) => walk(slide, `slides[${i}]`, '', String(slide.kind)));
  return out;
}

// ---------- markdown ----------

interface Line {
  readonly n: number;
  readonly text: string;
}

/** Alt text and captions of a line (![alt](src), alt="...", <figcaption>), which plainText() drops. */
function altTexts(line: string): string[] {
  const found = [
    ...[...line.matchAll(/!\[([^\]]+)\]\([^)]*\)/g)].map((m) => m[1]),
    ...[...line.matchAll(/\balt="([^"]+)"/g)].map((m) => m[1]),
    ...[...line.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map((m) => m[1]),
  ];
  return found.map((t) => t.trim()).filter(Boolean);
}

/** Groups prose lines into paragraphs, headings and list items, skipping tables, quotes and imports. */
function proseSegments(lines: readonly Line[], fixedLang: Lang | undefined): Segment[] {
  const out: Segment[] = [];
  let para: Line[] = [];
  const flush = (): void => {
    if (para.length === 0) return;
    const text = plainText(para.map((l) => l.text).join(' '));
    if (text) out.push({ text, role: 'paragraph', lang: fixedLang ?? guessLang(text), where: `line ${para[0].n}` });
    para = [];
  };
  for (const line of lines) {
    const t = line.text.trim();
    for (const alt of altTexts(t)) out.push({ text: alt, role: 'alt', lang: fixedLang ?? guessLang(alt), where: `line ${line.n} (alt)` });
    if (t === '' || t === '---' || /^(\||>|import |export )/.test(t)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(t);
    const item = /^(?:[-*+]|\d+\.)\s+(.*)$/.exec(t);
    if (heading || item) {
      flush();
      const text = plainText((heading ?? item)![1]);
      if (text) out.push({ text, role: heading ? 'heading' : 'item', lang: fixedLang ?? guessLang(text), where: `line ${line.n}` });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

function postSegments(source: string, lang: Lang): Segment[] {
  const lines = source.split(/\r?\n/);
  const out: Segment[] = [];
  let i = 0;
  if (lines[0] === '---') {
    i = 1;
    for (; i < lines.length && lines[i] !== '---'; i++) {
      const field = /^(title|description):\s*["']?(.*?)["']?\s*$/.exec(lines[i]);
      if (field) out.push({ text: field[2], role: field[1] === 'title' ? 'title' : 'body', lang, where: `line ${i + 1} (${field[1]})` });
    }
    i++;
  }
  const body: Line[] = [];
  let inCode = false;
  for (; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      inCode = !inCode;
      body.push({ n: i + 1, text: '' });
      continue;
    }
    body.push({ n: i + 1, text: inCode ? '' : lines[i] });
  }
  return [...out, ...proseSegments(body, lang)];
}

/** Republish files keep each deliverable inside a fence; only the fenced text is linted, minus inner code blocks. */
function copySegments(source: string): Segment[] {
  const lines = source.split(/\r?\n/);
  const out: Segment[] = [];
  let outer: string | undefined;
  let innerCode = false;
  let block: Line[] = [];
  lines.forEach((raw, idx) => {
    const fence = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1];
    if (outer === undefined) {
      if (fence) {
        outer = fence;
        block = [];
      }
      return;
    }
    if (fence && fence[0] === outer[0] && fence.length >= outer.length && raw.trim() === fence) {
      const text = block.map((l) => l.text).join(' ');
      out.push(...proseSegments(block, text.trim() ? guessLang(text) : undefined));
      outer = undefined;
      innerCode = false;
      return;
    }
    if (fence) {
      innerCode = !innerCode;
      block.push({ n: idx + 1, text: '' });
      return;
    }
    block.push({ n: idx + 1, text: innerCode || LANGUAGE_LINK.test(raw) ? '' : raw });
  });
  return out;
}

/** A "Português: <url>" line of a first comment is a labeled link, not a sentence, so prose rules skip it. */
const LANGUAGE_LINK = /^\s*(?:Português|Portuguese|Inglês|English|Espanhol|Español|Spanish|PT|EN|ES)\s*:\s*https?:\/\/\S+\s*$/u;

export function formatOf(path: string, source: string): Format {
  if (path.endsWith('.json')) return 'carousel';
  if (path.endsWith('.txt')) return 'text';
  return source.startsWith('---') ? 'post' : 'copy';
}

export function parseDoc(path: string, source: string): Doc {
  const format = formatOf(path, source);
  if (format === 'carousel') {
    const spec = JSON.parse(source) as { lang: Lang; slides: Record<string, unknown>[] };
    return { path, format, lang: spec.lang, segments: carouselSegments(spec), raw: source };
  }
  if (format === 'post' || format === 'text') {
    const lang = langFromPath(path) ?? guessLang(source);
    return { path, format, lang, segments: postSegments(source, lang), raw: source };
  }
  const segments = copySegments(source);
  return { path, format, lang: langFromPath(path) ?? guessLang(source), segments, raw: source };
}

export function loadDoc(path: string): Doc {
  return parseDoc(path, readFileSync(path, 'utf8'));
}
