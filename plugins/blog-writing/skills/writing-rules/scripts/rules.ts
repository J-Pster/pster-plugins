// Deterministic AI-tell rules for João's prose. Each rule is one "unit test" over a text segment.
// Every rule id belongs to one entry of catalog.ts, whose bad and good examples are this rule's
// fixtures (catalog.test.ts), and the evidence lives in ../references/research.md.
import type { Doc, DocRule, Finding, Format, Lang, Role, Rule, Segment, Severity } from './types.ts';

/** Em dash and en dash, built from code points so this file has none of them literally. */
const DASHES = String.fromCharCode(0x2014, 0x2013);

/** Word-bounded, Unicode-aware alternation (JS \b ignores accented letters). */
function words(...alternatives: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
}

function matches(re: RegExp, text: string): string[] {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  return [...text.matchAll(new RegExp(re.source, flags))].map((m) => m[0]);
}

interface PatternSpec {
  id: string;
  severity: Severity;
  re: RegExp;
  message: string;
  fix: string;
  langs?: Lang[];
  formats?: Format[];
  roles?: Role[];
  skipSlideKinds?: string[];
  /** Quotes that match the pattern but are fine (e.g. ", quando" for the gerund rule). */
  allow?: RegExp;
}

/** Quoted text is someone else's words or an example of a phrase to avoid, not João's prose. */
export function withoutQuotes(text: string): string {
  return text.replace(/"[^"]*"|“[^”]*”/g, '"…"');
}

function pattern(spec: PatternSpec): Rule {
  return {
    ...spec,
    test: (segment) => matches(spec.re, withoutQuotes(segment.text)).filter((q) => !spec.allow?.test(q)),
  };
}

const SHORT: Format[] = ['carousel', 'copy'];

