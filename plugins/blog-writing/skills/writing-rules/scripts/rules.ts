// Deterministic AI-tell rules for João's prose. Each rule is one "unit test" over a text segment.
// Every rule id belongs to one entry of catalog.ts, whose bad and good examples are this rule's
// fixtures (catalog.test.ts), and the evidence lives in ../references/research.md.
import { plainText } from './extract.ts';
import type { Doc, DocRule, Finding, Format, Lang, Role, Rule, Segment, Severity } from './types.ts';

/** Em dash and en dash, built from code points so this file has none of them literally. */
const DASHES = String.fromCharCode(0x2014, 0x2013);

/** Word-bounded, Unicode-aware alternation (JS \b ignores accented letters). */
function words(...alternatives: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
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
  /** Match inside quoted text too (for rules about the quote itself). */
  keepQuotes?: boolean;
  /** Drops a hit when its sentence or the next one has this (e.g. a year next to "estudos mostram"). */
  allowNearby?: RegExp;
}

/** Quoted text is someone else's words or an example of a phrase to avoid, not João's prose. */
export function withoutQuotes(text: string): string {
  return text.replace(/"[^"]*"|“[^”]*”/g, '"…"');
}

/** The hit's sentence plus the next one, from the hit to the second sentence end. */
function sentenceWindow(text: string, index: number): string {
  const start = Math.max(text.lastIndexOf('. ', index), text.lastIndexOf('? ', index), text.lastIndexOf('! ', index)) + 1;
  const ends = [...text.slice(index).matchAll(/[.!?](?:\s|$)/g)];
  const end = ends.length > 1 ? index + ends[1].index! + 1 : text.length;
  return text.slice(start, end);
}

function pattern(spec: PatternSpec): Rule {
  return {
    ...spec,
    test: (segment) => {
      const text = spec.keepQuotes ? segment.text : withoutQuotes(segment.text);
      const flags = spec.re.flags.includes('g') ? spec.re.flags : `${spec.re.flags}g`;
      return [...text.matchAll(new RegExp(spec.re.source, flags))]
        .filter((m) => !spec.allow?.test(m[0]))
        .filter((m) => !spec.allowNearby?.test(sentenceWindow(text, m.index!)))
        .map((m) => m[0]);
    },
  };
}

/** Horizontal bar U+2015, a dash look-alike, built from its code point like DASHES. */
const BAR = String.fromCharCode(0x2015);

