// The catalog is the contract: every lint rule, judge check and research heading belongs to one
// catalog rule, every lint rule fails on its bad examples and passes on its good ones, language
// scopes agree with the lint, and RULES.md matches the catalog. Run: node --test *.test.ts (from this folder)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { CATALOG, CHECKS, type CatalogRule, type Case, type CheckId } from './catalog.ts';
import { parseDoc } from './extract.ts';
import { lintDoc } from './lint.ts';
import { RESEARCH_MD, RULES_MD } from './paths.ts';
import { renderRules } from './rules-md.ts';
import { DOC_RULES, RULES } from './rules.ts';
import type { Finding } from './types.ts';

function carousel(lang: string, slides: Record<string, unknown>[]): Finding[] {
  return lintDoc(parseDoc(`deck-${lang}.json`, JSON.stringify({ lang, slides })));
}

/** Runs one example where it would appear in real text and returns the ids of the rules it broke. */
function lintCase(text: string, example: Case): string[] {
  const lang = example.lang ?? 'pt';
  const filler = lang === 'en' ? 'I measured it at my startup.' : 'Eu medi isso na minha startup.';
  const findings = ((): Finding[] => {
    switch (example.where) {
      case 'post':
        return lintDoc(parseDoc(`src/content/blog/${lang}/x.md`, `---\ntitle: "Um post"\ndescription: "Eu escrevi."\npubDate: '2026-11-20'\n---\n\n${text}\n`));
      case 'headline':
        return lintDoc(parseDoc(`src/content/blog/${lang}/x.md`, `---\ntitle: "${text}"\ndescription: "Eu escrevi."\npubDate: '2026-11-20'\n---\n\n${filler}\n`));
      case 'title':
        return carousel(lang, [{ kind: 'point', title: text, body: filler }]);
      case 'body':
        return carousel(lang, [{ kind: 'point', title: lang === 'en' ? 'I got stuck' : 'Eu travei', body: text }]);
      case 'copy':
        // A generic block of linkedin.md: the rules for the post and the first comment read their own headings.
        return lintDoc(parseDoc('republish/x/linkedin.md', `## Texto\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'linkedin':
        return lintDoc(parseDoc('republish/x/linkedin.md', `## Post\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'linkedin-comment':
        return lintDoc(parseDoc('republish/x/linkedin.md', `## Primeiro comentário\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'instagram':
        return lintDoc(parseDoc('republish/x/instagram.md', `## Legenda\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'x':
        return lintDoc(parseDoc('republish/x/x.md', `## Post PT\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'x-thread':
        // One code block per post of the thread, separated by a line with --- in the case.
        return lintDoc(parseDoc('republish/x/x.md', `## Fio PT\n\n${text.split('\n---\n').map((p) => `\`\`\`\n${p}\n\`\`\`\n`).join('\n')}`));
      case 'short':
        return lintDoc(parseDoc('republish/x/short-posts.md', `## Bluesky\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'threads':
        return lintDoc(parseDoc('republish/x/short-posts.md', `## Threads\n\n\`\`\`\n${text}\n\`\`\`\n`));
      case 'cta':
        return lintDoc(parseDoc(`republish/x/carousel-${lang}.json`, JSON.stringify({ lang, slides: [{ kind: 'cta', title: lang === 'en' ? 'The full post is on my blog' : 'O post completo tá no meu blog', body: text, button: 'joaopster.com' }] })));
      case 'devto':
        return lintDoc(parseDoc('republish/x/tabnews-devto.md', `## Dev.to\n\n~~~~\n${text}\n\n\`\`\`ts\nconst user = users[name];\nconst img = cache[image];\n\`\`\`\n~~~~\n`));
      case 'code-slide':
        return carousel(lang, [{ kind: 'code', title: lang === 'en' ? 'The hook I use' : 'O hook que eu uso', code: '# run before every push\nnpm test\nconst u = users[name]', caption: text }]);
      case 'columns': {
        const [left, right] = text.split(' / ');
        return carousel(lang, [{ kind: 'compare', title: 'Eu decido a arquitetura', left: { label: left, items: ['a'] }, right: { label: right, items: ['b'] } }]);
      }
      case 'deck':
        return carousel(lang, Array.from({ length: 6 }, (_, i) => ({ kind: 'point', title: `Ponto ${i + 1}`, body: text })));
    }
  })();
  return findings.map((f) => f.rule);
}

const lintIds = (r: CatalogRule): readonly string[] => r.tests.flatMap((t) => (t.layer === 'lint' ? t.rules : []));
const checkIds = (r: CatalogRule): readonly CheckId[] => r.tests.flatMap((t) => (t.layer === 'judge' ? [t.check] : []));
const lintLangs = new Map([...RULES, ...DOC_RULES].map((r) => [r.id, r.langs]));

describe('catalog', () => {
  it('unique ids', () => {
    const ids = CATALOG.map((r) => r.id);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  });

  it('every lint rule belongs to exactly one catalog rule, and the catalog only cites rules that exist', () => {
    const declared = [...RULES, ...DOC_RULES].map((r) => r.id).sort();
    assert.deepEqual(declared.filter((id, i) => declared.indexOf(id) !== i), [], 'repeated id in rules.ts');
    const cited = CATALOG.flatMap(lintIds).sort();
    assert.deepEqual(cited, declared);
  });

  it('every judge check is used by some catalog rule', () => {
    const used = new Set(CATALOG.flatMap(checkIds));
    assert.deepEqual((Object.keys(CHECKS) as CheckId[]).filter((id) => !used.has(id)), []);
  });

  it('a language-scoped rule has examples and lint rules only in its languages', () => {
    for (const r of CATALOG) {
      if (!r.langs) continue;
      const langs: readonly string[] = r.langs;
      assert.deepEqual(r.cases.map((c) => c.lang ?? 'pt').filter((l) => !langs.includes(l)), [], `${r.id}: example outside its languages`);
      for (const id of lintIds(r)) {
        const scope = lintLangs.get(id);
        assert.ok(scope && scope.every((l) => langs.includes(l)), `${r.id}: lint rule ${id} runs outside ${langs.join(', ')}`);
      }
    }
  });

  it('every research heading belongs to exactly one rule, and every reference exists', () => {
    const headings = readFileSync(RESEARCH_MD, 'utf8')
      .split(/\r?\n/)
      .flatMap((line) => line.match(/^(?:####|###(?= \d+\. )) (.+)$/)?.[1] ?? []);
    const cited = CATALOG.flatMap((r) => r.research);
    assert.deepEqual(cited.filter((h, i) => cited.indexOf(h) !== i), [], 'heading cited by two rules');
    assert.deepEqual(cited.filter((h) => !headings.includes(h)), [], 'heading missing from the research');
    assert.deepEqual(headings.filter((h) => !cited.includes(h)), [], 'research heading with no catalog rule');
  });

  it('RULES.md matches the catalog (run node generate-rules-md.ts)', () => {
    assert.equal(readFileSync(RULES_MD, 'utf8'), renderRules());
  });
});

describe('catalog examples run through the lint', () => {
  for (const rule of CATALOG) {
    const ids = lintIds(rule);
    const judged = checkIds(rule).length > 0;
    it(rule.id, () => {
      const fired = new Set<string>();
      for (const example of rule.cases) {
        // A good example is good text: it breaks no lint rule at all, not only this rule's.
        assert.deepEqual(lintCase(example.good, example), [], `the good example should break no rule: "${example.good}"`);
        if (ids.length === 0) continue;
        const bad = lintCase(example.bad, example).filter((id) => ids.includes(id));
        bad.forEach((id) => fired.add(id));
        if (!judged) assert.ok(bad.length > 0, `the bad example should fail ${ids.join(' or ')}: "${example.bad}"`);
      }
      assert.deepEqual(ids.filter((id) => !fired.has(id)), [], 'lint rule with no bad example that catches it');
    });
  }
});
