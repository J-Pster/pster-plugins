// Lint behavior beyond the catalog examples (catalog.test.ts runs those): known false positives,
// the voice rule, and the shrink-only baseline. Run: node --test *.test.ts (from this folder)
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { applyBaseline, writeShrunkBaseline } from './baseline.ts';
import { parseDoc } from './extract.ts';
import { lintDoc } from './lint.ts';
import type { Finding } from './types.ts';

type Slide = Record<string, unknown>;

function carousel(lang: 'pt' | 'en', slides: Slide[]): Finding[] {
  return lintDoc(parseDoc(`deck-${lang}.json`, JSON.stringify({ lang, slides })));
}

function post(body: string, lang: 'pt' | 'en' = 'pt'): string[] {
  const md = `---\ntitle: "Um post"\ndescription: "Eu escrevi."\n---\n\n${body}\n`;
  return lintDoc(parseDoc(`src/content/blog/${lang}/x.md`, md)).map((f) => f.rule);
}

function copy(text: string): string[] {
  return lintDoc(parseDoc('republish/x/linkedin.md', `## Post\n\n\`\`\`\n${text}\n\`\`\`\n`)).map((f) => f.rule);
}

describe('known false positives', () => {
  it("quoted text is a citation, not João's voice", () => {
    assert.deepEqual(post('Eu duvido que você ache aqui o "no cenário atual" de sempre.'), []);
  });
  it('", quando" is not a trailing gerund', () => {
    assert.ok(!lintDoc(parseDoc('src/content/blog/pt/x.md', '---\ntitle: "x"\n---\n\nEu travei, quando a IA errou.\n')).some((f) => f.rule === 'gerund-tail'));
  });
  it('a colon before a list and inside code passes', () => {
    assert.deepEqual(post('Eu uso isto:\n\n- Postgres\n- Redis\n\n```\nkey: value\n```'), []);
  });
  it('cover and summary slides may have a topic title', () => {
    const rules = carousel('pt', [{ kind: 'summary', title: 'O que eu estudaria se começasse hoje', items: ['Postgres'] }]).map((f) => f.rule);
    assert.ok(!rules.includes('title-topic'));
  });
  it('copy reads only what is inside the fences', () => {
    assert.deepEqual(lintDoc(parseDoc('republish/x/short-posts.md', '## Título: com dois-pontos; e ponto e vírgula\n\n```\nEu migrei.\n```\n')), []);
  });
});

describe('plain text (.txt)', () => {
  it('lints the whole file as prose, skipping fenced code', () => {
    const text = 'Oi, Ana.\n\nEu revisei o contrato; achei dois erros.\n\n```\na; b\n```\n';
    const rules = lintDoc(parseDoc('notes/email.txt', text)).map((f) => f.rule);
    assert.deepEqual(rules, ['semicolon']);
  });
  it('short-text rules run on .txt too', () => {
    assert.ok(lintDoc(parseDoc('a.txt', 'Aprendi três coisas migrando o banco.')).some((f) => f.rule === 'count-announcement'));
  });
  it('a .txt file is the text format', () => {
    assert.equal(parseDoc('a.txt', 'Eu escrevi.').format, 'text');
  });
});

describe('voice', () => {
  it('an impersonal carousel fails the first-person check', () => {
    const slides = Array.from({ length: 6 }, (_, i) => ({ kind: 'point', title: `A IA gera código rápido no caso ${i}`, body: 'O código gerado precisa de revisão porque a ferramenta erra em detalhes de segurança e de modelagem de dados.' }));
    assert.ok(carousel('pt', slides).some((f) => f.rule === 'voice-first-person'));
  });
});

describe('baseline', () => {
  const finding: Finding = { rule: 'semicolon', severity: 'error', where: 'line 1', quote: ';', message: '', fix: '' };
  it('tolerates only the frozen count and fails the excess', () => {
    const { fresh, frozen } = applyBaseline('a.md', [finding, finding], { 'a.md|semicolon|;': 1 });
    assert.equal(frozen, 1);
    assert.equal(fresh.length, 1);
  });
  it('refuses to grow', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'prose-lint-')), 'baseline.json');
    writeFileSync(path, JSON.stringify({ 'a.md|semicolon|;': 1 }));
    assert.throws(() => writeShrunkBaseline({ 'a.md|semicolon|;': 2 }, path), /only shrinks/);
    assert.throws(() => writeShrunkBaseline({ 'b.md|semicolon|;': 1 }, path), /only shrinks/);
    assert.doesNotThrow(() => writeShrunkBaseline({}, path));
  });
});