/** Short-form and general text: carousels, republish copy and plain .txt. */
const SHORT: Format[] = ['carousel', 'copy', 'text'];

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
    id: 'dash-substitute',
    severity: 'error',
    re: new RegExp(`(?<=[\\p{L}\\p{N})"”]) +(?:-{2,3}|${BAR}) +(?=[\\p{L}\\p{N}("“])|${BAR}`, 'gu'),
    message: 'Dash stand-in ("--", "---" or a horizontal bar between words).',
    fix: 'Rewrite with a comma, parentheses or a period (a parenthesis is often the best swap for an aside).',
  }),
  pattern({
    id: 'dash-hyphen',
    severity: 'warning',
    re: /(?<=[\p{L})"”]) - (?=[\p{L}("“])/gu,
    message: 'Spaced hyphen used as a dash between words.',
    fix: 'Rewrite with a comma, parentheses or a period.',
  }),
  pattern({
    id: 'unicode-residue',
    severity: 'error',
    re: /[─-╿≈→✅❌⚠\u{1F680}\u{1F9E0}\u{1F539} ]|[0-9#*]️?⃣|(?<!\p{L})(?=\p{L}*\p{Script=Latin})(?=\p{L}*[\p{Script=Cyrillic}\p{Script=Greek}])\p{L}+/gu,
    message: 'Chat-interface symbol or humanizer residue in prose (box drawing, arrow or approx sign as shorthand, status emoji, keycap digit, a thin space, a word mixing Latin with Cyrillic or Greek letters).',
    fix: 'Write it in words: "cerca de", "virou", "passou de X pra Y", or drop the emoji.',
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
    id: 'cost-free-benefit',
    severity: 'warning',
    re: words(
      'without (?:sacrificing|compromising|giving up)',
      'without (?:losing|requiring) (?:any )?(?:quality|control|performance|flexibility|productivity|security|safety|simplicity|readability|speed)',
      'sin (?:sacrificar|perder|renunciar a|comprometer)',
      'sem sacrificar',
      'sem (?:perder|exigir) (?:(?:a|o|em|de) )?(?:qualidade|controle|desempenho|performance|flexibilidade|produtividade|segurança|simplicidade|legibilidade|velocidade)',
    ),
    message: 'Benefit sold by denying its cost ("without sacrificing", "sem perder qualidade").',
    fix: 'Say the measured result and what it cost, or say the result and stop.',
  }),
  pattern({
    id: 'importance-verdict',
    severity: 'warning',
    re: words(
      // English: grading what was just said
      'this matters', 'matters because', 'matters (?:more than|most)', '(?:the|this|that) (?:distinction|difference) matters',
      "(?:that|it) matters(?=[.!])", 'just as important', "that['’]?s the (?:whole|real) (?:point|reason)",
      // performed reflection (deslop.ink 2026, Claude Opus 5 vs human: 66x and 74x)
      'what I keep coming back to', "that['’]?s it\\.\\s+that['’]?s the whole thing",
      // the main verb underlines instead of saying (EN, PT, ES)
      '(?:this|that|it|which|the (?:result|approach|case|data|finding|change|outcome)) (?:underscores|underscored|showcases|emphasizes|emphasized)',
      '(?:this|that|it|which|the (?:result|approach|case|data|finding|change|outcome)) (?:highlights|highlighted) (?:how|that|the (?:importance|need|value|role))',
      '(?:isso|isto|o que|o resultado|ess[ea] (?:abordagem|caso|resultado|dado)|est[ea] (?:abordagem|caso|resultado|dado)) (?:ressalta|enfatiza|destaca|evidencia|sublinha) (?:a importância|como|que|o quanto)',
      '(?:esto|eso|lo que|el resultado|este (?:enfoque|caso|resultado)|esta (?:estrategia|decisión)) (?:subraya|enfatiza|destaca|realza|pone de (?:manifiesto|relieve)) (?:la importancia|cómo|que)',
      // importance borrowed from a vague trend (PT)
      '(?:reflete|refletem|marca|marcam|representa|representam|simboliza|simbolizam|faz parte de|fazem parte de) (?:uma |um )?(?:mudança|tendência|movimento|virada|transformação) (?:mais ampl[ao]|maior)',
    ),
    message: 'Verdict on importance instead of the consequence ("this matters", "isso ressalta a importância", "reflete uma mudança mais ampla").',
    fix: 'State the consequence itself.',
  }),
  pattern({
    id: 'tic-en',
    severity: 'error',
    langs: ['en'],
    re: words('genuinely', 'honestly', 'frankly', "it'?s worth noting", "here'?s the thing", "let'?s dive", 'delve', 'tapestry', 'testament to', 'game[- ]changer', "in today'?s", 'excited to share', 'thrilled to', 'needless to say', 'at the end of the day', 'the real question', 'ever[- ]evolving', 'ever[- ]changing'),
    message: 'Stock phrase typical of AI text in English.',
    fix: 'Delete it or replace it with the concrete fact.',
  }),
  pattern({
    id: 'hedge-en',
    severity: 'warning',
    langs: ['en'],
    re: words('(?:could|may|might|can) potentially', 'potentially', 'can vary depending on(?: the specific)?', 'may provide', 'need not', 'not necessarily', 'does not establish',
      'details (?:are|remain) (?:limited|scarce|sparse)', 'not widely (?:documented|reported|known)', 'based on (?:the )?available information', 'limited (?:public )?information is available'),
    message: 'Formulaic impersonal hedge.',
    fix: 'Say what you measured, or who is unsure and why.',
  }),
  pattern({
    id: 'therapeutic-en',
    severity: 'warning',
    langs: ['en'],
    re: words(
      "it[’']?s (?:(?:completely|totally|perfectly|entirely|absolutely) )?(?:normal|okay|ok|fine|understandable|natural|valid) (?:to feel|if you feel|to be (?:frustrated|confused|overwhelmed|anxious|scared|stuck|lost))",
      'your (?:frustration|feelings?|concerns?) (?:is|are) (?:completely |totally |perfectly )?(?:valid|understandable|normal)',
      'I (?:(?:completely|totally|fully) )?understand how (?:frustrating|hard|difficult|overwhelming|stressful|confusing|painful|annoying)',
      "you[’']?re (?:definitely |certainly )?not (?:alone|imagining (?:it|things)|broken|crazy|the only one)",
      "it[’']?s not your fault",
    ),
    message: 'Validates a feeling the reader never expressed.',
    fix: 'Say what happened or what to do.',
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
    re: /(?:\bnot just\b[^.]{1,60}\bbut\b)|(?:\bit'?s not (?:just |only )?about\b)|(?:\bmore than just\b)|(?:\bisn'?t [^.]{1,30}\. It'?s\b)|(?:(?<![\p{L}\p{N}_])(?<!(?:if|when|unless|whether|because|since|while|once) )(?:it['’]s not|it is not|it isn['’]t|this isn['’]t|that isn['’]t)(?![\p{L}\p{N}_])[^.,;:!?\n]{1,40}, (?:it['’]s|it is|this is)(?![\p{L}\p{N}_]))/giu,
    message: 'Corrective contrast ("not just X but Y", "it\'s not X, it\'s Y").',
    fix: 'State Y directly.',
  }),
  pattern({
    id: 'contrast-frames',
    severity: 'warning',
    langs: ['en', 'es'],
    re: words(
      'rather than (?:merely|simply|just)',
      'not (?:simply|merely|just) an?',
      'the [\\p{L}-]+ is not (?:simply|merely|just)',
      'less (?:like|about) [^.]{1,60}? (?:and )?more (?:like|about)',
      "is (?:more than (?:just )?an?|not just an?) [^.,;]{1,40}, it(?:'|’)?s",
      'is (?:more than (?:just )?an?|not just an?) [^.,;]{1,40}, it is',
      'en (?:lugar|vez) de simplemente',
      'no es (?:solo|sólo|simplemente|solamente) una? [^.;]{1,40}, es',
      'es más que una? [^.,;]{1,40}, es',
      'menos (?:una?|como) [^.]{1,40}? y más',
    ),
    message: 'Contrast frame that denies an X nobody proposed ("rather than simply", "less like X and more like Y").',
    fix: 'State only Y.',
  }),

  // ---------- connectives, vocabulary, register ----------
  pattern({
    id: 'connective',
    severity: 'warning',
    langs: ['pt'],
    re: words('além disso', 'no entanto', 'dessa forma', 'desse modo', 'nesse sentido', 'nesse contexto', 'nesse cenário', 'ademais', 'contudo', 'todavia', 'entretanto', 'em suma', 'em resumo', 'em conclusão', 'diante do exposto',
      'diante disso', 'diante d(?:esse|este|essa|esta) (?:cenário|realidade|contexto|quadro|perspectiva)', 'por conseguinte', 'outrossim', 'destarte', 'posto isso', 'sob esse viés', 'nessa ótica',
      'em primeiro lugar, é (?:importante|necessário|fundamental) (?:destacar|ressaltar|salientar)'),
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
    re: words(
      'fundamental', 'essencial', 'crucial', 'significativ[oa]s?', 'incrivelmente', 'extremamente', 'silenciosamente',
      'notavelmente', 'enormemente',
      'talvez (?:o|a|os|as) (?:\\p{L}+ )?(?:mais|maior(?:es)?|melhor(?:es)?)',
      'de longe (?:o|a|os|as) (?:\\p{L}+ )?(?:mais|maior(?:es)?|melhor(?:es)?)',
      '(?:o|a|os|as) mais populares?',
      'cada um(?:a)? d(?:os|as) [^.!?\\n]{1,60}?(?:exatamente|precisamente)',
      'insights? (?:valios[oa]s?|relevantes?|preciosos?)', 'vis(?:ão|ões) abrangentes?', 'debates? acalorados?',
      'contagiantes?', 'acalorad[oa]s?', 'imersiv[oa]s?', 'harmonios[oa]s?', 'harmoniosamente', 'envolventes?', 'vibrantes?',
      'revolucion\\p{L}*', 'transformador(?:a|es|as)?', 'disruptiv[oa]s?', 'fascinantes?', 'incompar[aá]ve(?:l|is)', 'inestim[aá]ve(?:l|is)',
      'aprofundamentos?', 'espero que (?:esta|essa) mensagem (?:o|a|te|lhe) encontre bem',
    ),
    message: 'Evaluative adjective, intensifier or hype word in place of the data.',
    fix: 'Replace it with the number or the fact that justifies the judgment.',
  }),
  pattern({
    id: 'synonym-pair',
    severity: 'warning',
    langs: ['en', 'pt'],
    re: words(
      'complex and multifaceted', 'clear and (?:concise|actionable)', 'concise and clear', 'robust and (?:reliable|scalable)', 'reliable and robust',
      '(?:seamless|simple) and intuitive', 'fast and (?:reliable|efficient)', 'safe and secure', 'scalable and maintainable', 'maintainable and scalable',
      'efficient and effective', 'effective and efficient', 'powerful and flexible', 'flexible and powerful', 'comprehensive and detailed',
      'claro e (?:objetivo|conciso)', 'robusto e confiável', 'complex[oa]s? e multifacetad[oa]s?', 'simples e intuitiv[oa]', 'rápido e confiável', 'eficiente e eficaz',
    ),
    message: 'Pair of near-synonym adjectives ("clear and concise", "claro e objetivo").',
    fix: 'Keep the one word that carries the claim and back it with a number or a fact.',
  }),
  pattern({
    id: 'vocab-en-trend',
    severity: 'warning',
    langs: ['en'],
    re: words(
      'intricate(?:ly)?', 'intricacies', 'meticulous(?:ly)?', 'commendabl[ey]', 'realms?', 'interplay', 'multifaceted',
      'play(?:s|ed|ing)? an? (?:significant|key|vital) role', 'garner(?:s|ed|ing)?', 'surpass(?:es|ed|ing)', 'showcas(?:es|ed|ing)',
      'groundbreaking', 'foster(?:s|ed|ing)', 'underscor(?:es|ed|ing) (?:the|that|how|why|a|an|its|this)',
    ),
    message: 'Measured AI vocabulary (2023 to 2026 models).',
    fix: 'Use the plain verb or the number: got, beat, shows, careful, details, or name the mechanism.',
  }),
  pattern({
    id: 'stock-narrative-en',
    severity: 'warning',
    langs: ['en'],
    re: words(
      'camaraderie', 'unspoken', 'palpabl[ey]', 'grappl(?:e[sd]?|ing)', 'pangs?', 'unease', 'amidst',
      'a (?:\\p{L}+ )?sense of', 'the (?:sheer |full )?weight of', 'an? (?:strange |odd |curious |heady |potent )?mix(?:ture)? of \\p{L}+ and \\p{L}+',
      'an? (?:strange |sudden |odd )?(?:wave|surge|rush) of (?:relief|dread|excitement|anxiety|panic|pride|guilt|emotion)', '(?:beneath|below|under) the surface',
      '(?:a|as a) (?:poignant|powerful|stark|humbling|sobering) reminder (?:of|that)', 'reminder of the (?:enduring|potential|importance|power)',
      'newfound sense of purpose', 'even in the face of (?:unimaginable|adversity)',
    ),
    message: 'Stock narrative phrasing (emotion container, "a poignant reminder of", "palpable unease").',
    fix: 'Say the feeling plainly or show the event that caused it.',
  }),
  pattern({
    id: 'impersonal',
    severity: 'error',
    langs: ['pt'],
    re: words('pode-se', 'acredita-se', 'faz-se', 'percebe-se', 'foi (?:identificado|observado|constatado)', 'infere-se', 'depreende-se', 'ressalta-se'),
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
    re: words('the key is (?:to|that)', 'the good news is', 'the bad news is', 'the first step is'),
    message: 'Hinge phrase that sets up the point instead of making it.',
    fix: 'Cut the hinge and state the point.',
  }),
  pattern({
    id: 'verdict-sentence',
    severity: 'warning',
    langs: ['en'],
    re: /(?:^|(?<=[.!?] ))(?:This|That)(?: [\p{L}-]+){0,2} (?:is|was) (?:the (?:whole )?point|deliberate|intentional|by design|the price|the (?:whole )?trick|the trade-?off|the catch|the key)\.(?= |$)/gmu,
    message: 'Standalone demonstrative verdict ("That asymmetry is the point.").',
    fix: 'Say what was decided and why, and who decided it.',
  }),
  pattern({
    id: 'stock-social-frame',
    severity: 'error',
    re: words(
      "here[’']?s what (?:nobody|no one) tells you", '(?:^|(?<=[.!?]\\s))(?:let that sink in|read that again|full stop)[.!]', 'and honestly\\?',
      'repost if', 'follow (?:me )?for more', 'me segue pra mais', "comment [\\p{Lu}\\p{N}]+ (?:below )?and I[’']?ll (?:DM|send)",
      'comenta [\\p{Lu}\\p{N}]+ (?:aqui )?(?:que|e) eu te (?:mando|envio)', '♻️?\\s*repost',
    ),
    message: 'Stock LinkedIn frame or CTA ("Read that again.", "Follow for more").',
    fix: 'Cut it and end on the last useful fact.',
  }),
  pattern({
    id: 'staged-reveal',
    severity: 'warning',
    re: new RegExp(
      [
        // a self-answered question with a short answer: "O resultado? Metade do custo."
        String.raw`(?:^|(?<=[.!:]\s))(?:(?:[OoAa]s?|E|The|An?)\s)?\p{L}+(?:\s\p{L}+)?\?\s+[\p{Lu}0-9][^\s.!?]*(?:\s[^\s.!?]+){0,3}[.!](?=\s|$)`,
        // a run of short negated fragments: "No warning. No dialog." / "Sem aviso. Sem log."
        String.raw`(?:^|(?<=[.!?]\s))(?:No|Not|Zero|Without|Sem|Nenhum|Nenhuma|Nada de)(?: [^\s.!?]+){0,3}\. (?:No|Not|Zero|Without|Sem|Nenhum|Nenhuma|Nada de)(?![\p{L}\p{N}_])`,
        // "Stop X. Start Y." about behavior
        String.raw`(?:^|(?<=[.!?]\s))Stop (?!(?:the |your |a |an |this |that |my )?(?:servers?|containers?|workers?|services?|process(?:es)?|commands?|jobs?|builds?|tests?|apps?|database|deploy|pipeline|queue|session|it|them)(?![\p{L}]))[\p{L}' ]{2,40}[.!] Start [\p{L}' ]{2,40}[.!]`,
        // two or more short fragments that start with the same word: "É método. É consistência."
        // (articles and pronouns start ordinary first-person sentences, "Eu rodei o build. Eu vi o erro.")
        String.raw`(?:^|(?<=[.!?]\s))(?!(?:O|A|Os|As|Um|Uma|Eu|Ele|Ela|Isso|I|The|It|We|He|She|They|My|Meu|Minha)(?![\p{L}]))(\p{Lu}\p{L}*)(?:\s+[^\s.!?]+){0,3}[.!?]\s+\1(?![\p{L}\p{N}_])(?:\s+[^\s.!?]+){0,3}[.!?](?=\s|$)`,
      ].join('|'),
      'gu',
    ),
    message: 'Staged reveal (a question answered at once, a run of short fragments, "Stop X. Start Y.").',
    fix: 'State the fact in a normal sentence.',
  }),
  pattern({
    id: 'stand-in-example',
    severity: 'warning',
    langs: ['pt', 'en'],
    re: new RegExp(
      `(?<![\\p{L}\\p{N}_])(?:${[
        String.raw`(?:[Cc]onsider|[Ii]magine|[Pp]icture) an? (?:team|company|startup|developer|engineer|world|scenario)`,
        String.raw`(?:[Ii]magine|[Cc]onsidere) (?:uma?|o|a) (?:empresa|startup|loja|equipe|time|desenvolvedor(?:a)?|dev)`,
        // persona slot: "Marcus Chen, a senior backend engineer"
        String.raw`\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?, an? (?:software|backend|frontend|data|junior|mid-level|senior|staff|lead|principal) [\p{L}-]+(?: [\p{L}-]+)?`,
        String.raw`\p{Lu}\p{Ll}+, (?:um|uma) (?:engenheir[oa]|desenvolvedor(?:a)?|dev) (?:de software|backend|front-?end|júnior|sênior|pleno)`,
        // names models reuse across vendors (Brzozowski 2026, Hamilton and Mimno 2026)
        'Marcus Chen', 'Elena Vasquez', 'Sarah Chen', 'Aris Thorne', 'Lena Petrova', 'Amara Okafor', 'Elara Voss', 'Elias Thorne',
        'John Doe', 'Jane Doe', 'Acme', 'Contoso',
      ].join('|')})(?![\\p{L}\\p{N}_])`,
      'gu',
    ),
    message: 'Made-up instance standing in for a real one ("Imagine a startup", "Imagine uma empresa", "Marcus Chen, a senior backend engineer").',
    fix: 'Tell what actually happened, to whom and when.',
  }),
  pattern({
    id: 'vague-attribution',
    severity: 'warning',
    langs: ['pt', 'en'],
    re: words(
      '(?:especialistas|estudos|pesquisas|relatórios|analistas|muitos (?:devs|desenvolvedores|especialistas))(?: \\p{L}+){0,2} (?:apontam|indicam|mostram|revelam|sugerem|afirmam|relatam)',
      '(?:segundo|de acordo com) (?:(?:os|as|alguns|algumas|vários|várias|muitos|muitas|diversos|diversas) )?(?:especialistas|estudos|pesquisas|relatórios|analistas)',
      '(?:experts|studies|research|surveys|reports|analysts|many (?:devs|developers|experts))(?: \\p{L}+){0,2} (?:show|shows|suggest|suggests|indicate|indicates|say|says|agree|found)',
    ),
    allow: /^.+\p{Lu}/u,
    allowNearby: /(?<!\d)(?:19|20)\d\d(?!\d)/,
    message: 'Claim credited to unnamed others ("especialistas apontam", "studies show").',
    fix: 'Name the source and the year, or link it, or say it as your own experience.',
  }),
  pattern({
    id: 'decorative-authority',
    severity: 'warning',
    langs: ['pt'],
    re: words('segundo o (?:filósofo|sociólogo|pensador|escritor|psicólogo|historiador)', 'como (?:diria|já dizia|bem disse)', 'esse exemplo (?:reforça|mostra|evidencia|ilustra) como'),
    message: 'Famous name or "como diria X" used as decoration.',
    fix: 'Cite a source only when the paragraph needs its argument, and say the point yourself.',
  }),
  pattern({
    id: 'unnamed-quote',
    severity: 'warning',
    keepQuotes: true,
    re: words(
      '[“"][^”"\\n]{40,}[”"],? (?:my|a|one|an?other) (?:colleague|coworker|co-worker|teammate|engineer|developer|dev|user|customer|client|friend|manager|expert|founder|reader) (?:said|says|explained|told me|put it|noted|added|admitted|remarked)',
      '(?:as )?(?:my|a|one|an?other) (?:colleague|coworker|co-worker|teammate|engineer|developer|dev|user|customer|client|friend|manager|expert|founder|reader) (?:said|says|explained|told me|put it|noted|added|admitted|remarked),? [“"][^”"\\n]{40,}[”"]',
      '[“"][^”"\\n]{40,}[”"],? (?:me )?(?:disse|explicou|comentou|falou) (?:um|uma|meu|minha) (?:colega|amig[oa]|dev|engenheir[oa]|cliente|usuári[oa]|especialista|gestor[a]?)',
      '(?:um|uma|meu|minha) (?:colega|amig[oa]|dev|engenheir[oa]|cliente|usuári[oa]|especialista|gestor[a]?) (?:me )?(?:disse|explicou|comentou|falou),? [“"][^”"\\n]{40,}[”"]',
    ),
    message: 'Polished quote from an unnamed person.',
    fix: 'Quote a named or linked source, or work a short real fragment into your own sentence.',
  }),
  pattern({
    id: 'strawman-setup',
    severity: 'warning',
    re: words(
      '(?:a|the|one) (?:tempting|obvious|natural|naive|easy) (?:approach|option|fix|solution|move|answer|way) (?:would be|is|might be)',
      '(?:you|one) might (?:think|assume|be tempted|argue|say|expect)', 'it might (?:seem|look) like', 'some (?:might|would|will) (?:say|argue)', 'it would be (?:easy|tempting) to',
      'você (?:pode|deve) (?:estar pensando|pensar|achar) que', 'alguns (?:diriam|podem dizer|vão dizer)', 'seria tentador', 'a solução óbvia seria',
    ),
    message: 'Sets up an objection or option nobody raised.',
    fix: 'Delete the defense, and if it guarded a real claim, state that claim.',
  }),
  pattern({
    id: 'adversative-flip',
    severity: 'warning',
    langs: ['pt'],
    re: /,\s+mas(?![\p{L}\p{N}_])[^.!?\n]*(?:[.!?]+\s+[^.!?\n]*?)?(?<![\p{L}\p{N}_])(?:no entanto|porém|contudo|todavia|entretanto|por outro lado)(?![\p{L}\p{N}_])/giu,
    message: 'Claim flipped twice (", mas" and then "no entanto").',
    fix: 'Keep one turn and draw the consequence (então, por isso).',
  }),
  pattern({
    id: 'essay-cliche',
    severity: 'warning',
    langs: ['pt'],
    re: words(
      'no mundo acelerado de hoje', 'no mundo atual', 'é uma questão (?:social )?de grande (?:gravidade|relevância|importância)',
      'exige uma ação coletiva(?: e contínua)?', 'é possível construir uma sociedade mais', 'apenas com o engajamento coletivo', 'um futuro mais (?:justo|seguro|inclusivo|sustentável)',
      // the verdict handed to time (arXiv 2604.19768: aporetic endings in 24% of LLM texts vs 2.7% of experts)
      '(?:só )?o tempo (?:dirá|vai dizer)', 'resta saber se', '(?:a questão|o debate|a pergunta) (?:segue|continua|fica|permanece) em aberto',
      '(?:o debate|a discussão) (?:está|segue) longe de (?:terminar|acabar)', 'a resposta (?:ainda )?está sendo escrita',
    ),
    message: 'School-essay opener or closer ("no mundo atual", "construir um futuro mais justo", "só o tempo dirá", "a questão segue em aberto").',
    fix: 'Open with the fact and close with what you did, measured or decided, or with your bet ("meu palpite é X") and when you will know.',
  }),
  pattern({
    id: 'agenda-sentence',
    severity: 'warning',
    re: words(
      '(?:neste|nesse|no|ao longo deste|ao longo desse) (?:post|artigo|texto|guia|tutorial),? (?:vamos|você vai|veremos|iremos|abordaremos|exploraremos) (?:ver|explorar|entender|abordar|falar|mostrar|conhecer|discutir|cobrir|analisar)',
      "in this (?:post|article|guide|tutorial),? (?:we(?:['’]ll| will)|you(?:['’]ll| will)) (?:explore|cover|look at|learn|dive into|discuss|walk through)",
    ),
    message: 'Checklist agenda in the intro ("Neste post vamos ver o que é X, vantagens e desafios").',
    fix: 'Pick the part only you can tell and start there.',
  }),
  pattern({
    id: 'chat-residue',
    severity: 'warning',
    re: new RegExp(
      [
        String.raw`(?:^|(?<=[.!?]\s))(?:certainly!?|absolutely!|great question|short answer:|long answer:|based on the (?:text|provided|information|above|given))(?![\p{L}\p{N}_])`,
        String.raw`(?<![\p{L}\p{N}_])(?:here['’]?s what you need to know|i['’]?d be happy to|i hope this helps|hope this helps|if you(?: woul)?d? (?:want|like),? i can|happy coding!?|feel free to (?:ask|reach out|let me know))(?![\p{L}\p{N}_])`,
        String.raw`(?:^|(?<=[.!?]\s))let me know if [^.!?]*[.!?]?$`,
        String.raw`(?:^|(?<=[.!?]\s))(?:want|would you like) me to(?![\p{L}\p{N}_])`,
        String.raw`^(?:(?:claro|certo|certamente|perfeito)!(?:\s+(?:aqui está|segue))?|(?:aqui está|segue) (?:uma|a) (?:nova )?versão(?![\p{L}\p{N}_])|você está (?:absolutamente|totalmente|completamente) cert[oa](?![\p{L}\p{N}_]))`,
        // knowledge-cutoff stubs left by a chat (van Adrichem et al. 2026, El-Latef 2024)
        String.raw`(?<![\p{L}\p{N}_])(?:as of my (?:last |latest )?(?:knowledge|training)(?: (?:update|cutoff|data))?|my (?:knowledge|training(?: data)?) cut-?off|i (?:don['’]t|do not) have (?:access to )?real-time (?:data|information|access)|i (?:cannot|can['’]t) browse(?: the (?:internet|web))?|até (?:a )?(?:minha|meu) última atualização|até a data (?:do|de) meu (?:conhecimento|treinamento|corte)|até (?:o )?meu (?:corte|limite) de (?:conhecimento|treinamento)|segundo as informações mais recentes que (?:eu )?tenho|com base no meu (?:conhecimento|treinamento) até|não (?:há|haja|existe|exista) muita (?:documentação|informação) pública[^.!?]{0,120}(?:provavelmente|gira em torno))(?![\p{L}\p{N}_])`,
        String.raw`(?:^|(?<=[.!?…]\s))(?:espero (?:que (?:isso )?(?:ajude|tenha ajudado|tenha gostado)|ter ajudado)|se quiser(?:,? eu)?,? posso|quer que eu (?:adapte|ajuste|reescreva|resuma|transforme)|posso (?:também )?(?:adaptar|transformar) (?:isso |o texto |o post )?(?:para|pra|pro|em) (?:o |um )?(?:linkedin|carrossel|thread))(?![\p{L}\p{N}_])`,
      ].join('|'),
      'giu',
    ),
    message: 'Chat-assistant residue ("Certainly!", "Claro! Aqui está", "Espero ter ajudado", "If you want, I can", "As of my last knowledge update").',
    fix: 'Delete it, a post never talks to the person who wrote the prompt.',
  }),
  pattern({
    // João's rule 4, enforced per paragraph (correction of 2026-12-01): the whole-post ratio in
    // measure_voice.py let paragraphs of three or four sentences through. Abbreviations and initials
    // before the period are not a sentence end.
    id: 'mid-paragraph-period',
    severity: 'error',
    langs: ['pt'],
    formats: ['post', 'text'],
    roles: ['paragraph', 'body'],
    re: /(?<![^\s"(“])(?:[^\s.!?]+\s+){0,3}[^\s.!?]+(?<!(?:^|[\s("“])(?:\p{L}|Mr|Mrs|Ms|Sr|Sra|Dr|Dra|Prof|etc|ex|al|vs|cf|pág|nº))\.\s+["“]?[\p{Lu}\p{N}][\p{L}\p{N}]*/gu,
    message: 'Period in the middle of a Portuguese paragraph.',
    fix: 'Join the sentences with a comma and the real relation (porque, quando, se, então, mas, só que), and keep the paragraph whole: a loose run-on reads human, a string of one-sentence paragraphs does not (João, 2026-12-01).',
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
    re: /^(?:conclus(?:ão|ion|ión)|em resumo|resumo|considerações finais|final thoughts|tl;?dr|key (?:takeaways|considerations)|principais aprendizados|(?:putting|bringing) it (?:all )?together|the bigger picture|what (?:this|it all) means|wrapping (?:it )?up|summing up|closing thoughts|the takeaway|future outlook|real-world applications|awards and recognition|benefits of .+|(?:challenges|opportunities|benefits|considerations|implications|impact|legacy|insights) (?:and|&) (?:challenges|opportunities|benefits|considerations|implications|impact|legacy|insights))(?:[:.]?$| (?:e|and|y) )/iu,
    message: 'Template section heading ("Conclusão", "Key takeaways", "The bigger picture", "Challenges and opportunities").',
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
    id: 'reply-stock',
    severity: 'warning',
    formats: ['copy'],
    re: words(
      '(?:que|ótim[oa]|excelente|baita|grande) (?:reflexão|ponto|post|texto|conteúdo|colocação|provocação)', 'entendo (?:demais|perfeitamente|totalmente) o que você',
      'faz (?:total|todo o) sentido', 'você trouxe um ponto', 'muito sucesso na sua jornada', 'parabéns pel[oa] (?:post|conteúdo|texto|iniciativa|conquista)',
      'curios[oa] (?:pra|para) saber como você', 'great (?:point|post|insight|take)', 'love this (?:take|post)', 'curious (?:to hear|how you)',
    ),
    message: 'Stock reply opener, congratulation or "curious to hear" closer.',
    fix: 'Go straight to your own point, in a few informal sentences.',
  }),
  pattern({
    id: 'emoji-bullet',
    severity: 'error',
    re: /^\p{Extended_Pictographic}/gu,
    message: 'Emoji used as a bullet.',
    fix: 'Write a real paragraph, with no emoji at the start.',
    formats: ['copy'],
  }),
  // ---------- dodging a position ----------
  pattern({
    id: 'complexity-tokens',
    severity: 'warning',
    langs: ['pt'],
    re: words(
      '(?:é|são|seria|parece|virou|continua) (?:uma? )?(?:questão|tema|assunto|problema|debate|discussão|escolha|decisão|terreno|tópico) (?:(?:bem|muito|mais) )?(?:complex[oa]|delicad[oa]|nuançad[oa]|multifacetad[oa]|espinhos[oa])',
      'chei[oa]s? de nuances', 'repleto de nuances', '(?:tem|há|existem) (?:muitas )?nuances', 'questão de nuances?',
      'não (?:há|existe|existem|tem) (?:uma )?(?:respostas? (?:fáce(?:l|is)|simples|prontas?|definitivas?|únicas?|universa(?:l|is))|bala de prata|solução (?:mágica|única|universal|pronta)|receita (?:pronta|única|de bolo)|fórmula (?:mágica|pronta))',
      '(?:a )?resposta(?: curta)?(?: honesta)? é:? depende', 'tudo depende(?=[ \\t]*(?:[.!?;…]|$)|,? (?:do|da) (?:contexto|situação|caso|cenário))', 'depende (?:muito )?do (?:contexto|caso|cenário)', 'cada caso é um caso',
      '(?:é|são) mais complex[oa]s? do que parece', 'não é (?:tão )?preto no branco',
    ),
    // a concrete example right after the claim is the fix this rule asks for
    allowNearby: /(?<![\p{L}])(?:tipo|como|por exemplo)(?![\p{L}])/iu,
    message: 'Announces that the subject is complex or has no easy answer instead of naming what makes it hard.',
    fix: 'Name the condition and pick a side: "depende do tamanho do time: com 3 devs, monolito".',
  }),
  pattern({
    id: 'golden-mean-verdict',
    severity: 'warning',
    langs: ['pt'],
    re: words(
      '(?:o segredo|a chave) (?:está|é|tá) no equilíbrio',
      '(?:com|de forma|de maneira) (?:moderação|equilibrada)',
      '(?:uso|usar|use|usá-l[ao]s?|de forma|de maneira) consciente',
      'o problema não é [^.!?:]{1,40}?, (?:é|mas) (?:o excesso|o exagero|a obsessão)',
      'nem (?:8|oito) nem (?:80|oitenta)',
      'sem cair (?:no|em|nos) extremos?',
      '(?:o segredo|o ideal|o caminho|a resposta|a saída|a solução)(?: aqui| então)? (?:é|está|tá|fica) (?:no|o|um|em achar o|em encontrar o) (?:meio-termo|equilíbrio)',
      'o equilíbrio é (?:a chave|o segredo|tudo)',
    ),
    allowNearby: /\d/,
    message: 'Stock moderation verdict ("o segredo está no equilíbrio", "use de forma consciente", "nem oito nem oitenta").',
    fix: 'Say where the line is: the concrete case, number or mechanism that separates good use from bad, or pick a side.',
  }),
  pattern({
    id: 'opportunities-challenges-pair',
    severity: 'warning',
    langs: ['pt'],
    re: words('oportunidades e desafios', 'desafios e oportunidades'),
    message: 'Fixed evaluation slots: "oportunidades e desafios".',
    fix: 'Name the concrete problem (the bug, the cost, the risk) instead of "desafios", and pick a side.',
  }),
  pattern({
    id: 'on-one-hand-slots',
    severity: 'warning',
    langs: ['pt'],
    re: /(?<![\p{L}\p{N}_])por um lado(?![\p{L}\p{N}_])(?=[\s\S]{0,200}?(?<![\p{L}\p{N}_])por outro lado(?![\p{L}\p{N}_]))(?=[\s\S]{0,240}?(?<![\p{L}\p{N}_])(?:desafios?|oportunidades?|benefícios?|vantagens|avanços|maior eficiência)(?![\p{L}\p{N}_]))/giu,
    message: 'Balanced "por um lado / por outro lado" filled with stock slots (benefícios, eficiência against desafios).',
    fix: 'Name the concrete gain and the concrete problem, then say which one wins for you.',
  }),
  pattern({
    id: 'indirect-advice-en',
    severity: 'warning',
    langs: ['en'],
    re: words(
      'you (?:might|may|could) (?:want to|wish to|consider|look into|explore)',
      'it (?:may|might|could) be (?:helpful|useful|beneficial|a good idea) to',
      'it (?:may|might|could) be worth (?:exploring|considering|looking into|checking)',
      'one option (?:is|would be) to',
    ),
    message: 'Advice softened into a suggestion ("you might want to consider", "it may be helpful to").',
    fix: 'Tell the reader what to do ("Add a retry"), or say what you did or would do ("I\'d move this to a queue").',
  }),
  pattern({
    id: 'softened-verdict-en',
    severity: 'warning',
    langs: ['en'],
    re: words(
      'no small (?:feat|task|achievement)', 'less than (?:ideal|optimal|stellar)', 'far from (?:ideal|perfect|optimal)',
      'left (?:something|much|a lot) to be desired', 'leaves? (?:something|much|a lot) to be desired', 'to say the least',
      'not without (?:its|their) (?:challenges|flaws|issues|problems|drawbacks)',
      '(?:could|would|might)(?: (?:really|definitely|certainly|greatly))? benefit from', '(?:could|would|might) be (?:enhanced|improved)',
      '(?:some |plenty of |a lot of |still )?room (?:for improvement|to improve)',
      '(?:while|though|although|albeit) (?:somewhat |a bit |perhaps )?(?:unconventional|unusual|ambitious|imperfect|unorthodox)[^.!?\\n]{0,80}?(?:stems? from|reflects?|speaks? to) (?:a |an |the )?(?:genuine |real |deep |clear |sincere |strong )?(?:desire|commitment|intention|wish|passion)',
    ),
    message: 'Negative verdict softened into a wish, a motive or an understatement ("would benefit from", "no small feat").',
    fix: 'Say the plain verdict or the number: it was slow, it took three weeks, it crashed on row 412.',
  }),
  pattern({
    id: 'summative-bundler',
    severity: 'warning',
    langs: ['en'],
    re: /(?<=^|[.!?:]\s+)(?:Together|Collectively|Taken together|Combined|All told|Altogether|In sum|In short),?\s+(?:these|this|they|those|all of (?:this|these|it))(?![\p{L}\p{N}_])/gu,
    message: 'Summative bundler: the sentence sums up the paragraph under "these/this" and hands it a broad effect.',
    fix: 'Delete the sentence, or name the concrete result with a number or example ("Review time dropped from two days to four hours").',
  }),

  // ---------- examples, analogies and references ----------
  pattern({
    id: 'stock-analogy-en',
    severity: 'warning',
    langs: ['en'],
    re: new RegExp(
      [
        String.raw`(?:^|(?<=[.!?:]\s))think of [\p{L}\p{N}_'’ -]{1,40}? (?:as|like)(?![\p{L}\p{N}_])`,
        String.raw`(?:^|(?<=[.!?:]\s))imagine (?!(?:you|that|if)(?![\p{L}]))[\p{L}\p{N}_'’ -]{1,40}? as(?![\p{L}\p{N}_])`,
        String.raw`(?<![\p{L}\p{N}_])(?:(?:it|that|this|which|what|they)['’](?:s|re) |is |are |acts? as |is like |are like |serves as )(?:kind of |basically |essentially |like )?(?:a |an |the )?(?:swiss[- ]army knife|lego(?: (?:bricks?|blocks?|pieces?|set))?|blueprint|(?:orchestra )?conductor|air[- ]traffic control(?:ler)?|waiter(?: in a restaurant)?|phone ?book|highway) (?:for|of)(?![\p{L}\p{N}_])`,
        String.raw`(?:^|(?<=[.!?:]\s))just as (?!(?:\p{L}+ )?(?:as|than)(?![\p{L}]))[^,.;!?]{3,80},`,
        String.raw`(?:^|(?<=[.!?:]\s))in the same way (?:that )?[^,.;!?]{3,80},`,
      ].join('|'),
      'giu',
    ),
    message: 'Stock analogy instead of the thing itself ("Think of an API as a waiter", "a Swiss Army knife for").',
    fix: 'Name the mechanism with its technical term, or use something you actually handled.',
  }),
  pattern({
    id: 'vague-allusion',
    severity: 'warning',
    langs: ['en'],
    re: words(
      'as the (?:old )?saying goes',
      'an? (?:classic|famous|well-known) (?:book|paper|essay|engineer|programmer|computer scientist|quote)',
      '(?:someone|a wise (?:man|person)|an engineer) once (?:said|wrote|put it)',
    ),
    allowNearby: /(?<!\d)(?:19|20)\d\d(?!\d)/,
    message: 'Allusion that credits an unnamed book, person or saying ("as a classic book puts it").',
    fix: 'Name the author and the work (and the year or a link), or say the point as your own.',
  }),

  // ---------- anecdotes ----------
  pattern({
    id: 'redemptive-arc-hinges',
    severity: 'warning',
    langs: ['pt'],
    // "Foi aí que eu entendi o bug: o lock..." states the fact, so a colon soon after exempts the hinge
    re: words('foi aí que (?:eu )?(?:entendi|percebi)(?![^.!?:]{0,40}:)', 'naquele momento (?:eu )?percebi(?![^.!?:]{0,40}:)', 'e isso mudou tudo', 'a lição que fica', 'o que (?:eu )?levo disso', 'isso me ensinou que', 'moral da história', 'mal sabia eu', 'moldou quem eu sou'),
    message: 'Epiphany or lesson announced with a stock hinge ("foi aí que eu entendi", "a lição que fica").',
    fix: 'Show what happened and what you did next, and let the reader draw the lesson, or say the concrete change.',
  }),

  // ---------- titles ----------
  pattern({
    id: 'payoff-promise-title',
    severity: 'warning',
    langs: ['pt'],
    formats: ['post'],
    roles: ['title', 'body'],
    re: new RegExp(`^(?:como|aprenda a)\\s+\\p{L}+(?:ar|er|ir|or|ôr)(?![\\p{L}])|${words('em \\d+ (?:minutos|passos|etapas)', '(?:tudo )?o que (?:você )?precisa saber', 'aqui está o que', 'eis o que', '(?:seu |o )?guia (?:completo|abrangente|definitivo)').source}`, 'giu'),
    message: 'The title or description promises the reader a result instead of saying what João did.',
    fix: 'State the fact from the post in first person (what you did and the number), not what the reader will get.',
  }),
  pattern({
    id: 'title-formula',
    severity: 'warning',
    formats: ['post'],
    roles: ['title'],
    re: /^(?:(?:unveiling|unlocking|unleashing|revolutionizing|navigating|harnessing|demystifying|decoding|mastering|beyond|desvendando|desbloqueando|dominando|navegando)(?![\p{L}])|from [^:]{1,40} to |the [\p{L} -]{1,30} (?:advantage|effect)$|the (?:impact|role|power|importance) of .+ (?:on|in) )|: the secret weapon/iu,
    message: 'Formula title ("Unlocking the Power of X", "Beyond X", "From X to Y", "The Impact of X on Y").',
    fix: 'Put one strong fact from the post in the title, in your own words.',
  }),
  pattern({
    id: 'section-opener-en',
    severity: 'warning',
    langs: ['en'],
    roles: ['paragraph'],
    re: words('this section (?:covers|walks through|explores|discusses)', 'in this section', 'below,? we'),
    message: 'Meta opener that announces the section instead of starting it ("In this section, we walk through...").',
    fix: 'Start with the first fact of the section.',
  }),

  // ---------- 2026 model vocabulary ----------
  pattern({
    id: 'tic-model-lexicon',
    severity: 'warning',
    langs: ['pt'],
    re: words(
      'load[- ]bearing', 'gremlin(?:zinho|s)?', 'goblin(?:zinho|s)?', 'a peça que segura tudo', '(?:uma|minha|a) ressalva honesta', 'a resposta honesta (?:é|seria)',
      '(?:a|uma|na) leitura honesta', 'metade da batalha', 'padrão[- ]ouro', 'preench(?:e|em|er|eu) (?:essa |a )?lacuna', 'faz(?:em)? o trabalho pesado',
      'você não está (?:quebrad[oa]|com defeito)', '(?:^|(?<=[.!?]\\s))Pare\\. Respire',
    ),
    message: 'A phrase that newer models overuse (load-bearing, gremlin for a bug, honest framing, metade da batalha, padrão-ouro, "Pare. Respire.").',
    fix: 'Name the concrete fact: what breaks without it, what the bug does, or what the caveat is.',
  }),
  pattern({
    id: 'authenticity-stamp-en',
    severity: 'warning',
    langs: ['en'],
    re: words('the (?:real|actual) (?:problem|bottleneck|issue|challenge|value|win|story|answer|reason|risk)', 'real time on', 'a real \\p{L}+, not'),
    // a number next to it is the evidence the stamp usually replaces ("the real cost was 40 dollars")
    allowNearby: /\d/,
    message: 'Authenticity stamp ("the real bottleneck", "the actual problem") that claims depth instead of showing it.',
    fix: 'Drop "real/actual" and name the thing with its number or evidence.',
  }),

  // ---------- dates ----------
  pattern({
    id: 'date-placeholder',
    severity: 'warning',
    re: words(
      '20\\d\\d-[Xx]{2}(?:-(?:[Xx]{2}|\\d\\d))?',
      '(?:January|February|March|April|May|June|July|August|September|October|November|December) XX,? 20\\d\\d',
      'XX/XX/(?:20)?\\d\\d',
      '\\[(?:date|insert date|today[’\']s date|data)\\]',
    ),
    message: 'Date placeholder left by the model ("2025-XX-XX", "[date]").',
    fix: 'Write the real date, or cut the sentence that needed it.',
  }),

  // ---------- mechanical residue ----------
  pattern({
    id: 'cleanup-residue',
    severity: 'warning',
    langs: ['en'],
    re: new RegExp(
      [
        // a missing space between sentences
        String.raw`[\p{Ll}\d][.!?]\p{Lu}\p{Ll}+`,
        // a question or exclamation followed by a comma
        String.raw`[?!],\s`,
        // a word glued to a conjunction by a hyphen ("a week-and it shows")
        String.raw`(?<![\p{L}\p{N}_-])\p{L}{2,}-(?:and|but|or|which|that|the|it)(?![\p{L}\p{N}_-])`,
        // a bound prefix split by a comma ("multi, tenant")
        String.raw`(?<![\p{L}\p{N}_])(?:[Mm]ulti|[Nn]on|[Pp]re|[Cc]o|[Cc]ross|[Ss]emi|[Aa]nti), \p{Ll}`,
        // tortured phrases from synonym spinners
        String.raw`(?<![\p{L}\p{N}_])(?:well, known|well, defined|profound learning)(?![\p{L}\p{N}_])`,
      ].join('|'),
      'gu',
    ),
    allow: /\.(?:Js|Ts|Io|Ai|Md|Py|Rb|Go|Net|Com|Dev|Org|Json)$/u,
    message: 'Humanizer residue (a missing space between sentences, "?,", a hyphen glued to a conjunction, "multi, tenant", "well, known").',
    fix: 'Restore the punctuation the cleanup broke, and reread the paragraph for other swaps.',
  }),

  // ---------- images ----------
  pattern({
    id: 'alt-text-no-mood',
    severity: 'warning',
    langs: ['pt'],
    roles: ['alt'],
    re: words('^(?:Essa|Esta) imagem (?:mostra|apresenta)', '^Fotografia de', '(?:transmit|evoc)\\p{L}* (?:uma )?(?:sensação|atmosfera|clima)', 'não há elementos incomuns'),
    message: 'Alt text with a meta opener or a mood verdict the reader cannot check ("Essa imagem mostra", "transmitindo uma sensação de").',
    fix: 'Say what is in the image and why it is in the post: the screen, the number, the person.',
  }),
];

