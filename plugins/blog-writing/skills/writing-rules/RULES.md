# João's writing rules

Generated from `scripts/catalog.ts` by `node scripts/generate-rules-md.ts`. Do not edit by hand: change the catalog and generate again (`catalog.test.ts` fails when this file is stale).

Follow the rules whose Languages column includes the language of the text you are writing. The examples are in the language they apply to (Portuguese unless the rule says otherwise).

Each rule is tested in one of three layers:

- **lint**: a regex in `scripts/rules.ts` that the hook runs after every save, and whose bad and good examples here are test cases. An error blocks, a warning only warns.
- **judge**: a binary check of the AI judge (`scripts/judge.ts`), which gets the rules and examples of this table in its prompt.
- **manual**: a measurement or a read the writer does before delivering.

The evidence for each rule (studies, measurements, more examples) is in `references/research.md`, under the headings the catalog lists.

## Punctuation and rhythm

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `inline-colon` | **João's rule 1.** A colon only before a list, a table or a code block, never mid-sentence and never in a title. | All | "O resultado foi claro: o harness venceu." | "No fim o harness ganhou, e com folga." | lint `colon-inline` |
| `semicolon` | **João's rule 2.** No semicolons. | All | "O hook roda antes do commit; ele valida o lint." | "O hook roda antes do commit e valida o lint." | lint `semicolon` |
| `dash` | No em dash or en dash in any language (translation tends to inject them). | All | "O setup [em dash] que levou meses [em dash] ficou obsoleto em uma semana." | "O setup, que levou meses pra montar, ficou obsoleto em uma semana." | lint `dash` |
| `fewer-periods` | **João's rule 4.** Fewer periods, more commas: join short sentences, in the description and in the text. Portuguese chains clauses with commas, so a period every few words reads as translated. Join them by the real relation (porque, quando, se, então, que, mas, só que), not by a chain of "e". | Portuguese | "Criei um workflow com 20 comandos. Hoje o Claude Code faz quase tudo sozinho. O que mudou no harness e o que eu ainda uso por fora." | "Criei um workflow com 20 comandos, só que hoje o Claude Code faz quase tudo sozinho, então fui ver o que mudou no harness e o que eu ainda uso por fora" | manual: run scripts/measure_voice.py on the post, more periods than commas, or more "e" than subordinators, is a warning |
| `staccato-closer` | No punchy closer in a short sentence with a period ("O resto não.", "The rest didn't."). | All | "Escrever código ficou fácil. O resto não." | "Escrever código ficou fácil, modelar dados continua difícil." | lint `staccato-closer` |
| `varied-rhythm` | Vary the length of sentences and paragraphs, and the shape of neighboring sentences. Parentheses, "!" and "?" in the body are human. | All | "Esse hook roda antes de cada commit. Ele valida o lint. Isso evita retrabalho." | "Esse hook roda antes de cada commit e valida o lint (demorei uns três meses pra perceber que dava pra fazer isso), funciona!" | manual: run scripts/measure_voice.py on the post, a sentence length standard deviation well below 9 is flat rhythm |
| `plain-emphasis` | No italics or bold for emphasis and no slang in quotes. In a carousel, the highlight goes on the number or the technical term. | All | "Era uma "gambiarra" que funcionava, mas quando **deu ruim** eu refiz tudo." | "Era uma gambiarra que funcionava, mas quando deu ruim eu refiz tudo na mão." | manual: read the text looking for a lone *word*, slang in quotes and **bold** on a punchline |

