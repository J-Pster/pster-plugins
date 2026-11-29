// The single source of truth for what makes João's text good or bad.
// Every rule here says what to do, shows a bad and a good example, and names how it is tested:
//   lint    a regex rule in rules.ts (its examples run as unit tests in catalog.test.ts)
//   judge   a binary check of the AI judge (judge.ts builds its prompt and calibration from here)
//   manual  a measurement or a read the writer does (measure_voice.py, a look at the title)
// A rule without `langs` holds in every language; one with `langs` only in those (fewer-periods is
// Portuguese only, since Portuguese joins clauses with commas where English may use periods).
// RULES.md is generated from this file (node generate-rules-md.ts), and catalog.test.ts fails when
// a lint rule, a judge check or a heading of references/research.md is missing from it.
import type { Lang } from './types.ts';

/** Em dash, built from its code point so this file has none literally (RULES.md shows it as a word). */
export const DASH = String.fromCharCode(0x2014);

/** A binary check of the AI judge; `only` limits it to carousels or to runs with the source post. */
export interface Check {
  readonly question: string;
  readonly only?: 'carousel' | 'source';
}

export const CHECKS = {
  'bluf-title': {
    question: 'Every slide title (except cover, summary and cta) states the slide\'s conclusion as a full assertion a reader keeps after reading only the title. A topic ("How X works"), a question, a label or the start of a story fails.',
    only: 'carousel',
  },
  'no-narration': {
    question: 'Bodies give the proof (number, name, what broke, the consequence) in one or two sentences. Retelling events in the order they happened ("I knew X, then AI wrote, it broke, I asked, it broke again") fails.',
  },
  'technical-precision': {
    question: 'Where a technical term exists, the text uses it instead of a vague paraphrase or figure of speech ("an infra that doesn\'t crash or ruin you" fails, "scalable, maintainable infrastructure" passes). A senior developer would agree every sentence is technically correct.',
  },
  transplant: {
    question: 'No sentence could be moved unchanged into another author\'s post about the same topic. Generic truths with no detail from this post fail.',
  },
  'no-filler': {
    question: 'No sentence or phrase can be deleted without the reader losing information (warm-up sentences, restating the title, "I myself", closing summaries fail).',
  },
  context: {
    question: 'A developer who does not know this subject can follow the argument: each term central to it is explained once and briefly (João puts the explanation in parentheses), terms that are not central and what every developer knows (git, API, deploy) are not explained, and no explanation the argument depends on was cut.',
  },
  voice: {
    question: 'It reads like a developer talking in first person (I, my startup, I\'ve seen), conversational register, not ad copy, not corporate, not a motivational post.',
  },
  fidelity: {
    question: 'Every number, name, product and factual claim also appears in the source post. Anything not supported by the source fails. A short explanation of a term or of something local is not a new claim.',
    only: 'source',
  },
  localization: {
    question: 'When the source post is in another language, what is specific to Brazil (R$, Pix, TabNews, a Brazilian company or law) is kept and, when the reader needs it, explained in a few words, instead of being swapped for a foreign equivalent or dropped.',
    only: 'source',
  },
} as const satisfies Record<string, Check>;

export type CheckId = keyof typeof CHECKS;

export type Category = 'Punctuation and rhythm' | 'Sentences' | 'Vocabulary' | 'Titles' | 'Structure' | 'Voice' | 'Translation' | 'Social media';

/**
 * Where an example runs in the lint tests: a post paragraph, a carousel slide title or body,
 * a republish copy block, the two labels of a compare slide ("A / B"), or a six-slide deck.
 */
export type Where = 'post' | 'title' | 'body' | 'copy' | 'columns' | 'deck';

export interface Case {
  readonly bad: string;
  readonly good: string;
  readonly where: Where;
  /** Language of the example, Portuguese when omitted. */
  readonly lang?: Lang;
}

export type Test =
  | { readonly layer: 'lint'; readonly rules: readonly [string, ...string[]] }
  | { readonly layer: 'judge'; readonly check: CheckId }
  | { readonly layer: 'manual'; readonly how: string };

export interface CatalogRule {
  readonly id: string;
  readonly category: Category;
  /** Number of the rule among the six João set himself ("João's rules, always"). */
  readonly authorRule?: number;
  readonly rule: string;
  /** Languages the rule holds in; every language when omitted. */
  readonly langs?: readonly [Lang, ...Lang[]];
  readonly tests: readonly [Test, ...Test[]];
  /**
   * The first case is the one RULES.md shows. In a rule tested only by lint, every bad case must
   * fail the lint. In a rule also judged by the AI, a case may show what only the judge catches.
   */
  readonly cases: readonly [Case, ...Case[]];
  /** Headings of references/research.md with the evidence (every heading belongs to one rule). */
  readonly research: readonly string[];
}

/** Whether a rule holds for text in this language. */
export function appliesTo(rule: CatalogRule, lang: Lang): boolean {
  return !rule.langs || rule.langs.includes(lang);
}

const lint = (...rules: [string, ...string[]]): Test => ({ layer: 'lint', rules });
const judge = (check: CheckId): Test => ({ layer: 'judge', check });
const manual = (how: string): Test => ({ layer: 'manual', how });
const MEASURE_VOICE = 'run scripts/measure_voice.py on the post';