const FIRST_PERSON = new Set(['eu', 'meu', 'minha', 'meus', 'minhas', 'me', 'comigo', 'i', "i've", "i'm", "i'd", 'my', 'mine', 'yo', 'mi', 'mis']);

export function firstPersonPerMil(segments: readonly Segment[]): { perMil: number; words: number } {
  const all = segments.map((s) => s.text).join(' ').toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const hits = all.filter((w) => FIRST_PERSON.has(w)).length;
  return { perMil: all.length ? (1000 * hits) / all.length : 0, words: all.length };
}

/** Words of the text in one language, quotes removed, with each word's position for density windows. */
function hitsWithPosition(text: string, re: RegExp): { word: string; at: number }[] {
  return [...text.matchAll(re)].map((m) => ({ word: m[0].toLowerCase(), at: (text.slice(0, m.index).match(/[\p{L}\p{N}]+/gu) ?? []).length }));
}

function proseOf(doc: Doc, lang: Lang): string {
  return doc.segments.filter((s) => s.lang === lang && s.role !== 'title' && s.role !== 'alt').map((s) => withoutQuotes(s.text)).join(' ');
}

const ERA_EN = words('quietly', 'dependabl[ey]', 'steady(?! state)', 'steadily', 'deliberate(?:ly)?');
const AI_PT_STRONG = new RegExp(
  `${words('especialmente', 'sobretudo', 'posteriormente', 'se torn(?:ou|aram)', 'destacando', 'promovendo', 'ressalta', 'enfatiza', 'intrincad[oa]s?', 'meticulos[oa]s?', 'em última análise', 'juntos, esses', 'juntas, essas', 'outra dimensão').source}|(?:^|(?<=[.!?]\\s))Enquanto isso,`,
  'giu',
);
const AI_PT_WEAK = words('garant(?:ir|indo)', 'incluindo');
const DEONTIC_PT = words(
  '(?:é|são|seria|seriam|torna-se|tornam-se) (?:mais |muito |extremamente |absolutamente )?(?:fundamental|essencial|necessári[oa]s?|crucial|urgente|imprescindível|fundamentais|essenciais|cruciais|urgentes|imprescindíveis) (?:que|a|o|as|os|\\p{L}+(?:ar|er|ir|or))',
);
const DEONTIC_AGENT = /(?<![\p{L}])(?:eu|nós|a gente|você|vocês|me|meu|minha|o time|a equipe)(?![\p{L}])|\d|\/|\.[a-z]{2,4}(?![\p{L}])/iu;
const DEONTIC_EN = words("it(?: is|['’]s) (?:\\p{L}+ )?(?:essential|crucial|important|necessary|vital|critical|imperative) (?:to|that)", '\\p{L}+ must ensure');
/** Subject forms only: "It is essential to version your prompts" has nobody acting, despite "your". */
const DEONTIC_AGENT_EN = /(?<![\p{L}])(?:i|we|you|the team)(?![\p{L}])|\d|\/|\.[a-z]{2,4}(?![\p{L}])/iu;
const DEONTIC = { pt: { re: DEONTIC_PT, agent: DEONTIC_AGENT }, en: { re: DEONTIC_EN, agent: DEONTIC_AGENT_EN } } as const;
const EXCLAMATORY_OPENER = /^(?:Ah|Ahh|Oh|Well|What an?|The (?:eternal|age-old|timeless|classic|never-ending)|Ever wondered|Nossa|Que|O eterno|A eterna|A velha)(?![\p{L}\p{N}_])[^.!?]*!$/u;
const CHAT_LINK = /[?&](?:utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity(?:\.ai)?|claude\.ai|gemini)|referrer=grok\.com)|contentReference\[oaicite:\d+\]|(?<![\p{L}\p{N}_])turn\d+(?:search|news|view|fetch|image)\d+(?![\p{L}\p{N}_])|\[(?:cite|web|source)\s*:\s*\d+(?:\s*,\s*\d+)*\]|【\d+(?::\d+)?†[^】]*】/giu;
const CODE_BOILERPLATE = /(?:#|\/\/|--|\/\*)\s*(?:(?:example\s+usage|usage\s+example)(?![\p{L}])|(?:import|importing)\s+(?:the\s+|all\s+)?(?:necessary|required|needed)\s+(?:libraries|modules|packages|dependencies)(?![\p{L}]))/giu;
const PROSE_FENCES = new Set(['', 'text', 'txt', 'plaintext', 'md', 'markdown', 'mermaid']);

function docFinding(doc: Doc, id: string, severity: Severity, quote: string, message: string, fix: string): Finding {
  return { rule: id, severity, where: doc.path, quote, message, fix };
}

/** Raw text with fenced code blocks and inline code emptied, so link checks never read code. */
function rawWithoutCode(raw: string): string {
  return raw.replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '').replace(/`[^`\n]*`/g, '');
}

/** Lines inside fences tagged with a programming language. */
function codeLines(raw: string): string[] {
  const out: string[] = [];
  let lang: string | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const fence = /^\s*(?:```|~~~)\s*([\w+-]*)/.exec(line);
    if (fence) {
      lang = lang === undefined ? fence[1].toLowerCase() : undefined;
      continue;
    }
    if (lang !== undefined && !PROSE_FENCES.has(lang)) out.push(line);
  }
  return out;
}