## Sentences

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `explainer-tail` | No trailing gerund (", garantindo", ", ensuring") and no explaining clause at the end (", o que mostra", ", which shows"). The consequence gets its own sentence. | All | "O contexto enche rápido, o que explica por que o agente esquece as regras." | "O contexto enche rápido e no meio da tarefa o agente esquece as regras, eu vi isso ontem." | lint `gerund-tail` (warning), `tail-explainer`, `tail-en` (warning) |
| `not-x-but-y` | No "it's not X, it's Y" or its variants. State only the Y. | All | "Não é sobre a ferramenta. É sobre o processo." | "A ferramenta mudou pouco, mudou como eu organizo o trabalho antes de abrir ela." | lint `contrast-not-x-but-y`, `contrast-en` |
| `formal-connective` | At most one essay connective (além disso, no entanto, moreover, furthermore) per text. Use "mas", "e", "só que", "but", "and". | All | "Além disso, o harness gerencia contexto." | "O harness também gerencia o contexto sozinho." | lint `connective` (warning), `connective-en` (warning) |
| `label-as-subject` | No label as the subject ("O segredo é", "A verdade é que", "The secret is") and no hinge phrase that sets up the point ("O primeiro passo é", "A boa notícia é que", "The key is"). State the thing. | All | "O pulo do gato é deixar o agente planejar antes de codar." | "Eu peço o plano antes do código, e só isso já cortou metade das idas e voltas." | lint `label-subject`, `hinge-pt` (warning), `hinge-en` (warning) |
| `count-announcement` | No announcement with a count ("Três coisas mudaram", "Three things changed"). Go straight to the first one. | All | "Três coisas mudaram na minha startup" | "A IA mudou como eu reviso código" | lint `count-announcement` |
| `nominalization` | A verb instead of a noun ending in -ção, -mento, -dade (or -tion, -ment, -ity). | All | "A implementação da migração possibilitou a redução do tempo de execução." | "Quando eu migrei, os testes ficaram mais rápidos e mexer no código ficou menos chato." | manual: look for sentences with two or more nouns ending in -ção, -mento, -dade (-tion, -ment, -ity) and turn them into verbs |
| `impersonal` | No impersonal report voice (pode-se, percebe-se, foi identificado, it was found). An ordinary conversational passive is fine. | All | "Foi identificado que a orquestração externa tornou-se desnecessária." | "Eu percebi que não precisava mais do meu orquestrador quando passei uma semana sem abrir ele." | lint `impersonal` |