export const RULES: readonly Rule[] = [
  // ---------- punctuation (all languages, all formats) ----------
  pattern({
    id: 'dash',
    severity: 'error',
    re: new RegExp(`[${DASHES}]`, 'g'),
    message: 'Em dash or en dash.',
    fix: 'Replace it with a comma, period or parentheses, or rewrite the sentence.',
  }),
  pattern({
    id: 'semicolon',
    severity: 'error',
    re: /;/g,
    message: 'Semicolon.',
    fix: 'Replace it with a comma or period.',
  }),
  pattern({
    id: 'colon-inline',
    severity: 'error',
    re: /[\p{L})"]: +[\p{L}"]/gu,
    message: 'Colon in the middle of a sentence (allowed only before a list, table or code).',
    fix: 'Join with a comma, or rewrite without the label before the colon.',
    roles: ['title', 'body', 'item', 'paragraph'],
  }),

  // ---------- Claude tics ----------
  pattern({
    id: 'tic-sincerity',
    severity: 'error',
    langs: ['pt'],
    re: words('genuinamente', 'honestamente', 'sinceramente', 'francamente', 'de fato'),
    message: "Claude's sincerity tic.",
    fix: 'Delete the word, the sentence is stronger without it.',
  }),
  pattern({
    id: 'tic-importance',
    severity: 'error',
    langs: ['pt'],
    re: words('isso importa', 'por que isso importa', 'o que (?:realmente|mais) importa', 'faz toda a diferença', 'vale (?:ressaltar|destacar|lembrar|notar|mencionar)', 'é importante (?:destacar|ressaltar|notar)', 'cabe (?:destacar|mencionar)', 'dito isso'),
    message: 'Announces importance instead of stating the fact.',
    fix: 'State the fact directly, without announcing that it matters.',
  }),
  pattern({
    id: 'tic-future-benefit',
    severity: 'error',
    langs: ['pt'],
    re: words('olhando (?:pra|para) frente', 'o que vem (?:pela frente|a seguir)', 'mais uma camada', 'pode te ajudar', 'é especialmente útil', 'sem abrir mão d[aeo]s?', 'sem comprometer'),
    message: 'Generic phrase about a benefit, a cost-free benefit or the future.',
    fix: 'Replace it with the concrete result the post shows.',
  }),
  pattern({
    id: 'tic-en',
    severity: 'error',
    langs: ['en'],
    re: words('genuinely', 'honestly', 'frankly', "it'?s worth noting", "here'?s the thing", "let'?s dive", 'delve', 'tapestry', 'testament to', 'game[- ]changer', "in today'?s", 'excited to share', 'thrilled to', 'needless to say', 'at the end of the day', 'the real question'),
    message: 'Stock phrase typical of AI text in English.',
    fix: 'Delete it or replace it with the concrete fact.',
  }),

  // ---------- corrective contrast ("não é X, é Y", it's not X, it's Y) ----------
  pattern({
    id: 'contrast-not-x-but-y',
    severity: 'error',
    langs: ['pt'],
    re: /(?:não (?:se trata|é) (?:apenas|só|simplesmente))|(?:é mais do que (?:um|uma))|(?:não (?:é|foi) [^.]{1,40}\. (?:É|Foi)(?![\p{L}]))|(?:menos (?:um|uma|como)[^.]{1,40}e mais)|(?:(?:em vez de|ao invés de) (?:simplesmente|apenas|só))/giu,
    message: 'Corrective contrast ("não é X, é Y" and variants).',
    fix: 'State only Y, without denying an X nobody said.',
  }),
  pattern({
    id: 'contrast-en',
    severity: 'error',
    langs: ['en'],
    re: /(?:\bnot just\b[^.]{1,60}\bbut\b)|(?:\bit'?s not (?:just |only )?about\b)|(?:\bmore than just\b)|(?:\bisn'?t [^.]{1,30}\. It'?s\b)/gi,
    message: 'Corrective contrast ("not just X but Y").',
    fix: 'State Y directly.',
  }),

  // ---------- connectives, vocabulary, register ----------
  pattern({
    id: 'connective',
    severity: 'warning',
    langs: ['pt'],
    re: words('além disso', 'no entanto', 'dessa forma', 'desse modo', 'nesse sentido', 'nesse contexto', 'nesse cenário', 'ademais', 'contudo', 'todavia', 'entretanto', 'em suma', 'em resumo', 'em conclusão', 'diante do exposto'),
    message: 'School-essay connective (target: zero or one per text).',
    fix: 'Delete the connective or replace it with "mas", "e", "só que".',
  }),
  pattern({
    id: 'connective-en',
    severity: 'warning',
    langs: ['en'],
    re: words('moreover', 'furthermore', 'additionally', 'in conclusion', 'ultimately', 'in summary'),
    message: 'Formal connective.',
    fix: 'Drop it or use "and", "but", "so".',
  }),
  pattern({
    id: 'vocab-inflated',
    severity: 'error',
    langs: ['pt'],
    re: /(?<![\p{L}])(?:utiliz|disponibiliz|viabiliz|potencializ|alavanc|mergulh|desbloque)\p{L}*/giu,
    message: 'Inflated verb typical of AI.',
    fix: 'Use the plain verb: usar, dar, fazer, aumentar, abrir.',
  }),
  pattern({
    id: 'vocab-neighborhood',
    severity: 'error',
    langs: ['pt'],
    re: words('jornada', 'ecossistema', 'cenário atual', 'robust[oa]s?', 'solução robusta', 'nos dias de hoje', 'em um mundo', 'com o avanço da'),
    message: 'Neighborhood word: points near the thing instead of naming it.',
    fix: 'Name the thing (the technology, the number, the case in the post).',
  }),
  pattern({
    id: 'vocab-en',
    severity: 'error',
    langs: ['en'],
    re: words('leverage[sd]?', 'seamless(?:ly)?', 'robust', 'crucial', 'pivotal', 'landscape of', 'ecosystem', 'journey', 'unlock(?:s|ed)?', 'navigate the', 'empower(?:s|ed)?', 'cutting-edge', 'supercharge'),
    message: 'Inflated AI vocabulary.',
    fix: 'Name the concrete thing or use a plain verb.',
  }),
  pattern({
    id: 'vocab-evaluative',
    severity: 'warning',
    langs: ['pt'],
    re: words('fundamental', 'essencial', 'crucial', 'significativ[oa]s?', 'incrivelmente', 'extremamente', 'silenciosamente'),
    message: 'Evaluative adjective in place of the data.',
    fix: 'Replace it with the number or the fact that justifies the judgment.',
  }),
  pattern({
    id: 'impersonal',
    severity: 'error',
    langs: ['pt'],
    re: words('pode-se', 'acredita-se', 'faz-se', 'percebe-se', 'foi (?:identificado|observado|constatado)'),
    message: 'Impersonal report voice.',
    fix: 'First person: "eu vi", "eu medi", "a gente".',
  }),
  pattern({
    id: 'gerund-tail',
    severity: 'warning',
    langs: ['pt'],
    re: /, \p{L}+(?:ando|endo|indo)(?![\p{L}])/giu,
    allow: /, (?:quando|segundo|lindo|vindo|mundo|fundo|tudo)$/i,
    message: 'Trailing gerund (", mostrando que...").',
    fix: 'Split it into two sentences or use "e" plus a conjugated verb.',
  }),
  pattern({
    id: 'tail-explainer',
    severity: 'error',
    langs: ['pt'],
    re: /, (?:o que (?:explica|faz com que|significa|mostra)|e é por isso que)/giu,
    message: 'Trailing explanatory clause.',
    fix: 'State the consequence in its own sentence, with a subject.',
  }),
  pattern({
    id: 'tail-en',
    severity: 'warning',
    langs: ['en'],
    re: /, (?:making|ensuring|underscoring|emphasizing|reflecting|showcasing|demonstrating|which (?:means|shows|explains|is why))(?![\p{L}])/giu,
    message: 'Trailing participle or explainer clause (", making it...", ", which means...").',
    fix: 'State the consequence in its own sentence, with a subject.',
  }),
  pattern({
    id: 'copula-en',
    severity: 'warning',
    langs: ['en'],
    re: words('serves as', 'stands as', 'boasts', 'marks a (?:shift|turning point|milestone)'),
    message: 'Inflated stand-in for "is" or "has".',
    fix: 'Use "is" or "has", or say what the thing does.',
  }),
  pattern({
    id: 'gerundism',
    severity: 'warning',
    langs: ['pt'],
    re: /(?<![\p{L}])(?:vou|vai|vamos|vão|ia|iam|estarei|estaremos) estar \p{L}+ndo(?![\p{L}])|(?<![\p{L}])endereç\p{L}* (?:o|a|os|as|esse|essa|esses|essas|um|uma|este|esta) (?:problema|questão|ponto|issue|bug)s?(?![\p{L}])/giu,
    message: 'Gerundism ("vou estar migrando") or calque ("endereçar o problema").',
    fix: 'Use the plain verb: "vou migrar", "resolver o problema".',
  }),

  // ---------- structure ----------
  pattern({
    id: 'count-announcement',
    severity: 'error',
    re: words('(?:duas|três|quatro|cinco|two|three|four|five) (?:coisas|lições|motivos|razões|passos|erros|things|lessons|reasons|steps|mistakes)'),
    message: 'Announcement with a count ("três coisas mudaram").',
    fix: 'Go straight to the first thing.',
    formats: SHORT,
  }),
  pattern({
    id: 'label-subject',
    severity: 'error',
    re: words('o pulo do gato é', 'o segredo é', 'a verdade é que', 'a real é que', 'the secret is', 'the truth is', 'the bottom line is'),
    message: 'Label as subject ("o segredo é").',
    fix: 'State the thing without the label.',
  }),
  pattern({
    id: 'hinge-pt',
    severity: 'warning',
    langs: ['pt'],
    re: words('o primeiro passo é', 'a chave é que', 'a boa notícia é que', 'a má notícia é que', 'o que ninguém (?:te )?(?:conta|fala|diz)', 'você já parou (?:pra|para) pensar'),
    message: 'Hinge phrase that sets up the point instead of making it.',
    fix: 'Cut the hinge and state the point.',
  }),
  pattern({
    id: 'hinge-en',
    severity: 'warning',
    langs: ['en'],
    re: words('the key is (?:to|that)', 'the good news is', 'the bad news is', "here'?s what nobody tells you", 'the first step is', 'let that sink in', 'read that again'),
    message: 'Hinge phrase that sets up the point instead of making it.',
    fix: 'Cut the hinge and state the point.',
  }),
  pattern({
    id: 'staccato-closer',
    severity: 'error',
    re: /\. [\p{Lu}][^.]{0,18} (?:não|not)\.$/gu,
    message: 'Staccato closer ("Escrever ficou fácil. O resto não.").',
    fix: 'Join with a comma and say exactly what did not get easy.',
  }),
  pattern({
    id: 'vague-phrase',
    severity: 'error',
    re: words('a coisa certa', 'o resto', 'tudo isso', 'não cai nem', 'pra jogar fora', 'foi um sofrimento', 'the right thing', 'everything else', 'all of this'),
    message: 'Vague paraphrase where the technical term belonged.',
    fix: 'Write the technical term the post uses (e.g. "modelagem de dados e RLS").',
    formats: SHORT,
  }),

  // ---------- carousel: BLUF ----------
  pattern({
    id: 'title-topic',
    severity: 'error',
    re: /^(?:como|o que|por que|porque|qual|quais|quando|how|what|why|which|when)(?![\p{L}])|\?$/iu,
    message: "The title is a topic or a question, not the slide's conclusion.",
    fix: 'Rewrite the title as the claim the reader takes away from the slide (BLUF).',
    formats: ['carousel'],
    roles: ['title'],
    skipSlideKinds: ['cover', 'summary', 'cta'],
  }),
  pattern({
    id: 'narration-chronology',
    severity: 'error',
    re: words('no começo', 'no início', 'aí eu', 'e aí', 'depois disso', 'até que', 'quando caiu a ficha', 'foi aí que', 'então eu', 'at first', 'early on', 'and then', "that'?s when", 'it finally clicked'),
    message: 'Chronology: the slide tells the story instead of stating the conclusion.',
    fix: 'Cut the step by step and keep only the consequence and the proof.',
    formats: ['carousel'],
  }),
  pattern({
    id: 'narration-chain',
    severity: 'error',
    re: /(?<![\p{L}])\p{L}+(?:ava|ia|ía)(?![\p{L}]),(?: eu| ele| ela| a gente)? \p{L}+(?:ava|ia|ía)(?![\p{L}]),(?: eu| ele| ela| a gente)? \p{L}+(?:ava|ia|ía)(?![\p{L}])|(?<![\p{L}])\p{L}+ed,(?: I| it| they)? \p{L}+ed,(?: I| it| they)? \p{L}+ed(?![\p{L}])/giu,
    message: 'Chain of verbs narrating step by step ("escrevia, quebrava, pedia").',
    fix: 'Sum it up in one consequence: "cada fix quebrava de novo".',
    formats: ['carousel'],
  }),
  pattern({
    id: 'template-columns',
    severity: 'error',
    re: /^(?:mito|fato|antes|depois|myth|fact|before|after)$/iu,
    message: 'Column with a template label ("Mito / Fato").',
    fix: 'Use labels from the subject ("A IA gera / Você decide").',
    formats: ['carousel'],
    roles: ['item'],
  }),
  pattern({
    id: 'template-heading',
    severity: 'warning',
    re: /^(?:conclus(?:ão|ion|ión)|em resumo|resumo|considerações finais|final thoughts|tl;?dr|key takeaways|principais aprendizados)(?:[:.]?$| (?:e|and|y) )/iu,
    message: 'Template section heading ("Conclusão", "Key takeaways").',
    fix: 'Name the section after what it says, or end without a heading.',
    formats: ['post'],
    roles: ['heading'],
  }),

  // ---------- social copy ----------
  pattern({
    id: 'hook-opener',
    severity: 'error',
    re: words('opinião impopular', 'vou te contar', 'você sabia que', 'unpopular opinion', 'have you ever wondered', 'let me tell you'),
    message: 'Empty social media hook.',
    fix: 'Open with the technical fact or the scene from the post.',
    formats: SHORT,
  }),
  pattern({
    id: 'engagement-bait',
    severity: 'error',
    re: /(?:o que você acha\?|comenta aí|concorda\?|marca um amigo|what do you think\?|agree\?|thoughts\?|tag a friend)/giu,
    message: 'Engagement request (it pulls the post out of recommendations).',
    fix: 'End on the last useful fact or on "salva pra consultar depois".',
    formats: ['copy'],
  }),
  pattern({
    id: 'emoji-bullet',
    severity: 'error',
    re: /^\p{Extended_Pictographic}/gu,
    message: 'Emoji used as a bullet.',
    fix: 'Write a real paragraph, with no emoji at the start.',
    formats: ['copy'],
  }),
];