const SUMMARY_CLOSER_EN = /^(?:in short|in summary|to sum up|all in all|putting it (?:all )?together)(?![\p{L}\p{N}])/iu;

/** Props of the stock "insomniac desk" scene; two different groups in the opening is the tell. */
const SCENE_PT = {
  hora: words('(?:tr[êe]s|duas|quatro) da manh[ãa]', 'madrugada', 'meia-noite'),
  cafe: words('caf[ée] (?:frio|fresco|gelado)', 'esfri(?:ou|ava)', 'cheiro de caf[ée]'),
  cursor: words('cursor (?:pisca(?:ndo|va)?|piscante)'),
  luz: words('luz da manh[ãa]', '(?:entrava|entrando) pela janela', '(?:segunda|ter[çc]a|quarta|quinta|sexta)-feira chuvosa'),
};
const sceneGroups = (text: string): string[] => Object.entries(SCENE_PT).filter(([, re]) => new RegExp(re.source, re.flags).test(text)).map(([group]) => group);

const PRECISION_EN = words('roughly(?! (?:\\$|~)?\\d)(?! (?:one|two|three|four|five|six|seven|eight|nine|ten|half|twice|a (?:third|quarter|dozen|hundred|thousand)))', 'largely', 'essentially', 'broadly', 'typically', 'substantially');
const DOUBT_EN = words('i think', 'i guess', 'my guess', "i['’]?m not sure", 'i suspect', "i haven['’]?t (?:checked|measured|tested)", "i don['’]?t know", 'maybe', 'probably', 'i believe');