## Vocabulary

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `sincerity-tic` | No Claude sincerity tic (genuinamente, honestamente, de fato, genuinely, honestly) and no stock AI phrase in English. | All | "Isso é genuinamente melhor que o setup antigo, e honestamente eu não esperava." | "Ficou melhor que o setup antigo, e eu não esperava isso não." | lint `tic-sincerity`, `tic-en` |
| `announced-importance` | Do not announce that something matters (vale ressaltar, isso importa, it's worth noting). Say the fact. | All | "Vale ressaltar que os hooks continuam úteis." | "Os hooks continuam úteis, eu uso um pra bloquear commit com segredo." | lint `tic-importance` |
| `vague-future-benefit` | No vague look ahead, no benefit for the reader and no benefit without a cost. Say the concrete result and what it cost. | All | "Olhando pra frente, isso adiciona mais uma camada à discussão." | "Semana que vem eu testo o mesmo fluxo no repo do trabalho, que é bem maior." | lint `tic-future-benefit` |
| `inflated-vocabulary` | A plain verb instead of an inflated one (usar, not utilizar; use, not leverage), and no corporate calque. | All | "Para realizar a migração, utilizei uma ferramenta que disponibiliza diversas funcionalidades." | "Pra fazer a migração eu usei uma ferramenta que já tem hook nativo." | lint `vocab-inflated`, `vocab-en`, `copula-en` (warning) |
| `neighborhood-word` | Name the thing instead of pointing near it (ecossistema, cenário atual, jornada, algo, tudo; ecosystem, landscape). | All | "No cenário atual, o ecossistema de IA muda rápido." | "O Claude Code mudou três vezes desde março." | lint `vocab-neighborhood` |
| `gerundism-and-calques` | No gerundism ("vou estar migrando") and no calque from corporate English ("endereçar o problema"). Use the plain verb. | Portuguese | "Semana que vem eu vou estar migrando o resto e endereçando esse problema." | "Semana que vem eu migro o resto e resolvo esse problema." | lint `gerundism` (warning) |
| `evaluative-adjective` | Replace the adjective that judges (fundamental, significativo, incrivelmente, significant) with the data that justifies the judgment. | All | "Uma solução incrivelmente prática e consistente." | "Rodou 40 dias sem eu precisar mexer." | lint `vocab-evaluative` (warning) |
| `technical-term` | Use the field's technical term, never a vague paraphrase, a metaphor, a stock analogy or a component with a will of its own. | All | "Qual é a coisa certa pra pedir" | "Modelagem de dados e regras de acesso (RLS)" | lint `vague-phrase` + judge `technical-precision` |
| `english-dev-term` | A technical term developers say in English stays in English (deploy, harness, workflow), with no forced translation. | Portuguese, Spanish | "Fiz a implantação do fluxo de trabalho novo." | "Fiz o deploy do workflow novo." | manual: look for implantação, fluxo de trabalho, arnês, despliegue and other translations no developer says |
| `repeat-the-word` | Repeat the plain word instead of rotating synonyms, and make each paragraph pick up the previous one without repeating its sentence. | All | "O harness executa a tarefa. A ferramenta então valida o resultado, e a solução por fim registra tudo." | "O harness roda a tarefa, depois o harness valida e loga tudo." | manual: read looking for the same thing under three names and a paragraph that starts from scratch ("Além disso", "Moreover") |

## Titles

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `clean-title` | **João's rule 3.** A title with no parenthetical add-on, no Title Case in Portuguese, no final period, and with articles. | All | "O harness do Claude Code deixou meu workflow obsoleto (e a maioria dos outros)" | "O harness do Claude Code deixou meu workflow obsoleto" | manual: look at the title and subheadings: does one end in parentheses, use Title Case, end with a period or read like a telegram? |
| `concrete-title` | A short title with one strong fact from the post, no discovery verb, no SEO power word and no "and what I learned". | All | "Desvendando o harness do Claude Code: o que muda para devs" | "Joguei fora 45 agentes que eu mesmo criei" | manual: compare the title with the positive models in the research |
| `bluf-title` | A slide title is the slide's conclusion in one sentence, never a topic, a question, a label or the start of a story. | All | "Como um app sem RLS expõe o banco inteiro" | "Sem RLS, a anon key do front lê o banco inteiro" | lint `title-topic` + judge `bluf-title` |
| `fresh-description` | The first paragraph does not repeat the description, and subheadings are specific and few (up to 3 in a 900-word post). | All | "## Por que isso importa" | "## O hook que eu não consegui matar" | manual: read the description and the first paragraph in a row, and count the subheadings |

## Structure

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `assert-dont-narrate` | The body gives the proof (number, name, what broke) in one or two sentences, without retelling the events in the order they happened. | All | "A IA escrevia, quebrava, eu pedia o fix." | "Cada fix da IA quebrava de novo e eu não sabia por quê." | lint `narration-chronology`, `narration-chain` + judge `no-narration` |
| `no-filler` | Every sentence carries information: no essay opening, no thesis roadmap, no conclusion that repeats, no moral at the end of a section, no optimistic closer. | All | "Em um mundo cada vez mais dominado por agentes de IA, neste artigo vamos explorar como o harness evoluiu." | "Abri meu ~/.claude ontem e tinha 20 comandos que eu não uso faz três meses." | judge `no-filler` |
| `no-template` | No template block (TL;DR, Key takeaways, FAQ, myth vs fact, before and after, a "Conclusão" section). Labels and headings come from the subject. | All | "Mito / Fato" | "A IA gera / Você decide" | lint `template-columns`, `template-heading` (warning) |
| `lists-only-for-data` | Arguments go in prose. Lists and tables only for data (names, measured numbers), with no bold-labeled bullets and no symmetric list of three. | All | "- **Velocidade:** mais rápido / - **Simplicidade:** menos comandos / - **Confiabilidade:** menos erros" | "Ficou mais rápido e eu apaguei uns quinze comandos, erro eu ainda tenho, mas são outros." | manual: look at each list and table: does it hold data or is it opinion shaped as a table? |
| `transplant-test` | No sentence fits in someone else's text: the case is João's own, not a famous company's nor a manual's explanation, and the reader leaves with something to use. | All | "Empresas como a Shopify e a Stripe já usam agentes de IA para automatizar code review." | "No projeto que eu mantenho, o /code-review pegou um null que passou por mim e por um colega no PR #212." | judge `transplant` |
| `concrete-detail` | Concrete, true detail: a date, a version, how long it took, an episode told in the past, a number that does not look made up. | All | "Após a atualização, o desempenho melhorou significativamente." | "Depois que eu atualizei pra 2.1 numa terça, o build caiu de uns 40 segundos pra 12." | judge `transplant` |
| `real-technical-example` | A real technical example (version, exact error, command), with no "basta", "é só", "just" or "simply" and no code comment narrating the obvious. | All | "Primeiro, certifique-se de ter o Node.js instalado. Em seguida, basta configurar suas variáveis de ambiente." | "Eu tava no Node 20.11 e o npm run build cuspia ERR_REQUIRE_ESM no astro.config.mjs." | judge `technical-precision` |
| `calibrated-context` | Write for one reader, a developer who does not know this subject. Explain once, briefly and in parentheses, only the terms central to the argument, never what every developer knows, and keep that context when cutting. | All | "Eu liguei o RLS e o vazamento parou." | "Eu liguei o RLS (a regra do Postgres que filtra quais linhas cada usuário enxerga) e o vazamento parou." | judge `context` |
| `number-provenance` | Every number says how it was measured or where it comes from, and what it does not cover, and stays as measured instead of rounded into a nicer one. | All | "O cache deixou a API 10x mais rápida." | "Com o cache, o p95 da rota /courses caiu de 820 ms pra 95 ms no meu teste local, com 50 requisições." | judge `technical-precision` |
| `fidelity` | When republishing, every number, name and promise in the text is in the original post. | All | "Mais de 300 apps vazaram dados por RLS (o post diz 170)" | "170 apps expondo dados por RLS mal configurada" | judge `fidelity` |

## Voice

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `first-person` | **João's rule 6.** First person all the time (eu, meu, a gente; I, my), no rhetorical "we", and a direct "you" when giving advice. | All | "O código gerado precisa de revisão porque a ferramenta erra em detalhes de segurança e de modelagem de dados." | "Eu revisei o código que a IA gerou na minha startup e achei dois erros de segurança no meu banco." | lint `voice-first-person` + judge `voice` |
| `conversational-grammar` | **João's rule 5.** Conversation grammar, not exam grammar: pra, tá, a gente, "tem" instead of "há", proclisis, and "porque", "se", "acho que". Never a deliberate spelling mistake. | Portuguese | "Há duas formas de fazê-lo, e cada uma delas apresenta vantagens." | "Tem dois jeitos de fazer isso e cada um tem lá suas vantagens." | judge `voice` |
| `take-a-side` | Take a side with personal conviction and say when you don't know or changed your mind, with no artificial balance, litotes or empty superlative. | All | "O harness é poderoso, mas workflows customizados também têm seu valor, e o ideal é encontrar um equilíbrio." | "Pra mim o harness ganhou. Mantive só dois comandos." | judge `voice` |
| `conversational-voice` | Sound like a developer talking: asides, self-correction, a question left open, complaining and laughing at yourself (humor in small doses), a little looseness. Oral markers ("né", "tipo", "na real") only where João uses them, never sprinkled as decoration. | All | "Essa experiência foi extremamente enriquecedora e me trouxe aprendizados valiosos." | "Confesso que fiquei meio puto, passei um fim de semana montando 45 agentes pra descobrir que o Claude já fazia aquilo." | judge `voice` |

## Translation

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `rewrite-dont-translate` | Each language comes from the post in that language, rewritten: a long Portuguese sentence becomes several English ones, slang becomes slang, never a neutral word. | All | "I made an improvised solution and it went badly" | "I hacked it together and it blew up" | manual: read the EN and ES versions without looking at the PT one: do they sound written in that language or translated? |
| `localize-numbers` | Numbers, dates and currency in the format of the target language. | All | "The bill went from R$ 1.200,00 to R$ 340,00 on 03/10." | "The bill dropped from about R$1,200 to R$340 (roughly $220 to $60) in early October." | manual: look for 1.200,00 and 03/10 in the EN and ES versions |
| `keep-local-specifics` | The EN and ES versions keep what is Brazilian (R$, Pix, TabNews, the Brazilian company) and explain it in a few words when needed, instead of swapping it for a US equivalent. | English, Spanish | "I paid with Venmo and posted it on Hacker News." | "I paid with Pix (the instant payment system everyone uses in Brazil) and posted it on TabNews." | judge `localization` |
| `natural-spanish` | Spanish with no Portuñol, no impersonal "se", no "es fundamental", and with the pronouns and adverbs a speaker uses. | Spanish | "En la actualidad, es fundamental automatizar el despliegue." | "Yo automaticé el deploy después de romper producción un viernes." | manual: look for false friends (apagar, exquisito) and "se recomienda", "es fundamental" in the ES version |

## Social media

| Id | Rule | Languages | Bad | Good | How it is tested |
|---|---|---|---|---|---|
| `open-with-a-fact` | Open with a technical fact or a scene from the post, never an empty hook, a label ("Opinião impopular", "Unpopular opinion") or a career announcement. | All | "Opinião impopular, eu acho que a IA não faz dev." | "Eu escrevi 87% do código da minha startup com IA." | lint `hook-opener` |
| `no-engagement-bait` | No request for engagement at the end ("O que você acha?", "What do you think?"). | All | "Eu migrei pro Postgres. O que você acha?" | "Eu migrei pro Postgres. Salva pra consultar depois." | lint `engagement-bait` |
| `no-emoji-bullets` | No emoji as a line bullet. | All | "🚀 Menos comandos" | "Hoje eu uso dois comandos meus." | lint `emoji-bullet` |
| `few-hashtags` | At most three hashtags, specific ones, at the end. | All | "Eu migrei.  #IA #ClaudeCode #Produtividade #Inovação" | "Eu migrei.  #claudecode" | lint `hashtag-pile` |
| `real-paragraphs` | Real paragraphs, not one sentence per line ("Hoje?", "Resultado?"). | All | "Eu tinha 45 agentes. / 20 comandos. / Hoje? / Uso 2." | "Eu tinha 45 agentes e 20 comandos, e hoje uso dois comandos e quase nenhum agente meu." | manual: look at the LinkedIn post: is there a line with a single sentence, or a lone "Resultado?"? |