const FIRST_PERSON = new Set(['eu', 'meu', 'minha', 'meus', 'minhas', 'me', 'comigo', 'i', "i've", "i'm", "i'd", 'my', 'mine', 'yo', 'mi', 'mis']);

export function firstPersonPerMil(segments: readonly Segment[]): { perMil: number; words: number } {
  const all = segments.map((s) => s.text).join(' ').toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const hits = all.filter((w) => FIRST_PERSON.has(w)).length;
  return { perMil: all.length ? (1000 * hits) / all.length : 0, words: all.length };
}

export const DOC_RULES: readonly DocRule[] = [
  {
    id: 'voice-first-person',
    severity: 'error',
    formats: ['carousel'],
    test: (doc: Doc): Finding[] => {
      const { perMil, words: count } = firstPersonPerMil(doc.segments);
      // The published posts measure 25 to 40 per thousand words. Below 15 the slides went impersonal.
      if (count < 80 || perMil >= 15) return [];
      return [{
        rule: 'voice-first-person',
        severity: 'error',
        where: doc.path,
        quote: `${perMil.toFixed(1)} per thousand`,
        message: 'Too little first person: the text went impersonal.',
        fix: 'Bring back the "eu" from the post: "eu já vi", "na minha startup", "eu migrei".',
      }];
    },
  },
  {
    id: 'hashtag-pile',
    severity: 'error',
    formats: ['copy'],
    test: (doc: Doc): Finding[] =>
      doc.segments
        .filter((s) => (s.text.match(/(?<![\p{L}\p{N}&/])#\p{L}[\p{L}\p{N}_]*/gu) ?? []).length > 3)
        .map((s) => ({
          rule: 'hashtag-pile',
          severity: 'error' as const,
          where: s.where,
          quote: s.text.slice(0, 80),
          message: 'More than three hashtags.',
          fix: 'Three at most, specific ones, at the end.',
        })),
  },
];