/**
 * "As of 2024 ... is still in beta": a present claim anchored to a year before the pubDate. The year and
 * the present must share a clause, so "In 2019 I joined a startup, and currently I lead..." is history.
 */
const CLAUSE_GAP = (max: number): string => String.raw`(?:(?!(?<![\p{L}])(?:and|but|while|so|though) )[^.!?,;:]){0,${max}}?`;
const STALE_PRESENT = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:(?:as of|in) (20\d\d),? ${CLAUSE_GAP(60)}(?:(?:is|are|remains?) still|still (?:is|are|in (?:beta|preview|alpha))|currently|(?:is|are) expected to|upcoming|will be released|(?:has|have) yet to|(?:is|are) not yet)|(?:upcoming|expected to (?:ship|launch|be released)|will be released) ${CLAUSE_GAP(40)}in (20\d\d))(?![\p{L}\p{N}_])`,
  'giu',
);
const pubYear = (raw: string): number | undefined => {
  const year = /^pubDate:\s*['"]?(\d{4})/m.exec(raw)?.[1];
  return year ? Number(year) : undefined;
};

/** Placeholder identifiers left by a model in a link, DOI or legal citation (dates are date-placeholder's). */
// In a link or DOI only a whole path, query or dotted segment of 3+ X counts, so real ids ("a1XX2bcdEfg") pass.
const SOURCE_PLACEHOLDER = /(?:https?:\/\/|doi\.org\/|10\.\d{4,}\/)[^\s)\]>"']*?(?<=[/=?&#.])[Xx]{3,}(?=[/=?&#.\s)\]>"']|$)[^\s)\]>"']*|(?<![\p{L}\p{N}])(?:\d{1,3}(?:\.\d{3})*\/XX|Rel\.? Min\.? X{2,}|(?:REsp|HC|RR|AgInt|ADI|RE)\s+(?:n[º°o]\.?\s*)?X{2,})(?![\p{L}\p{N}])/gu;

/**
 * Where a republish file is published, from the file names the republish skill fixes. An unknown name
 * gets no platform check, since guessing would flag text that is right where it goes.
 */
type Platform = 'instagram' | 'linkedin' | 'x' | 'short' | 'article';
function platformOf(path: string): Platform | undefined {
  const name = path.replaceAll('\\', '/').split('/').at(-1);
  switch (name) {
    case 'instagram.md':
    case 'carousel-pt.json':
      return 'instagram';
    case 'linkedin.md':
    case 'carousel-en.json':
      return 'linkedin';
    case 'x.md':
      return 'x';
    case 'short-posts.md':
      return 'short';
    case 'tabnews-devto.md':
      return 'article';
    default:
      return undefined;
  }
}

interface Deliverable {
  readonly where: string;
  /** The text as written, Markdown included. */
  readonly raw: string;
  /** The `## ` heading above the block in a copy file, or the carousel field name. */
  readonly label: string;
}

