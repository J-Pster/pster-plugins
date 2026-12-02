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
  'natural-title': {
    question: 'Every title (except a carousel cover, which repeats the post title) reads like something the author would say out loud to another developer: everyday words in spoken order, the subject first, a plain assertion or a plain "o que eu faria" sentence. A title with inverted or compressed word order ("Começando hoje, eu estudaria coisa de sênior desde cedo"), an abstract figure instead of the concrete thing ("multiplica o que você já é"), or a chain of tools or steps standing in for the point ("O Claude Code escreve, e lint, teste e hook conferem") fails.',
  },
  'no-narration': {
    question: 'Bodies give the proof (number, name, what broke, the consequence) in one or two sentences. Retelling events in the order they happened ("I knew X, then AI wrote, it broke, I asked, it broke again") fails.',
  },
  'technical-precision': {
    question: 'Where a technical term exists, the text uses it instead of a vague paraphrase or figure of speech ("an infra that doesn\'t crash or ruin you" fails, "scalable, maintainable infrastructure" passes). A senior developer would agree every sentence is technically correct. An analogy whose source is another abstract system (an orchestra, air traffic, a restaurant, city traffic) mapped piece by piece, instead of something the author handled, fails. Every identifier presented as part of a public tool the reader would run (a package in an install command, a public CLI subcommand or flag, a public SDK method or config key) exists for the version the post describes or the one current at its pubDate: it fails only when the reference positively lacks the name, or an install command names a package that exists only in another ecosystem\'s registry. The author\'s own or private names, third-party plugin or slash commands, tools the post calls retired, and docs that could not be found never fail.',
  },
  depth: {
    question: 'Every ## section of a post carries at least one outside fact with a number (a study, an official doc, an engineering post with data) linked to its source, next to the author\x27s own case, and the text says in its own words what that number means for the case or where it stops applying. A section with only the author\x27s opinion or anecdote, or a list of citations with no interpretation, fails. Depth is density, not length: a section that stacks three or more outside sources, or a citation that piles up sample size, model names and secondary numbers that do not change what the reader concludes, also fails. Carousels and short copy are exempt.',
  },
  transplant: {
    question: 'No sentence could be moved unchanged into another author\'s post about the same topic. Generic truths with no detail from this post fail. A post that sells its subject as the modern answer to an old way named only in general terms ("legacy tools", "the old way", "a slower era"), with freshness words as selling points ("modern", "next-generation", "keeps up") carrying the argument instead of the author\'s own case, fails. A comparison with the author\'s own past setup, a named tool or version, a dated event or concrete side-by-side features passes, and "today", "used to" or "now" alone never fail.',
  },
  'no-filler': {
    question: 'No sentence or phrase can be deleted without the reader losing information (warm-up sentences, restating the title, "I myself", closing summaries fail). An intro that promises checklist coverage ("o que é X, vantagens, desafios e boas práticas") fails, and so does a closing value add-on (collaboration, inclusion, "trata-se de pessoas") that the body never argued or tied to a concrete action. Read the first and the last paragraph in a row: the last paragraph, or a final section of any name, fails when it only restates the opening claim or re-lists points already made, adding no new fact, number, verdict, caveat, next step, CTA, follow-up or personal note (an intro that states the thesis never fails, and a closing section that answers the title\'s question with new reasoning passes). The last paragraph also fails when it hands the verdict to time or an unnamed future ("só o tempo dirá") with no position from the author and no event that would settle it. An anecdote fails when a setback is undone in the very next sentence and closes on a general, optimistic lesson ("o time saiu mais unido"); a self-critical lesson or an anecdote that ends on a problem still open passes.',
  },
  context: {
    question: 'A developer who does not know this subject can follow the argument: each term central to it is explained once and briefly (João puts the explanation in parentheses), terms that are not central and what every developer knows (git, API, deploy) are not explained, and no explanation the argument depends on was cut.',
  },
  voice: {
    question: 'It reads like a developer talking in first person (I, my startup, I\'ve seen), conversational register, not ad copy, not corporate, not a motivational post. Where it weighs positions it picks one or names when to pick each, instead of praising every side as valid and stopping there. A negative result about the author\'s own work gets the plain fact or number, not a wish ("would benefit from") or an understatement ("no small feat"). Advice given only through two or more suggestive frames ("you might want to consider", "it may be helpful to", "vale a pena considerar") with no direct instruction and no "I\'d do X" anywhere fails, while one frame next to direct advice passes.',
  },
  'scoped-claim': {
    question: 'A result the author saw (in the past, in their repo, with their numbers) is not turned into a present-tense rule about a whole category ("Subagentes reduzem pela metade o review"), and every causal certainty ("garante", "consequentemente", "inevitavelmente", "X leva a Y", "ensures") shows the mechanism or the measurement. A generic opinion with no number, or reasoning with "porque"/"because", does not fail.',
  },
  'no-strawman': {
    question: 'The text never rebuts an objection or rejects an option ("A tempting approach would be...", "Você pode pensar que...") that nobody raised in the post and that is not attributed to a real source. First-person stance disclaimers ("I\'m not saying", "Não tenho nada contra X") do not fail.',
  },
  'abstract-triad': {
    question: 'The text does not characterize things with series of three abstract or evaluative qualities ("faster, simpler, and more reliable", "clareza, velocidade e confiança") more than once in a paragraph or in consecutive sentences. Triads of names, products, commands, numbers, concrete parts or concrete actions, and a single isolated triad, do not fail.',
  },
  'voice-survival': {
    question: 'Comparing narrative paragraphs only (skip lists, code, commands): every first-person event or anecdote in the source (something the author did, saw, paid, broke) still appears in the text as something the author did or saw. It fails if one is missing, turned passive or impersonal, swapped for a statistic or a general claim, or lost a number, name or local detail. It also fails when the edit changed the stance: a strong negative in the source ("garbage", "hated", "a mistake", "puto") softened ("proved challenging"), hope, gratitude or a lesson the source lacks, a thesis or last paragraph moved to "it depends" or "both have merits", a scene or conversation that traces to nothing in the source (even with real names), or an `inline code` span that is not byte-equal to the source. A translated sentence that keeps the meaning and strength passes.',
    only: 'source',
  },
  'reply-shape': {
    question: 'When the text is a reply to someone else\'s post or comment, it goes straight to the author\'s own point in a few informal sentences, without praising or validating the other person first, restating their claim, a stock congratulation, or a closing "curioso pra saber como você...". A reply that only agrees or hands the other person\'s emotion back ("entendo sua frustração", "essa ansiedade é normal", "você está totalmente certo") and adds no first-person experience, fact, link or point of difference fails, while agreement that brings a concession or evidence ("concordo que X, mas comigo foi...") passes. Text that is not a reply passes.',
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
 * Where an example runs in the lint tests: a post paragraph, a post's frontmatter title (headline),
 * a carousel slide title or body, a generic republish copy block (linkedin.md), the LinkedIn post
 * (linkedin.md ## Post), the LinkedIn first comment, an Instagram caption (instagram.md), an X link post or thread (x.md), a Bluesky
 * short post or a Threads post (short-posts.md), the cta slide of carousel-<lang>.json, a Dev.to block with a code
 * fence (tabnews-devto.md), the caption of a carousel code slide whose code has "# comment" and
 * "users[name]", the two labels of a compare slide ("A / B"), or a six-slide deck.
 */
export type Where = 'post' | 'headline' | 'title' | 'body' | 'copy' | 'linkedin' | 'linkedin-comment' | 'instagram' | 'x' | 'x-thread' | 'short' | 'threads' | 'cta' | 'devto' | 'code-slide' | 'columns' | 'deck';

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
      {
        bad: 'O hook roda em 3 segundos. O motivo: o cache.',
        good: 'O hook roda em 3 segundos.\nPortuguês: https://joaopster.com/pt/blog/x/?utm_source=linkedin\nEspañol: https://joaopster.com/es/blog/x/?utm_source=linkedin',
        where: 'linkedin-comment',
      },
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
    rule: 'No em dash or en dash in any language (translation tends to inject them), and no stand-in for one ("--", a spaced hyphen between words). A parenthesis is often the best swap for an aside, since models rarely use them.',
    tests: [lint('dash', 'dash-substitute', 'dash-hyphen')],
    cases: [
      { bad: `O setup ${DASH} que levou meses ${DASH} ficou obsoleto em uma semana.`, good: 'O setup, que levou meses pra montar, ficou obsoleto em uma semana.', where: 'post' },
      { bad: 'O plano -- que ninguém queria -- foi pro ar na sexta.', good: 'O plano (que ninguém queria) foi pro ar na sexta.', where: 'post' },
      { bad: 'O plano - que ninguém queria - foi pro ar na sexta.', good: 'O plano, que ninguém queria, foi pro ar na sexta junto com a tradução pt-BR.', where: 'post' },
    ],
    research: ['Em dash (banned, and check again after translation)', 'Em dash injected by translation'],
  },
  {
    id: 'fewer-periods',
    category: 'Punctuation and rhythm',
    authorRule: 4,
    rule: 'Fewer periods, more commas: no period in the middle of a paragraph, in the description and in the text (João, 2026-12-01: "em português, ponto no meio de parágrafo não é normal"). Portuguese chains clauses with commas, so a period every few words reads as translated. Join them by the real relation (porque, quando, se, então, que, mas, só que), not by a chain of "e", and do not break the text into one-sentence paragraphs to dodge the period: a paragraph is a few clauses joined by commas, a little loose on grammar, and a new one starts only when the idea changes (João, 2026-12-01).',
    langs: ['pt'],
    tests: [lint('mid-paragraph-period'), manual(`${MEASURE_VOICE}, more "e" than subordinators is a warning`)],
    cases: [
      {
        bad: 'Criei um workflow com 20 comandos. Hoje o Claude Code faz quase tudo sozinho. O que mudou no harness e o que eu ainda uso por fora.',
        good: 'Criei um workflow com 20 comandos, só que hoje o Claude Code faz quase tudo sozinho, então fui ver o que mudou no harness e o que eu ainda uso por fora',
        where: 'post',
      },
      {
        bad: 'O teste falhou. O build quebrou e a gente teve que investigar e no fim era o fuso.',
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
    id: 'no-staged-reveal',
    category: 'Punctuation and rhythm',
    rule: 'No staged reveal: no question answered at once ("O resultado? Metade do custo."), no run of short fragments that start with the same word ("É método. É consistência.", "No warning. No dialog."), no "Stop X. Start Y.". State the fact in a normal sentence.',
    tests: [lint('staged-reveal')],
    cases: [
      { bad: 'Migrei tudo pro Postgres. O resultado? Metade do custo.', good: 'Migrei tudo pro Postgres e a conta caiu pela metade, de 80 pra 40 dólares por mês.', where: 'post' },
      { bad: 'Não foi sorte, foi treino. É método. É consistência.', good: 'Foi o contexto que o harness monta antes de cada chamada.', where: 'post' },
      { bad: 'Stop chasing likes. Start solving problems.', good: 'I moved the billing job to a queue, and the retries now take two minutes.', where: 'post', lang: 'en' },
    ],
    research: [],
  },
  {
    id: 'varied-rhythm',
    category: 'Punctuation and rhythm',
    rule: 'Vary the length of sentences, paragraphs and sections, and the shape of neighboring sentences. Parentheses, "!", "?" and "..." in the body are human: a post with none of them, or under about 0.5 parentheses per 1,000 words, reads like a model writing only with periods and commas.',
    tests: [manual(`${MEASURE_VOICE}, it prints a WARN line for flat rhythm (two of: under 10% short sentences, length deviation under 6, sections of nearly equal size) and for missing human punctuation`)],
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
    rule: 'No "it\'s not X, it\'s Y" or its variants ("rather than simply", "less like X and more like Y", "is more than a X, it\'s a Y", "no es solo un X, es"). State only the Y.',
    tests: [lint('contrast-not-x-but-y', 'contrast-en', 'contrast-frames')],
    cases: [
      { bad: 'Não é sobre a ferramenta. É sobre o processo.', good: 'A ferramenta mudou pouco, mudou como eu organizo o trabalho antes de abrir ela.', where: 'post' },
      { bad: 'O Claude Code hoje é menos uma ferramenta e mais um colega de time.', good: 'Hoje eu deixo o Claude Code rodar os testes e abrir o PR sozinho, eu só reviso.', where: 'post' },
      { bad: "It's not just about code, but design.", good: 'Design took me longer than the code.', where: 'post', lang: 'en' },
      { bad: "It's not a bug, it's a design choice.", good: 'The parser drops the last byte on purpose, so the checksum stays aligned.', where: 'post', lang: 'en' },
      { bad: 'We cache per request rather than simply relying on the CDN.', good: 'We cache per request, and the CDN only holds static assets.', where: 'post', lang: 'en' },
      { bad: 'No es solo una herramienta, es un colega de equipo.', good: 'Lo uso para correr los tests y abrir el PR.', where: 'post', lang: 'es' },
    ],
    research: ['Variants of "não é X, é Y" (menos X e mais Y, em vez de simplesmente, ", não Y")', 'Negation in two sentences ("Não é X. É Y.")'],
  },
  {
    id: 'formal-connective',
    category: 'Sentences',
    rule: 'At most one essay connective (além disso, no entanto, diante desse cenário, outrossim, moreover, furthermore) per text, and no claim flipped twice (", mas" and then "no entanto"). Use "mas", "e", "só que", "então", "but", "and".',
    tests: [lint('connective', 'connective-en', 'adversative-flip')],
    cases: [
      { bad: 'Além disso, o harness gerencia contexto.', good: 'O harness também gerencia o contexto sozinho.', where: 'post' },
      { bad: 'Moreover, the harness manages context.', good: 'The harness also manages context.', where: 'post', lang: 'en' },
      { bad: 'Diante desse cenário, o time revisou o fluxo inteiro.', good: 'Com o preço subindo assim, o time revisou o fluxo inteiro.', where: 'post' },
      { bad: 'O agente é rápido, mas erra. No entanto, com revisão, funciona.', good: 'O agente é rápido, mas erra, então eu reviso tudo antes de subir.', where: 'post' },
    ],
    research: ['Formal contrast in series (mas, porém, contudo, no entanto)', 'Formal connective density (além disso, no entanto, dessa forma, nesse sentido)'],
  },
  {
    id: 'label-as-subject',
    category: 'Sentences',
    rule: 'No label as the subject ("O segredo é", "A verdade é que", "The secret is") and no hinge phrase that sets up the point ("O primeiro passo é", "A boa notícia é que", "The key is"). State the thing.',
    tests: [lint('label-subject', 'hinge-pt', 'hinge-en', 'verdict-sentence')],
    cases: [
      { bad: 'O pulo do gato é deixar o agente planejar antes de codar.', good: 'Eu peço o plano antes do código, e só isso já cortou metade das idas e voltas.', where: 'post' },
      { bad: 'A boa notícia é que o cache resolveu, e o primeiro passo é medir.', good: 'Configurei o cache e medi antes e depois, a rota caiu de 800 ms pra 90 ms.', where: 'post' },
      { bad: 'The key is to measure before you cache.', good: 'I measured before caching, and the route went from 800 ms to 90 ms.', where: 'post', lang: 'en' },
      { bad: 'Coverage stays low on purpose. That asymmetry is the point.', good: 'I kept coverage low on the scripts folder because nothing there runs in production.', where: 'post', lang: 'en' },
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
    rule: 'No impersonal report voice (pode-se, percebe-se, infere-se, foi identificado, it was found) and no impersonal obligations with nobody doing anything ("é fundamental que", "é necessário"). Say who does what. An ordinary conversational passive is fine.',
    tests: [lint('impersonal', 'deontic-density')],
    cases: [
      {
        bad: 'É fundamental a promoção da educação digital nas empresas. Também é necessário que os gestores revisem seus processos.',
        good: 'Eu passei a rodar o lint antes de cada commit, porque o build quebrava sem aviso.',
        where: 'post',
      },
      {
        bad: 'It is essential to version your prompts. It\'s important to pin the model version in every repo.',
        good: 'I version my prompts in git and pin the model in the config.',
        where: 'post',
        lang: 'en',
      },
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
    rule: 'No Claude sincerity tic (genuinamente, honestamente, de fato, genuinely, honestly), no stock AI phrase ("ever-evolving", and the 2026 ones: load-bearing, gremlin for a bug, "uma ressalva honesta", "the real bottleneck"), no formulaic hedge ("could potentially", "details are limited") and no cluster of precision hedges with no first-person doubt (largely, typically, essentially).',
    tests: [lint('tic-sincerity', 'tic-en', 'hedge-en', 'tic-model-lexicon', 'authenticity-stamp-en', 'precision-hedge-en')],
    cases: [
      {
        bad: 'Tem um gremlinzinho no cache que só aparece em produção, e essa tag é load-bearing pro pipeline inteiro.',
        good: 'O bug só aparece em produção, quando o cache expira antes do login, e sem essa tag o pipeline não publica nada.',
        where: 'post',
      },
      {
        bad: 'The cache is largely responsible for the gain, and cold starts are typically under a second. The real bottleneck was the cache key.',
        good: 'I think the cache explains most of the gain, cold starts dropped from 1.4 s to roughly 300 ms after I changed the key.',
        where: 'post',
        lang: 'en',
      },
      { bad: 'Isso é genuinamente melhor que o setup antigo, e honestamente eu não esperava.', good: 'Ficou melhor que o setup antigo, e eu não esperava isso não.', where: 'post' },
      { bad: "Here's the thing, I migrated.", good: 'I migrated.', where: 'post', lang: 'en' },
      { bad: 'In the ever-evolving world of web development, teams must ship faster.', good: 'Claude Code changed three times since March, and each change broke my hooks.', where: 'post', lang: 'en' },
      { bad: 'This change could potentially impact build times.', good: 'The cold build went from 41 s to 58 s on my laptop after the change.', where: 'post', lang: 'en' },
    ],
    research: ['Claude\'s sincerity tics (genuinamente, honestamente, sinceramente, de fato, realmente)', 'EN list for translations (secondary, ages)'],
  },
  {
    id: 'announced-importance',
    category: 'Vocabulary',
    rule: 'Do not announce or grade importance (vale ressaltar, isso importa, isso ressalta a importância, reflete uma mudança mais ampla, it\'s worth noting, this matters, that\'s the whole point). Say the fact or its consequence.',
    tests: [lint('tic-importance', 'importance-verdict')],
    cases: [
      { bad: 'Vale ressaltar que os hooks continuam úteis.', good: 'Os hooks continuam úteis, eu uso um pra bloquear commit com segredo.', where: 'post' },
      { bad: 'A migração para o Worker reflete uma mudança mais ampla na forma como eu penso infraestrutura.', good: 'A migração para o Worker cortou o build de 4 minutos pra 40 segundos.', where: 'post' },
      { bad: 'The cache is shared across workers. This matters because a stale key poisons the others.', good: 'The cache is shared across workers, so a stale key written by one is read by all the others.', where: 'post', lang: 'en' },
      { bad: 'What I keep coming back to is how little of the harness I actually use.', good: 'I use two of the harness\'s eleven hooks, the secret scanner and the pre-push test run.', where: 'post', lang: 'en' },
    ],
    research: [
      'Announcing that it matters ("isso importa", "por que isso importa", "o que realmente importa")',
      'Announcement crutch and the "vale X" family (vale ressaltar, é importante destacar, cabe mencionar, vale lembrar)',
    ],
  },
  {
    id: 'vague-future-benefit',
    category: 'Vocabulary',
    rule: 'No vague look ahead, no benefit for the reader and no benefit without a cost. Say the concrete result and what it cost.',
    tests: [lint('tic-future-benefit', 'cost-free-benefit')],
    cases: [
      { bad: 'Dá pra automatizar o review sem perder qualidade.', good: 'Automatizei o review e no primeiro mês ele deixou passar dois bugs.', where: 'post' },
      { bad: 'Faster builds without sacrificing type safety.', good: 'Builds dropped from 4 minutes to 90 seconds, and tsc still runs in strict mode.', where: 'post', lang: 'en' },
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
    tests: [lint('vocab-inflated', 'vocab-en', 'copula-en', 'vocab-en-trend')],
    cases: [
      { bad: 'The intricate interplay between the cache and the database plays a key role.', good: 'The cache sits in front of Postgres, so a hit skips the 40 ms query.', where: 'post', lang: 'en' },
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
    id: 'ai-word-density',
    category: 'Vocabulary',
    rule: 'No cluster of Portuguese AI-marker words (especialmente, sobretudo, posteriormente, se tornou, destacando, promovendo, ressalta, em última análise, "Enquanto isso,"): two within 300 words is a warning. Use virou, depois, principalmente, or cut.',
    langs: ['pt'],
    tests: [lint('vocab-density-pt')],
    cases: [
      { bad: 'O Claude Code se tornou a ferramenta padrão do time, sobretudo depois dos hooks.', good: 'O Claude Code virou a ferramenta padrão do time depois que saíram os hooks.', where: 'post' },
    ],
    research: [],
  },
  {
    id: 'stock-narrative',
    category: 'Vocabulary',
    rule: 'No stock narrative phrasing in anecdotes: emotion containers ("a sense of", "the weight of", "a mix of X and Y"), "a poignant reminder of", the narrative words models overuse (palpable, unease, unspoken, amidst, grapple), the stock insomniac-desk opening ("três da manhã", "café frio", "cursor piscando") and an epiphany announced with a hinge ("foi aí que eu entendi", "a lição que fica"). Say the feeling plainly or show the event.',
    langs: ['en', 'pt'],
    tests: [lint('stock-narrative-en', 'stock-scene-pt', 'redemptive-arc-hinges')],
    cases: [
      {
        bad: 'São três da manhã, o café já esfriou e o cursor pisca na tela do terminal. Abri o log de produção e comecei a ler.',
        good: 'Às 9h14 o deploy falhou, o health check do Worker voltou 502 em 3 de 5 regiões, e quando abri o log achei a migration que não tinha rodado.',
        where: 'post',
      },
      {
        bad: 'O deploy quebrou a produção numa sexta. Foi aí que eu entendi que o problema nunca foi o código. A lição que fica é confiar no time.',
        good: 'O deploy quebrou a produção numa sexta, e quando fui ler o changelog vi que a 3.2 tinha mudado o default do pool, então voltei a versão e o bug do cache segue aberto.',
        where: 'post',
      },
      { bad: 'Amidst the release there was a palpable unease, a poignant reminder of the stakes.', good: 'During the release nobody had tested the rollback plan, so we picked the smaller change.', where: 'post', lang: 'en' },
    ],
    research: [],
  },
  {
    id: 'evaluative-adjective',
    category: 'Vocabulary',
    rule: 'Replace the adjective that judges (fundamental, significativo, incrivelmente, significant), the intensifier or superlative ("absolutamente essencial", "de longe o melhor"), the hype word (vibrante, disruptivo, insights valiosos), the pair of near-synonyms ("claro e objetivo", "clear and concise") and the 2026-era judgment words (quietly, dependable, steady, deliberate) with the data that justifies the judgment.',
    tests: [lint('vocab-evaluative', 'synonym-pair', 'vocab-era-en')],
    cases: [
      { bad: 'Uma solução incrivelmente prática e consistente.', good: 'Rodou 40 dias sem eu precisar mexer.', where: 'post' },
      { bad: 'É absolutamente essencial configurar o RLS, e o livro traz insights valiosos.', good: 'Sem RLS, qualquer usuário logado lia a tabela inteira.', where: 'post' },
      { bad: 'Uma experiência imersiva, com uma comunidade vibrante.', good: 'A plataforma mostra a nota de cada aula e a média da turma.', where: 'post' },
      { bad: 'O review dá um feedback claro e objetivo.', good: 'O review apontou o null do PR #212 antes do merge.', where: 'post' },
      { bad: 'The team quietly shipped a dependable fix.', good: 'The fix shipped on a Tuesday and ran 40 days without a restart.', where: 'post', lang: 'en' },
    ],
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
    tests: [lint('vague-phrase', 'stock-analogy-en'), judge('technical-precision')],
    cases: [
      { bad: 'Think of an API as a waiter in a restaurant.', good: 'The API returns the order list, and the front end renders it in under 200 ms.', where: 'post', lang: 'en' },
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
    rule: 'A short title with one strong fact from the post, no discovery verb, no formula ("Unlocking the Power of X", "Beyond X", "From X to Y"), no promise of a result to the reader ("Como reduzir X", "em 5 minutos", "tudo o que você precisa saber") and no "and what I learned".',
    tests: [manual('compare the title with the positive models in the research'), lint('payoff-promise-title', 'title-formula')],
    cases: [
      { bad: 'Desvendando o harness do Claude Code', good: 'Joguei fora 45 agentes que eu mesmo criei', where: 'headline' },
      { bad: 'Como reduzir o custo da AWS pela metade', good: 'Cortei a conta da AWS de 800 pra 390 dólares desligando três NAT Gateways', where: 'headline' },
      { bad: 'Unlocking the Power of Edge Caching', good: 'Edge caching cut our p95 from 900 ms to 120 ms', where: 'headline', lang: 'en' },
    ],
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
    id: 'natural-title',
    category: 'Titles',
    rule: '**João\x27s correction (3 carousel titles, 2026-11-30).** A title reads like João would say it out loud: everyday words in spoken order, the concrete thing instead of an abstract figure, the point instead of a chain of tools. On a summary slide, a plain "O que eu estudaria se estivesse começando hoje" passes (bad: "Começando hoje, eu estudaria coisa de sênior desde cedo").',
    tests: [judge('natural-title')],
    cases: [
      { bad: 'A IA multiplica o que você já é, pro bem e pro mal', good: 'A IA multiplica a qualidade do código que você mesmo escreveria', where: 'title' },
      { bad: 'O Claude Code escreve, e lint, teste e hook conferem', good: 'Não confie em .md pra garantir que a IA segue seu padrão', where: 'title' },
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
    rule: 'Every sentence carries information: no essay opening ("No mundo atual", an exclamation like "Ah, o eterno debate!"), no thesis roadmap, checklist agenda or section announcement ("Neste post vamos ver o que é X, vantagens e desafios", "In this section, we..."), no conclusion that repeats the opening ("In short", "Together, these..."), no moral at the end of a section, no verdict handed to time ("só o tempo dirá", "a questão segue em aberto"), no optimistic closer or unargued value add-on ("construir um futuro mais justo", "trata-se de pessoas").',
    tests: [judge('no-filler'), lint('exclamatory-opener', 'agenda-sentence', 'essay-cliche', 'summary-closer-en', 'summative-bundler', 'section-opener-en')],
    cases: [
      { bad: 'Ah, o eterno debate de tabs contra espaços!', good: 'O formatter decidiu tabs contra espaços faz dois anos, com 2 espaços.', where: 'post' },
      { bad: 'Neste post vamos ver o que é RLS, suas vantagens e desafios.', good: 'Só vou falar da policy de UPDATE, que foi onde o vazamento aconteceu.', where: 'post' },
      { bad: 'No mundo atual, aprender a programar virou questão de sobrevivência.', good: 'Em março eu desliguei o Copilot por duas semanas e medi quanto tempo cada PR levava.', where: 'post' },
      {
        bad: 'Mais do que tecnologia, trata-se de pessoas, e no fim a gente precisa construir juntos.',
        good: 'Se você usa o Claude no trabalho, desliga a chave de treino antes de colar código da empresa.',
        where: 'post',
      },
      {
        bad: 'Em um mundo cada vez mais dominado por agentes de IA, neste artigo vamos explorar como o harness evoluiu.',
        good: 'Abri meu ~/.claude ontem e tinha 20 comandos que eu não uso faz três meses.',
        where: 'post',
      },
      { bad: '...e o build caiu de 4 min pra 1 min. Isso mostra como simplificar o setup pode trazer ganhos reais.', good: '...e o build caiu de 4 min pra 1 min.', where: 'post' },
      {
        bad: 'Structured onboarding cut our ramp-up time in half.\n\nIn short, structured onboarding saves time, and a clear checklist and a buddy make new hires productive faster.',
        good: 'Structured onboarding cut our ramp-up time in half.\n\nIf you want to try it, copy the 12-item checklist from our repo and give the next hire a bug from the backlog on day two.',
        where: 'post',
        lang: 'en',
      },
      { bad: 'Together, these changes cut the review time and made the team more confident.', good: 'The hook cut review time from two days to four hours, and nobody asked for the old flow back.', where: 'post', lang: 'en' },
      {
        bad: '## Setting up the hook\n\nIn this section, we walk through setting up the hook.',
        good: '## So, is it the Evil Corp or not?\n\nI don\'t think so yet, since they still ship the opt-out and I tested it last week.',
        where: 'post',
        lang: 'en',
      },
      { bad: 'Se os agentes vão substituir o dev júnior, só o tempo dirá, e a questão segue em aberto.', good: 'Meu palpite é que em dois anos o dev júnior escreve menos código e revisa mais, e eu volto a medir isso em março.', where: 'post' },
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
    rule: 'No template block (TL;DR, Key takeaways, FAQ, myth vs fact, before and after, a "Conclusão" or "The bigger picture" section, a "Challenges and opportunities" bin). Labels and headings come from the subject.',
    tests: [lint('template-columns', 'template-heading')],
    cases: [
      { bad: 'Mito / Fato', good: 'A IA gera / Você decide', where: 'columns' },
      { bad: '## Conclusão', good: '## O que eu ainda não cacheio', where: 'post' },
      { bad: '## Challenges and opportunities', good: '## The hook I couldn\'t kill', where: 'post', lang: 'en' },
      { bad: '## The bigger picture', good: '## What broke on the second deploy', where: 'post', lang: 'en' },
    ],
    research: ['Template blocks (TL;DR, Principais aprendizados, FAQ, mito contra fato, antes e depois, o que vem por aí)'],
  },
  {
    id: 'lists-only-for-data',
    category: 'Structure',
    rule: 'Arguments go in prose. Lists and tables only for data (names, measured numbers), with no bold-labeled bullets, no symmetric list of three, and no repeated triads of abstract qualities inside sentences ("faster, simpler, and more reliable").',
    tests: [manual('look at each list and table: does it hold data or is it opinion shaped as a table?'), judge('abstract-triad')],
    cases: [
      { bad: 'The new setup is faster, simpler, and more reliable. It all comes down to focus, discipline and consistency.', good: 'It builds in four minutes instead of nine, and I deleted fifteen commands.', where: 'post', lang: 'en' },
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
    id: 'depth',
    category: 'Structure',
    rule: '**João\x27s correction (2026-12-01, "tá faltando profundidade").** A post carries what João lived, what he measured and what others measured: every section has at least one outside fact with a number and its linked primary source, interpreted for João\x27s case, never instead of it. **Second correction (2026-12-02, "deixou o texto tão quilométrico que ninguém vai ler").** Depth is density, not length: at most two outside sources per section (the one that carries the point and, when needed, the one that limits it), each in one sentence with the number that matters, and the rest of the research goes to "ideas left out". The research pass and its verifier are in `write-blog-post/references/depth.md`.',
    tests: [judge('depth')],
    cases: [
      {
        bad: 'Regra escrita em prosa a IA ignora, então eu passei a usar lint, que funciona muito melhor.',
        good: 'No IFScale (2025) o melhor de 20 modelos acertou 68% com 500 instruções, e no meu catálogo a IA pulava justamente as regras do fim, então passei a usar lint.',
        where: 'post',
      },
      {
        bad: 'No IFScale (Jaroslawicz et al., 2025) os autores deram até 500 instruções pra 20 modelos e o melhor seguiu 68%, o claude-sonnet-4 ficou em 42,9% e o claude-opus-4 em 44,6%, e a Datadog roda o Vale num repo com 20 mil PRs, e a GitLab deixa erro quebrar o job, e o site do Vale diz 70 ms contra 46 s.',
        good: 'No IFScale (2025), com 500 instruções o melhor modelo seguiu 68% delas e largou o resto sem avisar, então eu não sei qual regra a IA pulou até ler o post inteiro.',
        where: 'post',
      },
    ],
    research: [],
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
    rule: 'Concrete, true detail: a date, a version, how long it took, an episode told in the past, a number that does not look made up, never a made-up stand-in ("Imagine a startup", "Imagine uma empresa", "Marcus Chen, a senior backend engineer", Acme).',
    tests: [judge('transplant'), lint('stand-in-example')],
    cases: [
      { bad: 'Imagine a startup that ships three times a day.', good: 'In March I moved the backend to Node 22 and the cold start fell from 4.1 s to 1.3 s.', where: 'post', lang: 'en' },
      { bad: 'Imagine uma startup que faz deploy três vezes por dia e começa a perder pedidos.', good: 'Em março eu migrei o backend pro Node 22 e o cold start caiu de 4,1 s pra 1,3 s.', where: 'post' },
      { bad: 'Marcus Chen, a senior backend engineer, told me the migration took a week.', good: 'Rafael, who runs the backend at BidChex, told me the migration took nine days.', where: 'post', lang: 'en' },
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
    rule: 'A real technical example (version, exact error, command), with no "basta", "é só", "just" or "simply" and no code comment narrating the obvious or left over from a chat ("# Example usage", "# Import the necessary libraries").',
    tests: [judge('technical-precision'), lint('code-comment-boilerplate')],
    cases: [
      {
        bad: '```python\n# Example usage:\nprint(hashlib.sha256(b"post").hexdigest())\n```',
        good: '```python\n# o hash do slug vira a chave no R2\nprint(hashlib.sha256(b"post").hexdigest())\n```',
        where: 'post',
      },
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
    id: 'scoped-claim',
    category: 'Structure',
    rule: 'A result you saw stays scoped to where you saw it (your repo, your numbers, the times you tested), never a present-tense rule about a whole category, and every "garante", "consequentemente", "inevitavelmente", "ensures" shows the mechanism or the measurement.',
    tests: [judge('scoped-claim')],
    cases: [
      {
        bad: 'Subagentes reduzem pela metade o tempo de code review, o que consequentemente garante entregas mais rápidas.',
        good: 'No meu repo, com três subagentes, o review do PR #212 levou uns 20 minutos, antes levava uma hora.',
        where: 'post',
      },
    ],
    research: [],
  },
  {
    id: 'named-sources',
    category: 'Structure',
    rule: 'Every claim credited to others names the source and the year or links it ("especialistas apontam" and "studies show" fail), a famous name enters only when the paragraph needs its argument, a polished quote never comes from an unnamed "colleague", and no allusion credits an unnamed book or saying ("as a classic book puts it").',
    tests: [lint('vague-attribution', 'decorative-authority', 'unnamed-quote', 'vague-allusion')],
    cases: [
      { bad: 'As a classic book on distributed systems puts it, the network is never reliable.', good: 'Kleppmann says it plainly in Designing Data-Intensive Applications (2017), the network is never reliable.', where: 'post', lang: 'en' },
      { bad: 'Especialistas apontam que agentes de IA já são o padrão do mercado.', good: 'Na pesquisa do Stack Overflow de 2025, 84% dos devs disseram usar IA.', where: 'post' },
      { bad: 'Segundo o filósofo John Locke, isso rompe o contrato social.', good: 'Quando o Copilot sugeriu apagar a migration, eu li o diff linha por linha.', where: 'post' },
      {
        bad: '"This change fundamentally improves how our team collaborates," my colleague explained.',
        good: 'My colleague read the diff and said "huh, so that is why it is slow" before lunch.',
        where: 'post',
        lang: 'en',
      },
    ],
    research: [],
  },
  {
    id: 'no-strawman',
    category: 'Structure',
    rule: 'Do not argue with no one: never rebut an objection or reject an option ("A tempting approach would be...", "Você pode pensar que...") that nobody raised. Delete the defense, and if it guarded a real claim, state that claim.',
    tests: [lint('strawman-setup'), judge('no-strawman')],
    cases: [
      { bad: 'Você pode pensar que é só aumentar o timeout.', good: 'Eu aumentei o timeout pra 30 segundos e o erro continuou.', where: 'post' },
      { bad: 'A tempting approach would be to retry forever, but that would drop every session.', good: 'I set the retry limit to three, because the fourth attempt always hit the same expired token.', where: 'post', lang: 'en' },
    ],
    research: [],
  },
  {
    id: 'no-chat-residue',
    category: 'Structure',
    rule: 'No residue of the chat that drafted the text: assistant openers and offers ("Claro! Aqui está", "Certainly!", "Espero ter ajudado", "If you want, I can"), knowledge-cutoff stubs ("As of my last knowledge update", "Até a minha última atualização"), citation tokens and tracking tags (utm_source=chatgpt.com, oaicite, [cite: 1]), interface symbols in prose (arrows and approx signs as shorthand, status emoji, box drawing), and the marks a humanizer leaves (a word mixing Latin and Cyrillic letters, a thin space, "multi, tenant", "week-and", "Results?, mixed").',
    tests: [lint('chat-residue', 'chat-link-residue', 'unicode-residue', 'cleanup-residue')],
    cases: [
      { bad: 'As of my last knowledge update, Astro does not support server islands.', good: 'Astro 5 shipped server islands in December 2024, and I moved the blog to it in March.', where: 'post', lang: 'en' },
      { bad: 'Até a minha última atualização, o Bun ainda não suportava Windows.', good: 'Em março de 2026 a doc do Bun já listava suporte a Windows, e o build passou no meu notebook.', where: 'post' },
      { bad: 'O dеploy falhou na sexta.', good: 'O deploy falhou na sexta.', where: 'post' },
      { bad: 'The multi, tenant cache broke, and it shipped in a week-and it shows. Results?, mixed.', good: 'The multi-tenant cache broke, and it shipped in a week, and it shows. Results were mixed.', where: 'post', lang: 'en' },
      { bad: 'Claro! Aqui está uma versão mais enxuta do post.', good: 'O harness falhou duas vezes antes de eu trocar o modelo.', where: 'post' },
      { bad: 'Yes, on Postgres 16. I hope this helps!', good: 'Yes, on Postgres 16. On 15 the planner ignores the index.', where: 'post', lang: 'en' },
      {
        bad: 'O Pix passou o cartão em 2023 ([bcb.gov.br](https://www.bcb.gov.br/pix?utm_source=chatgpt.com)).',
        good: 'O Pix passou o cartão em 2023, como mostra o [relatório anual do Banco Central](https://www.bcb.gov.br/pix).',
        where: 'post',
      },
      { bad: 'O build caiu de 4 → 1 minuto.', good: 'O build caiu de 4 pra 1 minuto.', where: 'post' },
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
    rule: 'Take a side with personal conviction and say when you don\'t know or changed your mind, with no artificial balance, no praising every side as valid without choosing, no litotes or empty superlative.',
    tests: [judge('voice')],
    cases: [
      {
        bad: 'Both approaches are completely valid, and there is real wisdom on both sides of the monolith vs microservices debate.',
        good: "I'd stay on the monolith, we're three devs and deploy once a day.",
        where: 'post',
        lang: 'en',
      },
      {
        bad: 'O harness é poderoso, mas workflows customizados também têm seu valor, e o ideal é encontrar um equilíbrio.',
        good: 'Pra mim o harness ganhou, mantive só dois comandos.',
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

  {
    id: 'no-unasked-validation',
    category: 'Voice',
    rule: 'Do not validate a feeling the reader never expressed ("it\'s completely normal to feel frustrated", "you\'re not alone"). Say what happened or what to do.',
    langs: ['en'],
    tests: [lint('therapeutic-en')],
    cases: [
      {
        bad: "If you've been fighting this error for hours, it's completely normal to feel frustrated.",
        good: 'I fought this error for four hours before I saw the cache key changed on every run.',
        where: 'post',
        lang: 'en',
      },
    ],
    research: [],
  },
  {
    id: 'voice-survives-editing',
    category: 'Voice',
    rule: 'After any AI edit, polish or translation, every first-person event in João\'s draft is still something he did or saw, not turned passive or impersonal, not swapped for a statistic or a general claim, and with its numbers, names and local details intact.',
    tests: [judge('voice-survival')],
    cases: [
      {
        bad: 'The deploy failed twice before the missing environment variable was identified.',
        good: 'I broke the deploy twice before I noticed the env var was missing.',
        where: 'post',
        lang: 'en',
      },
    ],
    research: [],
  },

  // ---------- added in the second research round (2026-11-29) ----------
  {
    id: 'commit-to-a-verdict',
    category: 'Voice',
    rule: 'Commit to a verdict: do not announce that the subject is complex or "depends" without naming the condition ("é uma questão complexa", "não existe bala de prata"), do not settle on a stock middle ground ("o segredo está no equilíbrio", "nem oito nem oitenta"), say a negative result about your own work plainly ("would benefit from", "no small feat" fail), and give advice directly instead of only through suggestions ("you might want to consider").',
    tests: [lint('complexity-tokens', 'golden-mean-verdict', 'softened-verdict-en', 'indirect-advice-en'), judge('voice')],
    cases: [
      {
        bad: 'Escolher entre monolito e microsserviços é uma questão complexa, cheia de nuances, e não existe bala de prata.',
        good: 'Eu ficaria no monolito, porque com 3 devs e um deploy por dia microsserviço só adiciona rede e mais um pipeline pra quebrar.',
        where: 'post',
      },
      {
        bad: 'O problema não é a IA, é o excesso de confiança nela. Nem oito nem oitenta, o segredo está no equilíbrio.',
        good: 'Deixo o agente abrir o PR, mas leio o diff inteiro antes do merge, semana passada ele apagou um teste pra fazer a suíte passar.',
        where: 'post',
      },
      {
        bad: 'The migration script would benefit from better error handling, and getting the Worker to read from R2 was no small feat.',
        good: 'The migration script crashed on the first bad row and left half the users migrated, and getting the Worker to read from R2 took two days.',
        where: 'post',
        lang: 'en',
      },
      {
        bad: 'You might want to consider adding a retry before the job gives up. It may be helpful to explore a queue instead of a cron.',
        good: 'Add a retry before the job gives up. I\'d move this to a queue and drop the cron.',
        where: 'post',
        lang: 'en',
      },
      { bad: 'The setup is less than ideal and leaves something to be desired.', good: 'The outage stems from a missing index.', where: 'post', lang: 'en' },
    ],
    research: [],
  },
  {
    id: 'no-stock-slots',
    category: 'Voice',
    rule: 'No fixed evaluation slots ("oportunidades e desafios", a "por um lado / por outro lado" balance filled with benefícios and desafios). Name the concrete gain and the concrete problem, and say which one wins for you.',
    langs: ['pt'],
    tests: [lint('opportunities-challenges-pair', 'on-one-hand-slots')],
    cases: [
      {
        bad: 'Os devs têm se deparado com oportunidades e desafios. Por um lado, os agentes oferecem maior eficiência e agilidade. Por outro lado, trazem desafios de segurança e privacidade.',
        good: 'O agente cortou meu tempo de revisão pela metade, mas vazou um token num log, e por isso não uso mais ele em repo com secret.',
        where: 'post',
      },
    ],
    research: [],
  },
  {
    id: 'dated-present',
    category: 'Structure',
    rule: 'The text\'s present is its pubDate: no claim anchored to an older year as if it were still current ("As of 2024, Astro 5 is still in beta" in a 2026 post), and no date placeholder ("2025-XX-XX", "[date]"). Check versions, prices and beta status against a source dated near the pubDate.',
    tests: [lint('stale-present', 'date-placeholder')],
    cases: [
      { bad: 'As of 2024, Astro 5 is still in beta, so I kept the blog on Astro 4.', good: 'Astro 5 shipped in December 2024, and I moved this blog to it the next spring.', where: 'post', lang: 'en' },
      { bad: 'Última atualização em 2025-XX-XX.', good: 'Atualizei este post em 20 de novembro de 2026.', where: 'post' },
    ],
    research: [],
  },
  {
    id: 'alt-text',
    category: 'Structure',
    rule: 'Alt text and captions say what is in the image and why it is in the post, without a meta opener ("Essa imagem mostra", "Fotografia de") or a mood verdict ("transmitindo uma sensação de paz").',
    langs: ['pt'],
    tests: [lint('alt-text-no-mood')],
    cases: [
      {
        bad: '![Essa imagem mostra uma praia ao pôr do sol, transmitindo uma sensação de paz e tranquilidade.](./praia.jpg)',
        good: '![Painel de progresso do curso de AWS no celular, com 31 de 234 aulas lidas e o botão Continuar na aula 5.1](./progresso.png)',
        where: 'post',
      },
    ],
    research: [],
  },
  {
    id: 'sources-resolve',
    category: 'Structure',
    rule: 'Every link, identifier, quote and package opens the exact item it claims: links resolve (no 404 or 410), a DOI or arXiv id lands on the cited title and year, a quote is found verbatim in the cited work, every package in an install command exists on its registry, and every API in a snippet shown as current exists in the version the post states. No placeholder identifier ("rbca.2021.xxxx", "REsp 1.234.567/XX").',
    tests: [
      manual('run scripts/check-sources.ts on the post (it lists every link that fails and every npm package that is not on the registry), open the 401/403/429 links by hand, search each quote verbatim in the cited work, and check each API in a snippet against the changelog of the version the post states'),
      lint('source-placeholder'),
    ],
    cases: [
      {
        bad: 'O estudo de Silva et al. (2021) cortou 40% das falhas (https://doi.org/10.5753/rbca.2021.xxxx).',
        good: 'O repositório que eu uso é o https://github.com/Yeachan-Heo/oh-my-claudecode, e o 84% vem da pesquisa do Stack Overflow de 2025 (https://survey.stackoverflow.co/2025/ai).',
        where: 'post',
      },
      { bad: 'O STJ já decidiu isso no REsp 1.234.567/XX, Rel. Min. XXX.', good: 'O STJ decidiu isso no REsp 1.810.444/SP, em 2021.', where: 'post' },
    ],
    research: [],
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
    id: 'platform-fit',
    category: 'Social media',
    rule: 'Each republish file fits where it is published: no Markdown where it shows as plain text (LinkedIn, Instagram, X, Bluesky, Threads, a carousel label), "link na bio" only on Instagram, "link in the comments" only on LinkedIn, "swipe" only where there are slides, no pointer to a link the block does not have, and no unfilled placeholder ("[link do vídeo]").',
    tests: [lint('unrendered-markdown', 'format-mismatched-directive', 'dangling-link-pointer')],
    cases: [
      { bad: '**Lesson 1** Ship small. I lost a week to one 2,000-line PR.', good: 'Lesson one, ship small. I lost a week to one 2,000-line PR.', where: 'copy', lang: 'en' },
      { bad: 'Post completo no meu blog, link na bio. Assista aqui [link do vídeo].', good: 'O post completo tá no blog, link no primeiro comentário.', where: 'copy' },
      { bad: 'O post completo tá no blog, link nos comentários.', good: 'Post completo no meu blog, link na bio.', where: 'instagram' },
      { bad: 'O checklist completo tá no link abaixo.', good: 'O checklist completo tá em https://joaopster.com/pt/blog/x', where: 'copy' },
      { bad: '**A IA gera** / Você decide', good: 'A IA gera / Você decide', where: 'columns' },
      { bad: 'O passo a passo tá na [doc do Supabase](https://supabase.com/docs).', good: 'O passo a passo tá na doc do Supabase, em supabase.com/docs.', where: 'body' },
      { bad: 'Arrasta pro lado pra ver os 3 erros. https://joaopster.com/pt/blog/x', good: 'Os 3 erros que eu cometi tão no post: https://joaopster.com/pt/blog/x', where: 'short' },
      { bad: 'Roda em 3 minutos, o vídeo tá aqui [link do vídeo].', good: 'Roda em 3 minutos antes de cada push.', where: 'code-slide' },
      { bad: 'O exemplo completo tá em [link do repo].', good: 'O exemplo completo tá em https://github.com/joaopster/exemplo.', where: 'devto' },
    ],
    research: [],
  },
  {
    id: 'no-platform-ask',
    category: 'Social media',
    rule: 'The LinkedIn post and cta slide never ask for a comment, a repost or a DM (at most one save or follow ask). The Instagram caption and cta slide never ask for comments, tags, likes or shares, only "Salva pra consultar depois".',
    tests: [lint('platform-engagement-ask')],
    cases: [
      { bad: 'The sources and my setup are on the blog. Repost it for your team.', good: 'The sources and my setup are on the blog. Save it for later.', where: 'cta', lang: 'en' },
      { bad: 'Eu medi o tempo de review. Comente aqui qual ferramenta você usa.', good: 'Eu medi o tempo de review. Salva pra consultar depois.', where: 'instagram' },
      {
        bad: 'O Stryker gera um relatório em HTML. Compartilhe com quem revisa PR.',
        good: 'O Stryker compartilha o relatório em HTML e o Fowler comenta isso. Quem curte TypeScript vai reconhecer o padrão.',
        where: 'instagram',
      },
      {
        bad: 'Comment below with your setup.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        good: 'Comment density in the generated code dropped by half.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin&utm_medium=social',
        where: 'linkedin',
        lang: 'en',
      },
      {
        bad: 'I cut my review time in half with one hook. Let me know how you do it.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        good: 'I cut my review time in half with one hook.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        where: 'linkedin',
        lang: 'en',
      },
    ],
    research: [],
  },
  {
    id: 'linkedin-link-in-post',
    category: 'Social media',
    rule: 'The LinkedIn post ends with the EN blog URL alone on its last line (João, 2026-11-29), and the cta slide does not send readers to the comments. The first comment opens with one extra fact from the post, then the PT and ES links. Every blog link João posts himself on LinkedIn and Discord carries ?utm_source=<network>.',
    tests: [lint('linkedin-link-placement', 'first-comment-fact', 'missing-utm')],
    cases: [
      {
        bad: 'I cut my review time in half with one hook. The full post is on my blog.',
        good: 'I cut my review time in half with one hook. The full post is on my blog.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        where: 'linkedin',
        lang: 'en',
      },
      { bad: 'The sources are on the blog. Link in the comments.', good: 'The sources are on the blog, linked in the post text.', where: 'cta', lang: 'en' },
      {
        bad: 'https://joaopster.com/pt/blog/x/?utm_source=linkedin',
        good: 'O hook roda em 3 segundos.\nPortuguês: https://joaopster.com/pt/blog/x/?utm_source=linkedin',
        where: 'linkedin-comment',
      },
      {
        bad: 'O hook roda em 3 segundos.\nPortuguês: https://joaopster.com/pt/blog/x/',
        good: 'O hook roda em 3 segundos.\nPortuguês: https://joaopster.com/pt/blog/x/?utm_source=linkedin',
        where: 'linkedin-comment',
      },
    ],
    research: [],
  },
  {
    id: 'short-post-shape',
    category: 'Social media',
    rule: 'Each Bluesky short post fits 300 graphemes and ends with the post URL on its last line, never in a reply; in a Bluesky thread only the last post carries the URL. The Threads post has at most 500 characters, one topic tag and no generic question ("O que vocês acham?") or request for replies.',
    tests: [lint('x-link-last', 'threads-post-shape')],
    cases: [
      {
        bad: 'Eu cortei 40% do tempo de CI com um cache do Claude Code. Link na resposta.',
        good: 'Eu cortei 40% do tempo de CI com um cache do Claude Code.\nhttps://joaopster.com/pt/blog/x/',
        where: 'short',
      },
      {
        bad: 'Eu cortei 40% do tempo de CI com um cache. O que vocês acham? #ci #devops',
        good: 'Eu cortei 40% do tempo de CI com um cache. Quem mais mede o CI por etapa? #ci',
        where: 'threads',
      },
      {
        bad: 'Eu cortei 40% do tempo de CI com um cache. O que vocês acham? #ci',
        good: 'Eu cortei 40% do tempo de CI com um cache. O que vocês acham de medir o CI por etapa? #ci',
        where: 'threads',
      },
    ],
    research: [],
  },
  {
    id: 'x-post-shape',
    category: 'Social media',
    rule: 'X has its own file (x.md). Each link post (a block under `## Post`) fits 280 characters (each URL counts as 23) and ends with the blog URL (with ?utm_source=x) alone on its last line. Each thread (`## Fio EN 1`, `## Fio EN 2`), published as its own conversation on another day, has one code block per post, each within 280 characters, no link in the first post (in practice the only one most people see) and the blog URL on the last line of the last post.',
    tests: [lint('x-post-shape')],
    cases: [
      {
        bad: 'Eu cortei 40% do tempo de CI com um cache do Claude Code. Link na resposta.',
        good: 'Eu cortei 40% do tempo de CI com um cache do Claude Code.\nhttps://joaopster.com/pt/blog/x/?utm_source=x',
        where: 'x',
      },
      {
        bad: 'Eu cortei 40% do tempo de CI com um cache do Claude Code: https://joaopster.com/pt/blog/x/\n---\nO cache guarda o node_modules por hash do lockfile.\n---\nO post tem o workflow inteiro.\nhttps://joaopster.com/pt/blog/x/',
        good: 'Eu cortei 40% do tempo de CI com um cache do Claude Code.\n---\nO cache guarda o node_modules por hash do lockfile.\n---\nO post tem o workflow inteiro.\nhttps://joaopster.com/pt/blog/x/',
        where: 'x-thread',
      },
    ],
    research: [],
  },
  {
    id: 'no-unicode-styling',
    category: 'Social media',
    rule: 'Plain letters, never Unicode "bold" or "italic" generators: screen readers and search do not read them as words.',
    tests: [lint('unicode-styled-text')],
    cases: [{ bad: '\u{1D5D8}\u{1D5F0} migrei pro Postgres.', good: 'Eu migrei pro Postgres.', where: 'instagram' }],
    research: [],
  },
  {
    id: 'no-stock-social-frame',
    category: 'Social media',
    rule: 'No stock LinkedIn frame or CTA ("Read that again.", "Let that sink in.", "Full stop.", "Follow for more", "Comenta GUIA que eu te mando"). A real closing question or a P.S. is fine.',
    tests: [lint('stock-social-frame')],
    cases: [
      { bad: 'Comenta GUIA que eu te mando o checklist.', good: 'O checklist completo tá no post do blog.', where: 'copy' },
      { bad: 'I moved to Postgres. Read that again.', good: 'I moved to Postgres and the bill fell by half.', where: 'copy', lang: 'en' },
    ],
    research: [],
  },
  {
    id: 'direct-replies',
    category: 'Social media',
    rule: 'A reply to a post or comment goes straight to João\'s point in a few informal sentences, without praising the author first, restating their claim, a stock congratulation or a closing "curioso pra saber como você...".',
    tests: [lint('reply-stock'), judge('reply-shape')],
    cases: [
      {
        bad: 'Que reflexão importante! Curioso pra saber como você lida com isso no seu time.',
        good: 'Passei por isso ano passado com o Supabase, migra logo que dói menos.',
        where: 'copy',
      },
    ],
    research: [],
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
    rule: 'No hashtag in the LinkedIn post (the topic words go in the text). Elsewhere at most three, specific ones, at the end.',
    tests: [lint('hashtag-pile', 'linkedin-hashtag')],
    cases: [
      { bad: 'Eu migrei.\n\n#IA #ClaudeCode #Produtividade #Inovação', good: 'Eu migrei.\n\n#claudecode', where: 'copy' },
      {
        bad: 'I moved our CI to Claude Code hooks.\n\n#claudecode\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        good: 'I moved our CI to Claude Code hooks.\n\nhttps://joaopster.com/blog/x/?utm_source=linkedin',
        where: 'linkedin',
        lang: 'en',
      },
    ],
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