export const CATALOG: readonly CatalogRule[] = [
  // ---------- Punctuation and rhythm ----------
  {
    id: 'inline-colon',
    category: 'Punctuation and rhythm',
    authorRule: 1,
    rule: 'A colon only before a list, a table or a code block, never mid-sentence and never in a title.',
    tests: [lint('colon-inline')],
    cases: [
      { bad: 'O resultado foi claro: o harness venceu.', good: 'No fim o harness ganhou, e com folga.', where: 'post' },
      { bad: 'Dev bom com IA: entrega mais', good: 'Dev bom com IA entrega mais', where: 'title' },
    ],
    research: ['1. Colon only before a list, table or code block', 'Title with a colon ("Tema: subtítulo explicativo")'],
  },
  {
    id: 'semicolon',
    category: 'Punctuation and rhythm',
    authorRule: 2,
    rule: 'No semicolons.',
    tests: [lint('semicolon')],
    cases: [{ bad: 'O hook roda antes do commit; ele valida o lint.', good: 'O hook roda antes do commit e valida o lint.', where: 'post' }],
    research: ['2. No semicolons'],
  },
  {
    id: 'dash',
    category: 'Punctuation and rhythm',
    rule: 'No em dash or en dash in any language (translation tends to inject them).',
    tests: [lint('dash')],
    cases: [
      { bad: `O setup ${DASH} que levou meses ${DASH} ficou obsoleto em uma semana.`, good: 'O setup, que levou meses pra montar, ficou obsoleto em uma semana.', where: 'post' },
    ],
    research: ['Em dash (banned, and check again after translation)', 'Em dash injected by translation'],
  },
  {
    id: 'fewer-periods',
    category: 'Punctuation and rhythm',
    authorRule: 4,
    rule: 'Fewer periods, more commas: join short sentences, in the description and in the text. Portuguese chains clauses with commas, so a period every few words reads as translated. Join them by the real relation (porque, quando, se, então, que, mas, só que), not by a chain of "e".',
    langs: ['pt'],
    tests: [manual(`${MEASURE_VOICE}, more periods than commas, or more "e" than subordinators, is a warning`)],
    cases: [
      {
        bad: 'Criei um workflow com 20 comandos. Hoje o Claude Code faz quase tudo sozinho. O que mudou no harness e o que eu ainda uso por fora.',
        good: 'Criei um workflow com 20 comandos, só que hoje o Claude Code faz quase tudo sozinho, então fui ver o que mudou no harness e o que eu ainda uso por fora',
        where: 'post',
      },
      {
        bad: 'O teste falhou e o build quebrou e a gente teve que investigar e no fim era o fuso.',
        good: 'O build quebrou porque um teste, que só falhava com o fuso em UTC, rodou no CI.',
        where: 'post',
      },
    ],
    research: ['4. Fewer periods, more commas (in the description and in the text)'],
  },
  {
    id: 'staccato-closer',
    category: 'Punctuation and rhythm',
    rule: 'No punchy closer in a short sentence with a period ("O resto não.", "The rest didn\'t.").',
    tests: [lint('staccato-closer')],
    cases: [
      { bad: 'Escrever código ficou fácil. O resto não.', good: 'Escrever código ficou fácil, modelar dados continua difícil.', where: 'body' },
    ],
    research: ['Period staccato with a punchline closer (LinkedIn style)'],
  },
  {
    id: 'varied-rhythm',
    category: 'Punctuation and rhythm',
    rule: 'Vary the length of sentences and paragraphs, and the shape of neighboring sentences. Parentheses, "!" and "?" in the body are human.',
    tests: [manual(`${MEASURE_VOICE}, a sentence length standard deviation well below 9 is flat rhythm`)],
    cases: [
      {
        bad: 'Esse hook roda antes de cada commit. Ele valida o lint. Isso evita retrabalho.',
        good: 'Esse hook roda antes de cada commit e valida o lint (demorei uns três meses pra perceber que dava pra fazer isso), funciona!',
        where: 'post',
      },
    ],
    research: [
      'Monotonous rhythm (little variation in sentence length)',
      'Paragraphs all the same size',
      'Little punctuation variety (parentheses, "!" and "?" in the body are human)',
      'Neighboring sentences with the same shape',
    ],
  },
  {
    id: 'plain-emphasis',
    category: 'Punctuation and rhythm',
    rule: 'No italics or bold for emphasis and no slang in quotes. In a carousel, the highlight goes on the number or the technical term.',
    tests: [manual('read the text looking for a lone *word*, slang in quotes and **bold** on a punchline')],
    cases: [{ bad: 'Era uma "gambiarra" que funcionava, mas quando **deu ruim** eu refiz tudo.', good: 'Era uma gambiarra que funcionava, mas quando deu ruim eu refiz tudo na mão.', where: 'post' }],
    research: ['Italics on a single word for emphasis', 'Slang in quotes or in bold'],
  },

  // ---------- Sentences ----------
  {
    id: 'explainer-tail',
    category: 'Sentences',
    rule: 'No trailing gerund (", garantindo", ", ensuring") and no explaining clause at the end (", o que mostra", ", which shows"). The consequence gets its own sentence.',
    tests: [lint('gerund-tail', 'tail-explainer', 'tail-en')],
    cases: [
      { bad: 'O contexto enche rápido, o que explica por que o agente esquece as regras.', good: 'O contexto enche rápido e no meio da tarefa o agente esquece as regras, eu vi isso ontem.', where: 'post' },
      { bad: 'Migrei o pipeline para o harness, reduzindo o tempo de build.', good: 'Migrei o pipeline pro harness e o build caiu de 8 pra 3 minutos.', where: 'post' },
      { bad: 'I moved the pipeline to the harness, making the build faster.', good: 'I moved the pipeline to the harness and the build went from 8 to 3 minutes.', where: 'post', lang: 'en' },
    ],
    research: ['Gerund tail (", garantindo", ", permitindo", ", tornando")', 'Explainer clause at the end (", o que explica por que", ", e é por isso que")'],
  },
  {
    id: 'not-x-but-y',
    category: 'Sentences',
    rule: 'No "it\'s not X, it\'s Y" or its variants. State only the Y.',
    tests: [lint('contrast-not-x-but-y', 'contrast-en')],
    cases: [
      { bad: 'Não é sobre a ferramenta. É sobre o processo.', good: 'A ferramenta mudou pouco, mudou como eu organizo o trabalho antes de abrir ela.', where: 'post' },
      { bad: 'O Claude Code hoje é menos uma ferramenta e mais um colega de time.', good: 'Hoje eu deixo o Claude Code rodar os testes e abrir o PR sozinho, eu só reviso.', where: 'post' },
      { bad: "It's not just about code, but design.", good: 'Design matters more than code.', where: 'post', lang: 'en' },
    ],
    research: ['Variants of "não é X, é Y" (menos X e mais Y, em vez de simplesmente, ", não Y")', 'Negation in two sentences ("Não é X. É Y.")'],
  },
  {
    id: 'formal-connective',
    category: 'Sentences',
    rule: 'At most one essay connective (além disso, no entanto, moreover, furthermore) per text. Use "mas", "e", "só que", "but", "and".',
    tests: [lint('connective', 'connective-en')],
    cases: [
      { bad: 'Além disso, o harness gerencia contexto.', good: 'O harness também gerencia o contexto sozinho.', where: 'post' },
      { bad: 'Moreover, the harness manages context.', good: 'The harness also manages context.', where: 'post', lang: 'en' },
    ],
    research: ['Formal contrast in series (mas, porém, contudo, no entanto)', 'Formal connective density (além disso, no entanto, dessa forma, nesse sentido)'],
  },
  {
    id: 'label-as-subject',
    category: 'Sentences',
    rule: 'No label as the subject ("O segredo é", "A verdade é que", "The secret is") and no hinge phrase that sets up the point ("O primeiro passo é", "A boa notícia é que", "The key is"). State the thing.',
    tests: [lint('label-subject', 'hinge-pt', 'hinge-en')],
    cases: [
      { bad: 'O pulo do gato é deixar o agente planejar antes de codar.', good: 'Eu peço o plano antes do código, e só isso já cortou metade das idas e voltas.', where: 'post' },
      { bad: 'A boa notícia é que o cache resolveu, e o primeiro passo é medir.', good: 'Configurei o cache e medi antes e depois, a rota caiu de 800 ms pra 90 ms.', where: 'post' },
      { bad: 'The key is to measure before you cache.', good: 'I measured before caching, and the route went from 800 ms to 90 ms.', where: 'post', lang: 'en' },
    ],
    research: ['Label as subject ("O pulo do gato é", "A verdade é que", "O segredo é")'],
  },
  {
    id: 'count-announcement',
    category: 'Sentences',
    rule: 'No announcement with a count ("Três coisas mudaram", "Three things changed"). Go straight to the first one.',
    tests: [lint('count-announcement')],
    cases: [{ bad: 'Três coisas mudaram na minha startup', good: 'A IA mudou como eu reviso código', where: 'title' }],
    research: ['Count announcement ("Duas ressalvas.", "Três coisas mudaram.")'],
  },
  {
    id: 'nominalization',
    category: 'Sentences',
    rule: 'A verb instead of a noun ending in -ção, -mento, -dade (or -tion, -ment, -ity).',
    tests: [manual('look for sentences with two or more nouns ending in -ção, -mento, -dade (-tion, -ment, -ity) and turn them into verbs')],
    cases: [
      {
        bad: 'A implementação da migração possibilitou a redução do tempo de execução.',
        good: 'Quando eu migrei, os testes ficaram mais rápidos e mexer no código ficou menos chato.',
        where: 'post',
      },
    ],
    research: ['Nominal style (-ção, -mento, -dade instead of the verb)'],
  },
  {
    id: 'impersonal',
    category: 'Sentences',
    rule: 'No impersonal report voice (pode-se, percebe-se, foi identificado, it was found). An ordinary conversational passive is fine.',
    tests: [lint('impersonal')],
    cases: [
      {
        bad: 'Foi identificado que a orquestração externa tornou-se desnecessária.',
        good: 'Eu percebi que não precisava mais do meu orquestrador quando passei uma semana sem abrir ele.',
        where: 'post',
      },
    ],
    research: [
      'Impersonal where a human says "eu" (pode-se, acredita-se, foi identificado, faz-se necessário, é possível)',
      'Correction of the old rule, passive voice is NOT a reliable signal',
    ],
  },

  // ---------- Vocabulary ----------
  {
    id: 'sincerity-tic',
    category: 'Vocabulary',
    rule: 'No Claude sincerity tic (genuinamente, honestamente, de fato, genuinely, honestly) and no stock AI phrase in English.',
    tests: [lint('tic-sincerity', 'tic-en')],
    cases: [
      { bad: 'Isso é genuinamente melhor que o setup antigo, e honestamente eu não esperava.', good: 'Ficou melhor que o setup antigo, e eu não esperava isso não.', where: 'post' },
      { bad: "Here's the thing, I migrated.", good: 'I migrated.', where: 'post', lang: 'en' },
    ],
    research: ['Claude\'s sincerity tics (genuinamente, honestamente, sinceramente, de fato, realmente)', 'EN list for translations (secondary, ages)'],
  },
  {
    id: 'announced-importance',
    category: 'Vocabulary',
    rule: 'Do not announce that something matters (vale ressaltar, isso importa, it\'s worth noting). Say the fact.',
    tests: [lint('tic-importance')],
    cases: [{ bad: 'Vale ressaltar que os hooks continuam úteis.', good: 'Os hooks continuam úteis, eu uso um pra bloquear commit com segredo.', where: 'post' }],
    research: [
      'Announcing that it matters ("isso importa", "por que isso importa", "o que realmente importa")',
      'Announcement crutch and the "vale X" family (vale ressaltar, é importante destacar, cabe mencionar, vale lembrar)',
    ],
  },
  {
    id: 'vague-future-benefit',
    category: 'Vocabulary',
    rule: 'No vague look ahead, no benefit for the reader and no benefit without a cost. Say the concrete result and what it cost.',
    tests: [lint('tic-future-benefit')],
    cases: [
      { bad: 'Olhando pra frente, isso adiciona mais uma camada à discussão.', good: 'Semana que vem eu testo o mesmo fluxo no repo do trabalho, que é bem maior.', where: 'post' },
      { bad: 'Esse hook é especialmente útil e pode te ajudar a evitar erros.', good: 'Esse hook me salvou de commitar um .env pelo menos duas vezes.', where: 'post' },
      { bad: 'Simplifiquei o setup sem abrir mão da flexibilidade.', good: 'Simplifiquei o setup e perdi o comando de review que eu tinha.', where: 'post' },
    ],
    research: [
      'Transition to the future (olhando pra frente, o que vem pela frente, isso adiciona mais uma camada)',
      'Reader-benefit language (pode te ajudar a, facilita, é especialmente útil)',
      'Benefit without cost (sem abrir mão de, sem perder, sem comprometer)',
    ],
  },
  {
    id: 'inflated-vocabulary',
    category: 'Vocabulary',
    rule: 'A plain verb instead of an inflated one (usar, not utilizar; use, not leverage), and no corporate calque.',
    tests: [lint('vocab-inflated', 'vocab-en', 'copula-en')],
    cases: [
      { bad: 'Para realizar a migração, utilizei uma ferramenta que disponibiliza diversas funcionalidades.', good: 'Pra fazer a migração eu usei uma ferramenta que já tem hook nativo.', where: 'post' },
      { bad: 'I leverage a robust stack.', good: 'I use Postgres.', where: 'post', lang: 'en' },
      { bad: 'Astro serves as the foundation of the site.', good: 'The site is built on Astro.', where: 'post', lang: 'en' },
    ],
    research: [
      'Long, Latinate words (utilizar, realizar, possuir, efetuar, disponibilizar, viabilizar, potencializar)',
      'Calques of corporate English (no final do dia, entregar valor, mergulhar fundo, jornada, alavancar, desbloquear, navegar)',
    ],
  },
  {
    id: 'neighborhood-word',
    category: 'Vocabulary',
    rule: 'Name the thing instead of pointing near it (ecossistema, cenário atual, jornada, algo, tudo; ecosystem, landscape).',
    tests: [lint('vocab-neighborhood')],
    cases: [{ bad: 'No cenário atual, o ecossistema de IA muda rápido.', good: 'O Claude Code mudou três vezes desde março.', where: 'post' }],
    research: ['Measured words of generated PT (cenário, fundamental, essencial, crucial, especialmente, não apenas)', 'Empty nouns (algo, coisa, nada, tudo)'],
  },
  {
    id: 'gerundism-and-calques',
    category: 'Vocabulary',
    rule: 'No gerundism ("vou estar migrando") and no calque from corporate English ("endereçar o problema"). Use the plain verb.',
    langs: ['pt'],
    tests: [lint('gerundism')],
    cases: [{ bad: 'Semana que vem eu vou estar migrando o resto e endereçando esse problema.', good: 'Semana que vem eu migro o resto e resolvo esse problema.', where: 'post' }],
    research: [],
  },
  {
    id: 'evaluative-adjective',
    category: 'Vocabulary',
    rule: 'Replace the adjective that judges (fundamental, significativo, incrivelmente, significant) with the data that justifies the judgment.',
    tests: [lint('vocab-evaluative')],
    cases: [{ bad: 'Uma solução incrivelmente prática e consistente.', good: 'Rodou 40 dias sem eu precisar mexer.', where: 'post' }],
    research: [
      'Adjectives that judge without describing (deliberado, consistente, sólido, significativo, robusto, prático)',
      'Pairs joined by "e" (rápido e confiável, segurança e escalabilidade)',
      'Silenciosamente, discretamente, sem alarde',
    ],
  },
  {
    id: 'technical-term',
    category: 'Vocabulary',
    rule: 'Use the field\'s technical term, never a vague paraphrase, a metaphor, a stock analogy or a component with a will of its own.',
    tests: [lint('vague-phrase'), judge('technical-precision')],
    cases: [
      { bad: 'Qual é a coisa certa pra pedir', good: 'Modelagem de dados e regras de acesso (RLS)', where: 'title' },
      { bad: 'Uma infra que não cai nem te arruína', good: 'Infraestrutura escalável e manutenível', where: 'title' },
      { bad: 'Um projeto de fim de semana pra jogar fora', good: 'Um protótipo pra validar uma ideia', where: 'title' },
      { bad: 'I worked on a Firebase project and it was misery', good: 'I put relational data in Firestore and had to migrate', where: 'body', lang: 'en' },
    ],
    research: [
      'Mannered prose (metaphor instead of the literal sentence)',
      'Off-the-shelf analogy ("pense nisso como um canivete suíço")',
      'Inanimate subject and components with a will of their own',
    ],
  },
  {
    id: 'english-dev-term',
    category: 'Vocabulary',
    rule: 'A technical term developers say in English stays in English (deploy, harness, workflow), with no forced translation.',
    langs: ['pt', 'es'],
    tests: [manual('look for implantação, fluxo de trabalho, arnês, despliegue and other translations no developer says')],
    cases: [{ bad: 'Fiz a implantação do fluxo de trabalho novo.', good: 'Fiz o deploy do workflow novo.', where: 'post' }],
    research: [],
  },
  {
    id: 'repeat-the-word',
    category: 'Vocabulary',
    rule: 'Repeat the plain word instead of rotating synonyms, and make each paragraph pick up the previous one without repeating its sentence.',
    tests: [manual('read looking for the same thing under three names and a paragraph that starts from scratch ("Além disso", "Moreover")')],
    cases: [
      {
        bad: 'O harness executa a tarefa. A ferramenta então valida o resultado, e a solução por fim registra tudo.',
        good: 'O harness roda a tarefa, depois o harness valida e loga tudo.',
        where: 'post',
      },
    ],
    research: ['Synonym rotation (repeat the plain word)', 'Seams too smooth (each sentence repeats the previous one)', 'Paragraph that does not pick up the previous one'],
  },

  // ---------- Titles ----------
  {
    id: 'clean-title',
    category: 'Titles',
    authorRule: 3,
    rule: 'A title with no parenthetical add-on, no Title Case in Portuguese, no final period, and with articles.',
    tests: [manual('look at the title and subheadings: does one end in parentheses, use Title Case, end with a period or read like a telegram?')],
    cases: [
      {
        bad: 'O harness do Claude Code deixou meu workflow obsoleto (e a maioria dos outros)',
        good: 'O harness do Claude Code deixou meu workflow obsoleto',
        where: 'post',
      },
    ],
    research: [
      '3. Title without a parenthetical tag-on',
      'Parenthetical tag-on (see João\'s rule 3) [observed]',
      'Title Case and a final period in a PT title',
      'Telegraphic title without articles',
    ],
  },
  {
    id: 'concrete-title',
    category: 'Titles',
    rule: 'A short title with one strong fact from the post, no discovery verb, no SEO power word and no "and what I learned".',
    tests: [manual('compare the title with the positive models in the research')],
    cases: [{ bad: 'Desvendando o harness do Claude Code: o que muda para devs', good: 'Joguei fora 45 agentes que eu mesmo criei', where: 'post' }],
    research: [
      'Long title that tries to hold the whole post',
      'Discovery verb opening the title (Desvendando, Desbloqueando, Dominando, Explorando, Revolucionando)',
      'No strong word at all, or too much hype',
      'SEO power words (guia definitivo, tudo o que você precisa saber, [2026])',
      'Recap title ("X, e o que aprendi")',
      'Positive model (what a well-voted human title looks like)',
    ],
  },
  {
    id: 'bluf-title',
    category: 'Titles',
    rule: 'A slide title is the slide\'s conclusion in one sentence, never a topic, a question, a label or the start of a story.',
    tests: [lint('title-topic'), judge('bluf-title')],
    cases: [
      { bad: 'Como um app sem RLS expõe o banco inteiro', good: 'Sem RLS, a anon key do front lê o banco inteiro', where: 'title' },
      { bad: 'Why does AI code break?', good: 'AI code breaks when nobody reads it', where: 'title', lang: 'en' },
      {
        bad: 'I asked AI for integration tests without understanding them, and got stuck in a loop',
        good: "I couldn't debug the tests AI wrote for me",
        where: 'title',
        lang: 'en',
      },
    ],
    research: [],
  },
  {
    id: 'fresh-description',
    category: 'Titles',
    rule: 'The first paragraph does not repeat the description, and subheadings are specific and few (up to 3 in a 900-word post).',
    tests: [manual('read the description and the first paragraph in a row, and count the subheadings')],
    cases: [{ bad: '## Por que isso importa', good: '## O hook que eu não consegui matar', where: 'post' }],
    research: ['Description repeated in the first paragraph (double introduction)', 'Generic subheadings and too many subheadings'],
  },

  // ---------- Structure ----------
  {
    id: 'assert-dont-narrate',
    category: 'Structure',
    rule: 'The body gives the proof (number, name, what broke) in one or two sentences, without retelling the events in the order they happened.',
    tests: [lint('narration-chronology', 'narration-chain'), judge('no-narration')],
    cases: [
      { bad: 'A IA escrevia, quebrava, eu pedia o fix.', good: 'Cada fix da IA quebrava de novo e eu não sabia por quê.', where: 'body' },
      { bad: 'No começo eu sabia teste unitário.', good: 'Eu só sabia teste unitário.', where: 'body' },
    ],
    research: [],
  },
  {
    id: 'no-filler',
    category: 'Structure',
    rule: 'Every sentence carries information: no essay opening, no thesis roadmap, no conclusion that repeats, no moral at the end of a section, no optimistic closer.',
    tests: [judge('no-filler')],
    cases: [
      {
        bad: 'Em um mundo cada vez mais dominado por agentes de IA, neste artigo vamos explorar como o harness evoluiu.',
        good: 'Abri meu ~/.claude ontem e tinha 20 comandos que eu não uso faz três meses.',
        where: 'post',
      },
      { bad: '...e o build caiu de 4 min pra 1 min. Isso mostra como simplificar o setup pode trazer ganhos reais.', good: '...e o build caiu de 4 min pra 1 min.', where: 'post' },
    ],
    research: [
      'Conclusion that repeats the opening ("Em resumo", "Em suma", "Conclusão")',
      'School-essay opening and closing',
      'Thesis roadmap before the first section',
      'Every section in the same template, with a moral at the end of each',
      'Vague, optimistic closer',
      'Text too long',
    ],
  },
  {
    id: 'no-template',
    category: 'Structure',
    rule: 'No template block (TL;DR, Key takeaways, FAQ, myth vs fact, before and after, a "Conclusão" section). Labels and headings come from the subject.',
    tests: [lint('template-columns', 'template-heading')],
    cases: [
      { bad: 'Mito / Fato', good: 'A IA gera / Você decide', where: 'columns' },
      { bad: '## Conclusão', good: '## O que eu ainda não cacheio', where: 'post' },
    ],
    research: ['Template blocks (TL;DR, Principais aprendizados, FAQ, mito contra fato, antes e depois, o que vem por aí)'],
  },
  {
    id: 'lists-only-for-data',
    category: 'Structure',
    rule: 'Arguments go in prose. Lists and tables only for data (names, measured numbers), with no bold-labeled bullets and no symmetric list of three.',
    tests: [manual('look at each list and table: does it hold data or is it opinion shaped as a table?')],
    cases: [
      {
        bad: '- **Velocidade:** mais rápido / - **Simplicidade:** menos comandos / - **Confiabilidade:** menos erros',
        good: 'Ficou mais rápido e eu apaguei uns quinze comandos, erro eu ainda tenho, mas são outros.',
        where: 'post',
      },
    ],
    research: [
      'Markdown in running text (bullets with a bold label, lists for arguments)',
      'Lists always of three, with symmetric items',
      'Comparison table for opinion',
    ],
  },
  {
    id: 'transplant-test',
    category: 'Structure',
    rule: 'No sentence fits in someone else\'s text: the case is João\'s own, not a famous company\'s nor a manual\'s explanation, and the reader leaves with something to use.',
    tests: [judge('transplant')],
    cases: [
      {
        bad: 'Empresas como a Shopify e a Stripe já usam agentes de IA para automatizar code review.',
        good: 'No projeto que eu mantenho, o /code-review pegou um null que passou por mim e por um colega no PR #212.',
        where: 'post',
      },
    ],
    research: [
      'Famous company example instead of the author\'s own case',
      'Credibility from textbook explanation instead of experience',
      'Generic topic with no personal reason',
      'Nothing the reader can use',
      'Old way against new way and escalating importance',
    ],
  },
  {
    id: 'concrete-detail',
    category: 'Structure',
    rule: 'Concrete, true detail: a date, a version, how long it took, an episode told in the past, a number that does not look made up.',
    tests: [judge('transplant')],
    cases: [
      {
        bad: 'Após a atualização, o desempenho melhorou significativamente.',
        good: 'Depois que eu atualizei pra 2.1 numa terça, o build caiu de uns 40 segundos pra 12.',
        where: 'post',
      },
    ],
    research: [
      'Concrete detail and time anchor (date, weekday, version, how long it took)',
      'Narrating in the past instead of the timeless present',
      'Round numbers that look made up (uns vinte minutos, meia dúzia, dois ou três, 23h47)',
      'Overly formal quotes and invented names',
    ],
  },
  {
    id: 'real-technical-example',
    category: 'Structure',
    rule: 'A real technical example (version, exact error, command), with no "basta", "é só", "just" or "simply" and no code comment narrating the obvious.',
    tests: [judge('technical-precision')],
    cases: [
      {
        bad: 'Primeiro, certifique-se de ter o Node.js instalado. Em seguida, basta configurar suas variáveis de ambiente.',
        good: 'Eu tava no Node 20.11 e o npm run build cuspia ERR_REQUIRE_ESM no astro.config.mjs.',
        where: 'post',
      },
    ],
    research: [
      'Generic technical example (no version, foo/bar, invented error)',
      '"Simplesmente", "basta", "é só", "fácil" in instructions',
      'Code comments that narrate the obvious',
    ],
  },
  {
    id: 'calibrated-context',
    category: 'Structure',
    rule: 'Write for one reader, a developer who does not know this subject. Explain once, briefly and in parentheses, only the terms central to the argument, never what every developer knows, and keep that context when cutting.',
    tests: [judge('context')],
    cases: [
      {
        bad: 'Eu liguei o RLS e o vazamento parou.',
        good: 'Eu liguei o RLS (a regra do Postgres que filtra quais linhas cada usuário enxerga) e o vazamento parou.',
        where: 'post',
      },
      {
        bad: 'Eu fiz o deploy (que é quando você publica o código no servidor) com o Git (um sistema de controle de versão).',
        good: 'Eu fiz o deploy direto do main.',
        where: 'post',
      },
    ],
    research: [],
  },
  {
    id: 'number-provenance',
    category: 'Structure',
    rule: 'Every number says how it was measured or where it comes from, and what it does not cover, and stays as measured instead of rounded into a nicer one.',
    tests: [judge('technical-precision')],
    cases: [
      {
        bad: 'O cache deixou a API 10x mais rápida.',
        good: 'Com o cache, o p95 da rota /courses caiu de 820 ms pra 95 ms no meu teste local, com 50 requisições.',
        where: 'post',
      },
    ],
    research: [],
  },
  {
    id: 'fidelity',
    category: 'Structure',
    rule: 'When republishing, every number, name and promise in the text is in the original post.',
    tests: [judge('fidelity')],
    cases: [{ bad: 'Mais de 300 apps vazaram dados por RLS (o post diz 170)', good: '170 apps expondo dados por RLS mal configurada', where: 'body' }],
    research: [],
  },

  // ---------- Voice ----------
  {
    id: 'first-person',
    category: 'Voice',
    authorRule: 6,
    rule: 'First person all the time (eu, meu, a gente; I, my), no rhetorical "we", and a direct "you" when giving advice.',
    tests: [lint('voice-first-person'), judge('voice')],
    cases: [
      {
        bad: 'O código gerado precisa de revisão porque a ferramenta erra em detalhes de segurança e de modelagem de dados.',
        good: 'Eu revisei o código que a IA gerou na minha startup e achei dois erros de segurança no meu banco.',
        where: 'deck',
      },
      {
        bad: 'Precisamos repensar a forma como usamos agentes.',
        good: 'Eu passei uns três meses mantendo 20 comandos e 45 agentes, e hoje eu uso uns quatro.',
        where: 'post',
      },
    ],
    research: ['6. First person all the time', 'Dense first person, no rhetorical "nós" (see rule 6)', 'Direct "você" when giving advice'],
  },
  {
    id: 'conversational-grammar',
    category: 'Voice',
    authorRule: 5,
    rule: 'Conversation grammar, not exam grammar: pra, tá, a gente, "tem" instead of "há", proclisis, and "porque", "se", "acho que". Never a deliberate spelling mistake.',
    langs: ['pt'],
    tests: [judge('voice')],
    cases: [
      { bad: 'Há duas formas de fazê-lo, e cada uma delas apresenta vantagens.', good: 'Tem dois jeitos de fazer isso e cada um tem lá suas vantagens.', where: 'post' },
    ],
    research: [
      '5. Conversational grammar, not exam grammar',
      'Textbook pronoun placement (enclisis and mesoclisis)',
      'Brazilian colloquial register (pra, tá, tô, a gente, tem por há, dá pra)',
      'Missing "porque", "se", "quando", "ia", "acho que"',
    ],
  },
  {
    id: 'take-a-side',
    category: 'Voice',
    rule: 'Take a side with personal conviction and say when you don\'t know or changed your mind, with no artificial balance, litotes or empty superlative.',
    tests: [judge('voice')],
    cases: [
      {
        bad: 'O harness é poderoso, mas workflows customizados também têm seu valor, e o ideal é encontrar um equilíbrio.',
        good: 'Pra mim o harness ganhou. Mantive só dois comandos.',
        where: 'post',
      },
    ],
    research: [
      'Taking a side with personal conviction (sempre, nunca, na real, eu acho, claro)',
      'Artificial balance (both sides, no position)',
      'Litotes ("não é raro", "não foi nada mau")',
      'Totalizers and superlatives (o mecanismo inteiro, de longe o mais, cada um dos, absolutamente)',
    ],
  },
  {
    id: 'conversational-voice',
    category: 'Voice',
    rule: 'Sound like a developer talking: asides, self-correction, a question left open, complaining and laughing at yourself (humor in small doses), a little looseness. Oral markers ("né", "tipo", "na real") only where João uses them, never sprinkled as decoration.',
    tests: [judge('voice')],
    cases: [
      {
        bad: 'Essa experiência foi extremamente enriquecedora e me trouxe aprendizados valiosos.',
        good: 'Confesso que fiquei meio puto, passei um fim de semana montando 45 agentes pra descobrir que o Claude já fazia aquilo.',
        where: 'post',
      },
      { bad: 'Tipo, o build ficou, né, bem mais rápido, tipo, muito.', good: 'O build caiu de 4 pra 1 minuto, e eu achei que tinha quebrado alguma coisa.', where: 'post' },
      { bad: 'Hired devs push AI code without reviewing it.', good: "I've seen hired devs push buggy AI code at more than one company.", where: 'body', lang: 'en' },
    ],
    research: [
      'Oral markers and reactions (né, tipo, aí, enfim, sei lá, putz, kkk, emoji inside the sentence)',
      'Asides, digressions and self-correction',
      'A real question, left open',
      'Complaining, being ironic and laughing at yourself',
      'A little looseness is human (tem um, muito, meio que, o fato de que, o melhor que eu já usei)',
    ],
  },

  // ---------- Translation ----------
  {
    id: 'rewrite-dont-translate',
    category: 'Translation',
    rule: 'Each language comes from the post in that language, rewritten: a long Portuguese sentence becomes several English ones, slang becomes slang, never a neutral word.',
    tests: [manual('read the EN and ES versions without looking at the PT one: do they sound written in that language or translated?')],
    cases: [{ bad: 'I made an improvised solution and it went badly', good: 'I hacked it together and it blew up', where: 'post', lang: 'en' }],
    research: [
      'Rewrite in the target language instead of translating (shining-through)',
      'The comma flips sign between PT and EN',
      'Slang flattened into a neutral word',
    ],
  },
  {
    id: 'localize-numbers',
    category: 'Translation',
    rule: 'Numbers, dates and currency in the format of the target language.',
    tests: [manual('look for 1.200,00 and 03/10 in the EN and ES versions')],
    cases: [
      {
        bad: 'The bill went from R$ 1.200,00 to R$ 340,00 on 03/10.',
        good: 'The bill dropped from about R$1,200 to R$340 (roughly $220 to $60) in early October.',
        where: 'post',
        lang: 'en',
      },
    ],
    research: ['Numbers, dates and currency without localization'],
  },
  {
    id: 'keep-local-specifics',
    category: 'Translation',
    rule: 'The EN and ES versions keep what is Brazilian (R$, Pix, TabNews, the Brazilian company) and explain it in a few words when needed, instead of swapping it for a US equivalent.',
    langs: ['en', 'es'],
    tests: [judge('localization')],
    cases: [
      {
        bad: 'I paid with Venmo and posted it on Hacker News.',
        good: 'I paid with Pix (the instant payment system everyone uses in Brazil) and posted it on TabNews.',
        where: 'post',
        lang: 'en',
      },
    ],
    research: [],
  },
  {
    id: 'natural-spanish',
    category: 'Translation',
    rule: 'Spanish with no Portuñol, no impersonal "se", no "es fundamental", and with the pronouns and adverbs a speaker uses.',
    langs: ['es'],
    tests: [manual('look for false friends (apagar, exquisito) and "se recomienda", "es fundamental" in the ES version')],
    cases: [
      {
        bad: 'En la actualidad, es fundamental automatizar el despliegue.',
        good: 'Yo automaticé el deploy después de romper producción un viernes.',
        where: 'post',
        lang: 'es',
      },
    ],
    research: [
      'Portunhol (PT and ES false friends)',
      'ES with impersonal "se", "es fundamental" and enumeration',
      'ES with too many adjectives and too few pronouns and adverbs',
    ],
  },

  // ---------- Social media ----------
  {
    id: 'open-with-a-fact',
    category: 'Social media',
    rule: 'Open with a technical fact or a scene from the post, never an empty hook, a label ("Opinião impopular", "Unpopular opinion") or a career announcement.',
    tests: [lint('hook-opener')],
    cases: [{ bad: 'Opinião impopular, eu acho que a IA não faz dev.', good: 'Eu escrevi 87% do código da minha startup com IA.', where: 'copy' }],
    research: [
      'Empty hook before "see more"',
      'Label with a colon ("Opinião impopular:", "Verdade dura:", "Aqui está o que aconteceu:")',
      'Announcement opening and career vocabulary (feliz em compartilhar, jornada, novo capítulo, grato a todos)',
    ],
  },
  {
    id: 'no-engagement-bait',
    category: 'Social media',
    rule: 'No request for engagement at the end ("O que você acha?", "What do you think?").',
    tests: [lint('engagement-bait')],
    cases: [{ bad: 'Eu migrei pro Postgres. O que você acha?', good: 'Eu migrei pro Postgres. Salva pra consultar depois.', where: 'copy' }],
    research: ['Bait closer ("E você, o que acha? 👇", "Concorda?")'],
  },
  {
    id: 'no-emoji-bullets',
    category: 'Social media',
    rule: 'No emoji as a line bullet.',
    tests: [lint('emoji-bullet')],
    cases: [{ bad: '\u{1F680} Menos comandos', good: 'Hoje eu uso dois comandos meus.', where: 'copy' }],
    research: ['Emoji as bullet (🚀 ✅ 💡 👉 👇)'],
  },
  {
    id: 'few-hashtags',
    category: 'Social media',
    rule: 'At most three hashtags, specific ones, at the end.',
    tests: [lint('hashtag-pile')],
    cases: [{ bad: 'Eu migrei.\n\n#IA #ClaudeCode #Produtividade #Inovação', good: 'Eu migrei.\n\n#claudecode', where: 'copy' }],
    research: ['Stack of generic hashtags'],
  },
  {
    id: 'real-paragraphs',
    category: 'Social media',
    rule: 'Real paragraphs, not one sentence per line ("Hoje?", "Resultado?").',
    tests: [manual('look at the LinkedIn post: is there a line with a single sentence, or a lone "Resultado?"?')],
    cases: [{ bad: 'Eu tinha 45 agentes. / 20 comandos. / Hoje? / Uso 2.', good: 'Eu tinha 45 agentes e 20 comandos, e hoje uso dois comandos e quase nenhum agente meu.', where: 'copy' }],
    research: ['Broetry (one sentence per paragraph, "Hoje?", "Resultado?")'],
  },
];