/**
 * A deliverable with the body of each inner fence emptied: code is not prose, so no directive or Markdown
 * check reads it. The opening fence line stays, so a fence on a plain-text platform is still Markdown.
 */
function withoutInnerCode(block: string): string {
  return block.replace(/^([ \t]*(`{3,}|~{3,})[^\n]*)\n[\s\S]*?^[ \t]*\2[ \t]*$/gm, '$1');
}

/**
 * The fenced deliverables of a copy file (the same outer-fence logic as extract.ts), inner code emptied.
 * The label is the `### ` heading when the block sits under one (linkedin.md, instagram.md), else the `## ` one.
 */
function copyBlocks(raw: string): Deliverable[] {
  const out: Deliverable[] = [];
  let heading = '';
  let sub = '';
  let outer: string | undefined;
  let start = 0;
  let block: string[] = [];
  raw.split(/\r?\n/).forEach((line, idx) => {
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (outer === undefined) {
      if (fence) {
        outer = fence;
        start = idx + 2;
        block = [];
      } else if (/^##\s/.test(line)) {
        heading = line.replace(/^#+\s*/, '');
        sub = '';
      } else if (/^###\s/.test(line)) {
        sub = line.replace(/^#+\s*/, '');
      }
      return;
    }
    if (fence && fence[0] === outer[0] && fence.length >= outer.length && line.trim() === fence) {
      out.push({ where: `line ${start}`, raw: withoutInnerCode(block.join('\n')), label: sub || heading });
      outer = undefined;
      return;
    }
    block.push(line);
  });
  return out;
}

/** Every string of a carousel spec with its key, Markdown included (extract.ts drops the `**`); a `code` field is code, not copy. */
function carouselStrings(raw: string): Deliverable[] {
  const out: Deliverable[] = [];
  const walk = (node: unknown, path: string, key: string): void => {
    if (key === 'code') return;
    if (typeof node === 'string') out.push({ where: path, raw: node, label: key });
    else if (Array.isArray(node)) node.forEach((item, i) => walk(item, `${path}[${i}]`, key));
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`, k);
  };
  walk((JSON.parse(raw) as { slides: unknown }).slides, 'slides', '');
  return out;
}

/** Markdown that a plain-text field prints literally: **bold**, a heading, [text](url), a fence, a table rule. */
const MARKDOWN = /(?<![*\w])\*\*(?=\S)[^*\n]+?(?<=\S)\*\*(?!\*)|^#{1,6}[ \t]+\S|(?<![!\w\]])\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\s]+\)|^[ \t]*(?:```|~~~)|^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm;
/** Markdown that never renders in a carousel field; `**` renders only in title, body, items, caption and the like. */
const MARKDOWN_CAROUSEL = /^#{1,6}[ \t]+\S|(?<![!\w\]])\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\s]+\)|^[ \t]*(?:```|~~~)/gm;
const PLAIN_CAROUSEL_KEYS = new Set(['kicker', 'value', 'source', 'label', 'display', 'highlight', 'attribution', 'button']);

/** Deliverables that go to a destination that shows Markdown as plain text. */
function plainTextDeliverables(doc: Doc): { block: Deliverable; re: RegExp }[] {
  if (doc.format === 'carousel') {
    return carouselStrings(doc.raw).map((block) => ({ block, re: PLAIN_CAROUSEL_KEYS.has(block.label) ? MARKDOWN : MARKDOWN_CAROUSEL }));
  }
  const platform = platformOf(doc.path);
  const plain = (b: Deliverable): boolean => platform === 'instagram' || platform === 'linkedin' || platform === 'x' || (platform === 'short' && !/discord/i.test(b.label));
  return copyBlocks(doc.raw).filter(plain).map((block) => ({ block, re: MARKDOWN }));
}

const BIO = words('link (?:na|da) bio', 'link in (?:my |the )?bio');
const COMMENT_LINK = words('link (?:(?:está|tá|fica) )?(?:nos|no primeiro) coment[áa]rios?', 'link (?:is )?in the (?:first )?comments?');
const SWIPE = words('swipe(?: (?:left|right|through|to))?', '(?:arrast|desliz)[ae] (?:pro|pra|para o|para a) (?:lado|direita|esquerda|próximo)');
const PLACEHOLDER = /\[(?:link|nome|v[íi]deo|video|url|insira|inserir|seu|sua|empresa|imagem|foto|name|your|insert|image|photo)(?![\p{L}])[^\]\n]{0,40}\](?!\()/giu;
const POINTER = words('link (?:aqui )?(?:abaixo|embaixo)', '(?:clique|clica|clicar) no link', 'link below', 'click the link');

/** What a deliverable's reader sees, without Markdown, link targets or quoted examples. */
const readerText = (b: Deliverable): string => withoutQuotes(b.raw.split('\n').map(plainText).join(' '));

/** Directives that only make sense on one platform, checked against where this file is published. */
function directiveFindings(doc: Doc): Finding[] {
  const platform = platformOf(doc.path);
  const blocks = doc.format === 'carousel' ? carouselStrings(doc.raw) : copyBlocks(doc.raw);
  const checks: { re: RegExp; wrong: boolean; why: string }[] = [
    { re: BIO, wrong: platform !== undefined && platform !== 'instagram', why: '"link na bio" only exists on Instagram' },
    { re: COMMENT_LINK, wrong: platform !== undefined && platform !== 'linkedin', why: 'the link goes in the first comment only on LinkedIn' },
    { re: SWIPE, wrong: platform === 'short' || platform === 'x', why: 'there are no slides to swipe in a short post' },
    { re: PLACEHOLDER, wrong: true, why: 'a bracket placeholder was never filled' },
  ];
  return blocks.flatMap((b) =>
    checks.filter((c) => c.wrong).flatMap((c) =>
      [...readerText(b).matchAll(new RegExp(c.re.source, c.re.flags))].map((m) => ({
        rule: 'format-mismatched-directive',
        severity: 'error' as const,
        where: b.where,
        quote: m[0],
        message: `Platform directive that does not fit where this file is published: ${c.why}.`,
        fix: 'Cut the directive or name the real place (the URL, "link na bio" on Instagram, the first comment on LinkedIn), and fill every placeholder with the real value.',
      })),
    ),
  );
}

/** The copy blocks under a `## ` heading that matches, from a file published on one platform. */
function blocksUnder(doc: Doc, platform: Platform, heading: RegExp): Deliverable[] {
  if (doc.format !== 'copy' || platformOf(doc.path) !== platform) return [];
  return copyBlocks(doc.raw).filter((b) => heading.test(b.label));
}

/** The strings of the cta slide of a carousel published on one platform. */
function ctaStrings(doc: Doc, platform: Platform): Deliverable[] {
  if (doc.format !== 'carousel' || platformOf(doc.path) !== platform) return [];
  const { slides } = JSON.parse(doc.raw) as { slides: { kind?: string }[] };
  const ctas = new Set(slides.flatMap((s, i) => (s.kind === 'cta' ? [`slides[${i}]`] : [])));
  return carouselStrings(doc.raw).filter((b) => ctas.has(b.where.replace(/^(slides\[\d+\]).*$/, '$1')) && b.label !== 'kind' && b.label !== 'button');
}

const nonEmptyLines = (block: Deliverable): string[] => block.raw.split('\n').map((l) => l.trim()).filter(Boolean);
const LINKEDIN_POST = /^post$/i;
const FIRST_COMMENT = /coment|comment/i;

/**
 * Asks each platform demotes. LinkedIn, from the week of 2026-07-27: "Comment KEYWORD" -52%, other comment
 * or repost asks -19%, "DM me" -26% (MagicPost, same author). Instagram does not recommend posts that ask
 * for comments, tags, likes or shares. Only the save (and, on LinkedIn, the follow) ask stays.
 */
const LINKEDIN_ASK = words(
  're-?(?:post|share)(?: (?:this|it|if))?', `comment (?:below|with|if|on this|yes|"[^"]{1,24}"|'[^']{1,24}'|“[^”]{1,24}”)`, '(?:drop|leave|write|add) (?:a|your) comment',
  'in the comments below', '(?:let|tell) me know', 'DM me', '(?:send|drop) me a (?:DM|message|note)', 'message me', 'share (?:this|it) with', 'tag (?:someone|a (?:friend|colleague))',
);
/** Only the imperative or second-person ask: "O Fowler comenta isso" or "Quem curte TypeScript" describes, it does not ask. */
const INSTAGRAM_ASK = words(
  'coment(?:e|em)', 'comenta (?:aí|aqui|embaixo|abaixo)', 'deix(?:a|e) (?:seu|um) coment[áa]rio', 'marqu(?:e|em) (?:algu[ée]m|um amigo|uma amiga|quem)', 'marca (?:algu[ée]m|um amigo|uma amiga|quem)',
  'curt(?:a|am) (?:o post|aí|esse post|este post)', 'curte (?:aí|o post|esse post)', 'compartilh(?:e|em)', 'compartilha (?:aí|esse post|com (?:algu[ée]m|um amigo|quem))', 'manda (?:pra|para) (?:algu[ée]m|um amigo|quem)',
);

/** The EN post URL, as the last line of the LinkedIn post (João, 2026-11-29); extra utm params are fine. */
const EN_POST_URL = /^https:\/\/joaopster\.com\/blog\/[\w-]+\/(?:\?utm_source=linkedin(?:&utm_[a-z]+=[\w.-]+)*)?$/;
const OWN_URL = /https?:\/\/(?:www\.)?joaopster\.com\/\S*/g;
const HASHTAG = /(?<![\p{L}\p{N}&/])#\p{L}[\p{L}\p{N}_]*/gu;

/** X counts every URL as 23 characters, whatever its length. */
const X_URL_LENGTH = 23;
const OWN_URL_LAST = /https?:\/\/(?:www\.)?joaopster\.com\/\S*$/;
function xLength(b: Deliverable): Finding[] {
  const text = b.raw.trim();
  const urls = text.match(/https?:\/\/\S+/g) ?? [];
  const rest = urls.reduce((t, u) => t.replace(u, ''), text);
  const length = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(rest)].length + urls.length * X_URL_LENGTH;
  return length > 280 ? [finding('x-post-shape', 'error', b.where, `${length} characters`, 'The X post is over 280 characters (each URL counts as 23).', "Cut it to one fact and João's take on it.")] : [];
}
/** Mathematical alphanumeric symbols (the "Unicode bold" generators): screen readers and search do not read them as letters. */
const STYLED_LETTERS = /[\u{1D400}-\u{1D7FF}]+/gu;

function finding(rule: string, severity: 'error' | 'warning', where: string, quote: string, message: string, fix: string): Finding {
  return { rule, severity, where, quote, message, fix };
}

export const DOC_RULES: readonly DocRule[] = [
  {
    id: 'vocab-era-en',
    severity: 'warning',
    langs: ['en'],
    test: (doc) => {
      const found = [...new Set(hitsWithPosition(proseOf(doc, 'en'), ERA_EN).map((h) => h.word.replace(/(?:ily|ies|ly|y|e)$/, '').slice(0, 5)))];
      if (found.length < 2) return [];
      const quotes = [...new Set(hitsWithPosition(proseOf(doc, 'en'), ERA_EN).map((h) => h.word))].join(', ');
      return [docFinding(doc, 'vocab-era-en', 'warning', quotes, 'Cluster of 2026-era judgment words (quietly, dependable, steady, deliberate).', 'Replace each with the number or event that justifies it.')];
    },
  },
  {
    id: 'vocab-density-pt',
    severity: 'warning',
    langs: ['pt'],
    test: (doc) => {
      const text = proseOf(doc, 'pt');
      const strong = hitsWithPosition(text, AI_PT_STRONG);
      const all = [...strong, ...hitsWithPosition(text, AI_PT_WEAK)];
      const near = strong.flatMap((s) => all.filter((h) => h !== s && Math.abs(h.at - s.at) < 300).map((h) => [s.word, h.word]));
      if (near.length === 0) return [];
      return [docFinding(doc, 'vocab-density-pt', 'warning', [...new Set(near.flat())].join(', '), 'Two or more AI-marker words within 300 words.', 'Use the plain verb or connective (virou, depois, principalmente) or cut.')];
    },
  },
  {
    id: 'deontic-density',
    severity: 'warning',
    langs: ['pt', 'en'],
    test: (doc) =>
      (['pt', 'en'] as const).flatMap((lang) => {
        const { re, agent } = DEONTIC[lang];
        const sentences = proseOf(doc, lang).split(/(?<=[.!?])\s+/);
        const hits = sentences.filter((s) => !agent.test(s)).flatMap((s) => [...s.matchAll(re)].map((m) => m[0]));
        if (hits.length < 2) return [];
        return [docFinding(doc, 'deontic-density', 'warning', hits.join(' | '), 'Impersonal obligations ("é fundamental que", "it is essential to") with nobody doing anything.', 'Say who does what, and how.')];
      }),
  },
  {
    id: 'exclamatory-opener',
    severity: 'warning',
    test: (doc) => {
      const first = doc.segments.find((s) => s.role === 'paragraph');
      const sentence = first?.text.match(/^[^.!?]*[.!?]/)?.[0];
      if (!first || !sentence || !EXCLAMATORY_OPENER.test(sentence)) return [];
      return [docFinding(doc, 'exclamatory-opener', 'warning', sentence, 'The text opens with an interjection or a stock exclamation.', 'Open with the concrete fact, case or number.')];
    },
  },
  {
    id: 'chat-link-residue',
    severity: 'error',
    test: (doc) =>
      [...rawWithoutCode(doc.raw).matchAll(CHAT_LINK)].map((m) =>
        docFinding(doc, 'chat-link-residue', 'error', m[0], 'Chatbot residue in a link or citation (utm_source=chatgpt.com, oaicite, [cite: 1], a bare-domain link pill).', 'Link the source with a descriptive text and a clean URL, and delete the citation tokens.'),
      ),
  },
  {
    id: 'code-comment-boilerplate',
    severity: 'warning',
    test: (doc) =>
      codeLines(doc.raw).flatMap((line) => [...line.matchAll(CODE_BOILERPLATE)].map((m) =>
        docFinding(doc, 'code-comment-boilerplate', 'warning', m[0], 'Chat-boilerplate comment in a code block ("# Example usage", "# Import the necessary libraries").', 'Delete it, or say why the next line is there.'),
      )),
  },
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
  {
    id: 'summary-closer-en',
    severity: 'warning',
    langs: ['en'],
    test: (doc) => {
      const last = doc.segments.filter((s) => s.role === 'paragraph' && s.lang === 'en').at(-1);
      const hit = last && SUMMARY_CLOSER_EN.exec(last.text)?.[0];
      if (!last || !hit) return [];
      return [{ rule: 'summary-closer-en', severity: 'warning', where: last.where, quote: hit, message: 'The last paragraph opens as a summary ("In short", "To sum up"), so it likely restates the post.', fix: 'End on the reader\'s next step or the last concrete fact, or delete the paragraph.' }];
    },
  },
  {
    id: 'stock-scene-pt',
    severity: 'warning',
    langs: ['pt'],
    test: (doc) => {
      const opening = (proseOf(doc, 'pt').match(/\S+/g) ?? []).slice(0, 300).join(' ');
      const groups = sceneGroups(opening);
      if (groups.length < 2) return [];
      const last = doc.segments.filter((s) => s.role === 'paragraph' && s.lang === 'pt').at(-1);
      const echo = last && sceneGroups(withoutQuotes(last.text)).length > 0 ? ' The closer repeats the scene.' : '';
      return [docFinding(doc, 'stock-scene-pt', 'warning', groups.join(', '), `Stock "insomniac desk" opening (madrugada, café frio, cursor piscando, luz da manhã).${echo}`, 'Open with what happened: the time on the log, the error, the number.')];
    },
  },
  {
    id: 'precision-hedge-en',
    severity: 'warning',
    langs: ['en'],
    test: (doc) => {
      const text = proseOf(doc, 'en');
      const hedges = hitsWithPosition(text, PRECISION_EN);
      const doubts = hitsWithPosition(text, DOUBT_EN);
      const pair = hedges.find((h, i) => hedges.slice(i + 1).some((o) => o.at - h.at < 300) && !doubts.some((d) => Math.abs(d.at - h.at) < 300));
      if (!pair) return [];
      const quotes = [...new Set(hedges.filter((h) => Math.abs(h.at - pair.at) < 300).map((h) => h.word))].join(', ');
      return [docFinding(doc, 'precision-hedge-en', 'warning', quotes, 'Two or more precision hedges (largely, typically, essentially, roughly) within 300 words, with no first-person doubt.', 'Give the number, or say who is unsure and why ("I think", "I haven\'t measured").')];
    },
  },
  {
    id: 'stale-present',
    severity: 'warning',
    langs: ['en'],
    test: (doc) => {
      const published = pubYear(doc.raw);
      if (published === undefined) return [];
      return [...proseOf(doc, 'en').matchAll(STALE_PRESENT)]
        .filter((m) => Number(m[1] ?? m[2]) < published)
        .map((m) => docFinding(doc, 'stale-present', 'warning', m[0], `The text's present sits before the pubDate (${published}): "as of <year> ... still, currently, upcoming".`, 'Check the fact against the pubDate: say what happened and when, or update the present-tense claim.'));
    },
  },
  {
    id: 'source-placeholder',
    severity: 'error',
    test: (doc) =>
      // A copy file's deliverables sit inside the outer fences rawWithoutCode empties, so read them too.
      [rawWithoutCode(doc.raw), ...(doc.format === 'copy' ? copyBlocks(doc.raw).map((b) => rawWithoutCode(b.raw)) : [])].flatMap((text) => [...text.matchAll(SOURCE_PLACEHOLDER)]).map((m) =>
        docFinding(doc, 'source-placeholder', 'error', m[0], 'Placeholder identifier in a link, DOI or legal citation ("rbca.2021.xxxx", "REsp 1.234.567/XX", "Rel. Min. XXX").', 'Find the real identifier and check that it opens the item you cite, or cut the citation.'),
      ),
  },
  {
    id: 'unrendered-markdown',
    severity: 'error',
    formats: ['copy', 'carousel'],
    test: (doc) =>
      plainTextDeliverables(doc).flatMap(({ block, re }) =>
        [...block.raw.matchAll(new RegExp(re.source, re.flags))].map((m) => ({
          rule: 'unrendered-markdown',
          severity: 'error' as const,
          where: block.where,
          quote: m[0],
          message: 'Markdown in a field that shows it as plain text (LinkedIn, Instagram, X, Bluesky, Threads, a carousel label): it prints a literal ** / ## / [text](url).',
          fix: 'Remove the markup: drop the asterisks and pound signs, write the bare URL on its own line, and turn a table into sentences.',
        })),
      ),
  },
  {
    id: 'format-mismatched-directive',
    severity: 'error',
    formats: ['copy', 'carousel'],
    test: directiveFindings,
  },
  {
    id: 'platform-engagement-ask',
    severity: 'error',
    formats: ['copy', 'carousel'],
    test: (doc) => {
      const linkedin = [...blocksUnder(doc, 'linkedin', LINKEDIN_POST), ...ctaStrings(doc, 'linkedin')].map((b) => ({ b, re: LINKEDIN_ASK, where: 'LinkedIn' }));
      const instagram = [...blocksUnder(doc, 'instagram', /legenda|caption/i), ...ctaStrings(doc, 'instagram')].map((b) => ({ b, re: INSTAGRAM_ASK, where: 'Instagram' }));
      return [...linkedin, ...instagram].flatMap(({ b, re, where }) =>
        [...readerText(b).matchAll(new RegExp(re.source, re.flags))].map((m) =>
          finding('platform-engagement-ask', 'error', b.where, m[0], `${where} demotes this ask (LinkedIn: comment, repost or DM; Instagram: comment, tag, like or share).`, 'Ask at most once, to save (or follow, on LinkedIn), or end on the last useful fact.'),
        ),
      );
    },
  },
  {
    id: 'linkedin-link-placement',
    severity: 'error',
    formats: ['copy', 'carousel'],
    test: (doc) => {
      const post = blocksUnder(doc, 'linkedin', LINKEDIN_POST).flatMap((b) => {
        const last = nonEmptyLines(b).at(-1) ?? '';
        return EN_POST_URL.test(last) ? [] : [finding('linkedin-link-placement', 'error', b.where, last.slice(0, 80), 'The LinkedIn post does not end with the EN blog URL on its own last line (João, 2026-11-29).', 'Make the last line https://joaopster.com/blog/<slug>/?utm_source=linkedin, alone.')];
      });
      const cta = ctaStrings(doc, 'linkedin').flatMap((b) =>
        [...readerText(b).matchAll(new RegExp(COMMENT_LINK.source, COMMENT_LINK.flags))].map((m) =>
          finding('linkedin-link-placement', 'error', b.where, m[0], 'The cta slide sends readers to the comments, but the EN link is the last line of the post text since 2026-11-29.', 'Say the link is in the post text, or just name joaopster.com.'),
        ),
      );
      return [...post, ...cta];
    },
  },
  {
    id: 'linkedin-hashtag',
    severity: 'error',
    formats: ['copy'],
    test: (doc) =>
      blocksUnder(doc, 'linkedin', LINKEDIN_POST).flatMap((b) =>
        [...readerText(b).matchAll(HASHTAG)].map((m) =>
          finding('linkedin-hashtag', 'error', b.where, m[0], 'Hashtag in the LinkedIn post: 1 to 3 hashtags showed no measurable effect in 2026 (MagicPost, within creator).', 'Delete it and put the topic words in the text.'),
        ),
      ),
  },
  {
    id: 'first-comment-fact',
    severity: 'error',
    formats: ['copy'],
    test: (doc) =>
      blocksUnder(doc, 'linkedin', FIRST_COMMENT).flatMap((b) => {
        const first = nonEmptyLines(b)[0] ?? '';
        return /^https?:\/\//.test(first) ? [finding('first-comment-fact', 'error', b.where, first.slice(0, 80), 'The first comment opens with a link instead of a fact.', 'Open with one extra fact from the post that is not in the carousel, then the PT and ES links.')] : [];
      }),
  },
  {
    id: 'missing-utm',
    severity: 'error',
    formats: ['copy'],
    test: (doc) =>
      [...blocksUnder(doc, 'linkedin', new RegExp(`${LINKEDIN_POST.source}|${FIRST_COMMENT.source}`, 'i')), ...blocksUnder(doc, 'short', /discord/i), ...blocksUnder(doc, 'x', /^post\b/i)].flatMap((b) =>
        [...b.raw.matchAll(OWN_URL)].filter((m) => !/[?&]utm_source=\w+/.test(m[0])).map((m) =>
          finding('missing-utm', 'error', b.where, m[0], 'A blog link João posts himself has no utm_source, so the click is not attributed to the network.', 'Add ?utm_source=linkedin (or discord, or x) to the URL.'),
        ),
      ),
  },
  {
    id: 'x-link-last',
    severity: 'error',
    formats: ['copy'],
    test: (doc) =>
      [...Map.groupBy(blocksUnder(doc, 'short', /bluesky/i), (b) => b.label).entries()].flatMap(([label, parts]) => {
        // A short post ends with the URL in every block; in a thread only the last post does (the link card goes there).
        const mustLink = /fio|thread/i.test(label) ? parts.slice(-1) : parts;
        return parts.flatMap((b) => {
          const last = nonEmptyLines(b).at(-1) ?? '';
          const text = b.raw.trim();
          const length = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(text)].length;
          return [
            ...(!mustLink.includes(b) || /https?:\/\/\S+$/.test(last) ? [] : [finding('x-link-last', 'error', b.where, last.slice(0, 80), 'The Bluesky post does not end with the post URL (a thread needs it only on its last post).', 'End the post with the link in its own language, on the last line, not in a reply.')]),
            ...(length > 300 ? [finding('x-link-last', 'error', b.where, `${length} graphemes`, 'The Bluesky post is over 300 graphemes (the full URL counts).', 'Cut it to one fact and the link.')] : []),
          ];
        });
      }),
  },
  {
    id: 'x-post-shape',
    severity: 'error',
    formats: ['copy'],
    test: (doc) => {
      const posts = blocksUnder(doc, 'x', /^post\b/i).flatMap((b) => {
        const last = nonEmptyLines(b).at(-1) ?? '';
        return [
          ...xLength(b),
          ...(OWN_URL_LAST.test(last) ? [] : [finding('x-post-shape', 'error', b.where, last.slice(0, 80), 'The X link post does not end with the blog URL.', 'End the post with the blog link in its own language, alone on the last line (not in a reply).')]),
        ];
      });
      const threads = Map.groupBy(blocksUnder(doc, 'x', /^(?:fio|thread)\b/i), (b) => b.label);
      const thread = [...threads.values()].flatMap((parts) => {
        const first = parts[0];
        const last = parts.at(-1);
        if (first === undefined || last === undefined) return [];
        return [
          ...parts.flatMap(xLength),
          ...(parts.length < 2 ? [finding('x-post-shape', 'error', first.where, first.label, 'A thread with a single post.', 'Write one code block per post, three to six posts.')] : []),
          ...(parts.length >= 2 && /https?:\/\//.test(first.raw) ? [finding('x-post-shape', 'error', first.where, first.raw.match(/https?:\/\/\S+/)?.[0] ?? '', 'The first post of the thread has a link: it is the only post that travels out of network, and a link there costs engagement.', 'Move the link to the last post of the thread.')] : []),
          ...(parts.length >= 2 && !OWN_URL_LAST.test(nonEmptyLines(last).at(-1) ?? '') ? [finding('x-post-shape', 'error', last.where, (nonEmptyLines(last).at(-1) ?? '').slice(0, 80), 'The last post of the thread does not end with the blog URL.', 'End the last post with the blog link, alone on its last line.')] : []),
        ];
      });
      return [...posts, ...thread];
    },
  },
  {
    id: 'threads-post-shape',
    severity: 'error',
    formats: ['copy'],
    test: (doc) =>
      blocksUnder(doc, 'short', /threads/i).filter((b) => !/(?<![\p{L}])X(?![\p{L}])/u.test(b.label)).flatMap((b) => {
        const text = b.raw.trim();
        const tags = text.match(HASHTAG) ?? [];
        const length = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(text)].length;
        const generic = readerText(b).match(/o que voc[eê]s? acham?\s*\?|o que acham\s*\?|comentem|me cont(?:a|em) (?:aí|nos coment[áa]rios)/iu);
        return [
          ...(length > 500 ? [finding('threads-post-shape', 'error', b.where, `${length} characters`, 'The Threads post is over 500 characters.', 'Cut it to João\'s opinion plus one concrete fact.')] : []),
          ...(tags.length > 1 ? [finding('threads-post-shape', 'error', b.where, tags.join(' '), 'More than one topic tag: Threads counts only one.', 'Keep the one tag that names the subject.')] : []),
          ...(generic ? [finding('threads-post-shape', 'error', b.where, generic[0], 'Generic question or request for replies.', 'End on a specific question about the topic, or on the fact.')] : []),
        ];
      }),
  },
  {
    id: 'unicode-styled-text',
    severity: 'error',
    formats: ['copy', 'carousel'],
    test: (doc) =>
      [...doc.raw.matchAll(STYLED_LETTERS)].map((m) =>
        docFinding(doc, 'unicode-styled-text', 'error', m[0], 'Unicode "bold" or "italic" letters: screen readers and search do not read them as words.', 'Write plain letters.'),
      ),
  },
  {
    id: 'dangling-link-pointer',
    severity: 'warning',
    formats: ['copy'],
    test: (doc) =>
      copyBlocks(doc.raw)
        .filter((b) => !/https?:\/\//.test(b.raw))
        .flatMap((b) => [...readerText(b).matchAll(POINTER)].map((m) => ({
          rule: 'dangling-link-pointer',
          severity: 'warning' as const,
          where: b.where,
          quote: m[0],
          message: 'Points to a link ("link abaixo", "click the link") in a block that has no link.',
          fix: 'Put the URL in the block, or say where it really is (the first comment, the bio).',
        }))),
  },
];
