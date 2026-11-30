# Research: AI text patterns and the evidence behind each rule

This file is the evidence behind `../RULES.md`. The binding rule, with the bad example, the good one and how it is tested, lives there, and every heading in this file belongs to a catalog rule (`../scripts/catalog.ts`; the test fails if a heading is left without a rule). This file holds the why, the measurements and more examples. It gathers what seven lines of research found in scientific papers, corpora, style guides, detector vendor data and editor reports. Each pattern comes with its evidence level and source links.

## How to use

- A single pattern proves nothing. People who read Dev.to, TabNews and LinkedIn use LLMs a lot, and those readers recognize the cluster of weak signals even after paraphrasing and humanizer tools. In Russell et al. (ACL 2025), the majority vote of five experts misjudged only 1 of 300 articles, while lay readers stayed close to chance ([arXiv 2501.15654](https://arxiv.org/abs/2501.15654)).
- Priority goes in this order. First João's real content (what he did, when, how long it took, what went wrong, what he thinks). Then structure, rhythm and voice. The word list comes last, because it ages with every model version. Graphite found 65% of the signals exclusive to one model family and 55 to 72% changing between consecutive versions ([Graphite](https://graphite.io/research/ai-tells)).
- João's rules always apply, even when the measured data points the other way. Hastewire measured that human pages in PT use more semicolons and more colons than AI articles ([Hastewire](https://hastewire.com/research/words-that-give-ai-away)). That changes nothing here, because these rules are João's voice, not a detector.
- Swapping synonyms does not fix it. Turning "Nesse contexto" into "nesse cenário" keeps the template. Cut the sentence or change its structure ([humanizartexto.app](https://humanizartexto.app/expressoes-de-ia), Russell et al.).
- The skill runs on Claude, so Claude's tics (vocabulary section) take priority. The claude.ai system prompts that forbid "genuinely", "honestly" and "actually" do not apply in the API or in Claude Code, so the skill has to carry that ban itself.
- Revision must not "polish". Asking an AI to improve or just rewrite a human text cuts first person and contractions and makes words longer, and asking it to preserve the voice only reduces the effect by about a third ([van Nuenen 2026](https://arxiv.org/abs/2604.22142)). Every revision or translation pass must be compared with João's draft for density of "eu", colloquial markers and variation in sentence length.
- The evidence tags are these.

| Tag | Meaning |
|---|---|
| [measured] | study or corpus with numbers. Detector vendors (Graphite, TextPulse, Pangram, Hastewire, AEO Content, Desloppy, Sem Lero-Lero) go here, but their numbers are self-published |
| [observed] | documented by editors, style guides or several practitioners, without a reliable count |
| [opinion] | a single source, or an undescribed method |

## João's rules (always)

### 1. Colon only before a list, table or code block

A colon in the middle of a sentence to explain or reveal something becomes a comma. The supporting data is specific to Claude. In a sample of 200 Claude Opus 4.5 texts against 6,000 human texts, colons appeared 4.1 times more often. GPT stays close to the human rate [opinion, single source, but it matches slopdetector's "colon reveal" pattern].

- Wrong → "O resultado foi claro: o harness venceu."
- Right → "No fim o harness ganhou, e com folga."

Sources [prose-check](https://github.com/shandley/prose-check/blob/main/.claude/skills/human-writing/statistics.md), [arXiv 2608.12630](https://arxiv.org/html/2608.12630v1).

### 2. No semicolons

This is a style rule of João's. The data varies by model (fewer semicolons in GPT, more in Claude Opus 4.5), so do not use it as a detection argument.

- Wrong → "O hook roda antes do commit; ele valida o lint."
- Right → "O hook roda antes do commit e valida o lint."

### 3. Title without a parenthetical tag-on

A complete title followed by a wink in parentheses, like "(e a maioria dos outros)", "(e por que isso importa)" or "(que realmente funcionam)", comes from content marketing CTR recipes. The HubSpot and Outbrain data was about format labels like [Infographic], and SEO manuals turned that into a teaser. Today SEO skills tell the model to do it by default. In one researcher's count, none of the 30 titles on HN /best had a parenthetical teaser [observed]. A label that only says what the post contains, like "(com código)", is acceptable.

- Wrong → "O harness do Claude Code deixou meu workflow obsoleto (e a maioria dos outros)"
- Right → "O harness do Claude Code deixou meu workflow obsoleto"

Sources [HubSpot/Outbrain](https://cdn2.hubspot.net/hub/53/file-2505556912-pdf/Data%5FDriven%5FStrategies%5FFor%5FWriting%5FEffective%5FTitles%5Fand%5FHeadlines.pdf), [Mnemosyne-AI title-formulas](https://github.com/dhaher-labs/Mnemosyne-AI/blob/main/skills/seo-content-writer/references/title-formulas.md), [HN best](https://news.ycombinator.com/best).

### 4. Fewer periods, more commas (in the description and in the text)

A description made of three short sentences with periods reads as AI, and the same goes for the body. In PT, AI uses fewer commas than Brazilians do. The model puts commas at almost the same rate in any language, and Brazilians use close to double the English rate (d = -0.83 against 403 TabNews posts from before ChatGPT). GPT-4o translations into PT also have more periods than human ones (108.2 against 86.7 per thousand tokens) [measured, single-author preprint and small corpus, so trust the direction more than the effect size]. The goal is to vary sentence length. Putting long sentences everywhere does not fix it (see the rhythm section).

- Wrong → "Criei um workflow com 20 comandos. Hoje o Claude Code faz quase tudo sozinho. O que mudou no harness e o que eu ainda uso por fora."
- Right → "Criei um workflow com 20 comandos e 45 agentes e hoje o Claude Code faz quase tudo sozinho, então fui ver o que mudou no harness e o que eu ainda uso por fora"

Sources [Imoto 2026](https://doi.org/10.5281/zenodo.21424903), [The Style of Machines, ACL 2026](https://aclanthology.org/2026.stygenai-1.5.pdf).

### 5. Conversational grammar, not exam grammar

Perfect grammar is an AI clue. In the experts' explanations in Russell et al., grammar and punctuation come up in 24.8% of cases, and they know humans make more mistakes [measured]. The way out is the colloquial register of Brazilian Portuguese. Invented typos are not allowed (see the section "Deliberate Portuguese mistakes?").

- Wrong → "Há duas formas de fazê-lo, e cada uma delas apresenta vantagens."
- Right → "Tem dois jeitos de fazer isso e cada um tem lá suas vantagens, me deu trabalho escolher."

Source [Russell et al. 2025](https://arxiv.org/html/2501.15654v2).

### 6. First person all the time

This is one of the largest measured differences between human and AI text. In stories, first-person pronouns are 2.81% of words for humans and 0.21% for ChatGPT (d = 0.93). In AI rewrites, first person drops 50% (TextPulse, 60,786 pairs). In essays, the median is 29 self-references per thousand words for humans and 0 for GPT-4o, and the same holds for GPT-5.5, DeepSeek-V4 and Claude Sonnet 4.6 [measured]. Put "eu" in claims and opinions, not only in stories.

- Wrong → "Manter um workflow próprio de agentes é cada vez menos necessário, já que o harness oferece recursos nativos."
- Right → "Eu parei de manter meu workflow de agentes porque o harness já faz quase tudo que eu tinha montado."

Sources [Appel et al. 2025](https://www.nature.com/articles/s41599-025-06341-2), [TextPulse](https://textpulse.ai/research/ai-style-fingerprints), [HKU AJAL](https://caes.hku.hk/ajal/index.php/ajal/article/download/1554/780).

## Punctuation and rhythm

#### Monotonous rhythm (little variation in sentence length)

Models trim long sentences and nearly erase short, blunt ones, and the text settles in a 12 to 20 word band. Humans alternate a long period, strung together with commas, with a two-word sentence. In PT-BR the standard deviation of syllables per sentence was 32.97 for humans and 9.93 for the machine. Against TabNews, the direction was the same in all 70 model and language combinations. In PT the human mean is even shorter, but it varies much more.

- Wrong → "Eu usava um workflow com vinte comandos. Ele funcionava bem. Com o tempo, o harness evoluiu. Hoje boa parte disso ficou desnecessária."
- Right → "Eu tinha um workflow com vinte comandos e uns quarenta agentes que eu fui empilhando ao longo de um ano, cada um pra tapar um buraco que o Claude Code tinha na época, e aí veio a atualização do harness e metade disso virou peso morto. Apaguei."

[measured] [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf), [Imoto 2026](https://doi.org/10.5281/zenodo.21424903), [TextPulse burstiness](https://textpulse.ai/research/ai-burstiness-sentence-length), [Muñoz-Ortiz 2024](https://link.springer.com/article/10.1007/s10462-024-10903-2), [Desaire 2023](https://www.cell.com/cell-reports-physical-science/fulltext/S2666-3864(23)00200-X).

#### Paragraphs all the same size

AI builds a wall of tidy 2 to 3 sentence blocks. In human text, an eight-sentence paragraph sits next to a one-line one. Sentences per paragraph was the 2nd most important feature of a PT-BR classifier (13.7% of the gain). The only counterpoint is a paired Chinese corpus, which found no difference.

- Wrong → six paragraphs in a row of about 40 words each, all closing with a summary sentence.
- Right → a 120-word paragraph telling the bug, then "Pois é.", then a medium paragraph with the code.

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Imoto JA](https://doi.org/10.5281/zenodo.21413035), [Desaire 2023](https://www.cell.com/cell-reports-physical-science/fulltext/S2666-3864(23)00200-X), [EDM 2024](https://educationaldatamining.org/edm2024/proceedings/2024.EDM-long-papers.9/2024.EDM-long-papers.9.pdf), [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md).

#### Em dash (banned, and check again after translation)

The em dash has become a model-dependent signal. Claude Opus 5.5 cut 99% of it and GPT-6 barely uses it. But GPT-4o translations into PT and ES come out with 27.3 and 25.3 em dashes per thousand tokens, against 0.0 in human translations. The Brazilian ABNT2 keyboard does not even have an em dash. Keep the ban in PT and ES and check the EN version after translation. The legitimate exception is a numeric range (2024–2026).

- Wrong → "O setup [em dash] que levou meses [em dash] ficou obsoleto em uma semana."
- Right → "O setup, que levou meses pra montar, ficou obsoleto em uma semana."

[measured] [Style of Machines](https://aclanthology.org/2026.stygenai-1.5.pdf), [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update), [Washington Post via Boston Globe](https://www.bostonglobe.com/2025/11/13/business/chatgpt-writing-style-clues/), [Pew 2026](https://www.pewresearch.org/data-labs/2026/08/20/how-much-of-the-internet-is-written-with-ai/), [BBC Brasil](https://www.bbc.com/portuguese/articles/c4gkwxq8we3o).

#### Little punctuation variety (parentheses, "!" and "?" in the body are human)

In PT-BR, punctuation diversity is the strongest feature on the human side (δ = +0.725). Humans use exclamation marks more than a hundred times as often as current models, and many more asides in parentheses and quotes. In PT, human pages have 2.18 question marks and 2.44 exclamation marks per thousand words, against 0.34 and 0.04 for AI. João's rule 3 applies to titles. In the body, a real aside and a "!" count in favor. Do not delete João's asides in a humanizing pass.

- Wrong → "Esse hook roda antes de cada commit. Ele valida o lint. Isso evita retrabalho."
- Right → "Esse hook roda antes de cada commit e valida o lint (demorei uns três meses pra perceber que dava pra fazer isso), funciona!"

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Graphite](https://graphite.io/research/ai-tells), [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [Alonso Simón 2025](https://doi.org/10.58859/rael.v23i1.666).

#### A real question, left open

This differs from the rhetorical question answered on the spot ("O resultado? X"), which is covered as an AI signal. Humans leave a question open, ask the reader, or ask themselves.

- Wrong → "Não está claro se o harness vai suportar isso no futuro."
- Right → "Será que na próxima versão eles resolvem a ordem dos hooks? Não sei, mas eu apostaria que sim."

[measured] [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [TextPulse](https://textpulse.ai/research/ai-style-fingerprints).

#### Period staccato with a punchline closer (LinkedIn style)

Short sentences with periods, a repeated word and a punchline at the end. Brazilian readers describe this as "tara por usar ponto" (an obsession with periods). It is the same low-variation problem, from the short side.

- Wrong → "É pensar diferente. Planejar diferente. Automatizar diferente. E isso muda tudo."
- Right → "Eu tive que repensar como eu planejo as tarefas, porque metade do que eu automatizava o harness já faz."

[observed] [Miqueleto](https://pt.linkedin.com/posts/rafamiqueleto_nao-sei-voc%C3%AAs-mas-d%C3%A1-pra-notar-muito-f%C3%A1cil-activity-7350896618423889920-QCxT), [Andrade](https://pt.linkedin.com/posts/arthurandraderj_eu-n%C3%A3o-aguento-mais-posts-de-ia-que-s%C3%A3o-activity-7465359922877247488-D5QK), [Cruz](https://pt.linkedin.com/posts/wellingtoncruz_o-linkedin-est%C3%A1-cheio-de-textos-assim-escrito-activity-7382148149491941376-wFJL).

#### Neighboring sentences with the same shape

Two or three sentences in a row use the same template, and the text takes on a metronome beat. In the paired Chinese corpus this appeared 1.96 times more in AI. There is no measurement in PT.

- Wrong → "O harness gerencia os subagentes. O harness controla os hooks. O harness carrega as skills."
- Right → "O harness gerencia os subagentes e os hooks, e as skills ele carrega sozinho quando o pedido bate com a descrição."

[measured, Chinese only] [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md).

#### Italics on a single word for emphasis

Claude italicizes a word (*nunca*, *antes*) 11 to 27 times per 10 thousand words in novels. Nobody measured the human rate, but Brazilian blogs almost never do it.

- Wrong → "Eu *nunca* rodo isso *antes* do review."
- Right → "Isso eu não rodo antes do review de jeito nenhum."

[measured, no human baseline] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

## Sentences

#### Gerund tail (", garantindo", ", permitindo", ", tornando")

This is the PT equivalent of the participial clause that closes a sentence in English. GPT-4o uses this kind of clause 5.3 times more than humans, and base models stay at the human rate, so instruction tuning causes it. Each gerund adds a second claim nobody asked for.

- Wrong → "Migrei o pipeline para o harness, reduzindo o tempo de build e permitindo que o time focasse no produto, garantindo entregas mais rápidas."
- Right → "Migrei o pipeline pro harness e o build caiu de 8 pra 3 minutos, o resto do ganho eu ainda não sei medir."

[measured, in English] [Reinhart et al. PNAS 2025](https://www.pnas.org/doi/10.1073/pnas.2422455122), [Wikipédia PT](https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:Sinais_de_texto_gerado_por_intelig%C3%AAncia_artificial).

#### Nominal style (-ção, -mento, -dade instead of the verb)

AI turns action into a noun, like "a implementação de" or "a otimização do". GPT-4o does this 2.1 times more than humans, and AI rewrites go from 58 to 75 nominalizations per thousand words (d = 1.12). In the PT corpus, humans have more verbs and pronouns and the machine more nouns and adjectives. If a sentence has more than one -ção, -mento or -dade, turn at least one into a verb with "eu".

- Wrong → "A implementação da migração possibilitou a redução do tempo de execução e a melhoria da manutenibilidade."
- Right → "Quando eu migrei, os testes ficaram mais rápidos e mexer no código ficou menos chato."

[measured] [Reinhart et al.](https://www.pnas.org/doi/10.1073/pnas.2422455122), [TextPulse](https://textpulse.ai/research/ai-style-fingerprints), [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf), [Terčon & Dobrovoljc](https://arxiv.org/pdf/2510.05136v1.pdf).

#### Pairs joined by "e" (rápido e confiável, segurança e escalabilidade)

This is the two-item version of the triad, which sounds balanced and says little. In PT-BR, the machine has more adjectives coordinated with "e" (d = 0.512), and humans coordinate verbs ("fiz, testei e desisti"). Keep only the word that is true.

- Wrong → "O setup ficou mais simples e eficiente, com mais segurança e escalabilidade."
- Right → "O setup ficou menor, eu apaguei uns doze comandos e ninguém sentiu falta."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Reinhart et al.](https://www.pnas.org/doi/10.1073/pnas.2422455122).

#### Formal contrast in series (mas, porém, contudo, no entanto)

In PT-BR, the strongest dependency pattern on the machine side is a verb coordinated with "mas" (d = 0.632), which gives a text of staged argument. Humans move forward by adding things with "e", "aí" and "daí". Keep a "mas" where there is a real turn.

- Wrong → "O Claude Code faz quase tudo sozinho, mas ainda tem limites. Porém, isso não é um problema, contudo exige atenção."
- Right → "O Claude Code faz quase tudo sozinho e eu fui desligando meus comandos um por um, sobrou o de deploy que eu não confio nele pra rodar."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf).

#### Variants of "não é X, é Y" (menos X e mais Y, em vez de simplesmente, ", não Y")

When the model learns to avoid "not X, but Y", the contrast moves elsewhere. Claude Opus 5 uses "less like a _ and more like" 105 times more than humans and "rather than merely" 160 times more, and GPT-6 Astra uses "the _ is not simply" 576 times more. In Claude Code text, the ", not Y" tail appears 7.9 times per 10 thousand words, against 1.4 for all the classic AI words combined. In PT the templates are "menos um X e mais um Y", "é mais do que um X", "em vez de simplesmente", "não se trata apenas de" and ", não um X". Say the Y directly.

- Wrong → "O Claude Code hoje é menos uma ferramenta e mais um colega de time. O problema era de contexto, não de modelo."
- Right → "Hoje eu deixo o Claude Code rodar a suíte de testes e abrir o PR sozinho, eu só reviso. O modelo tava ok, faltava contexto."

[measured] [Graphite](https://graphite.io/research/ai-tells), [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/), [Pangram](https://www.pangram.com/signs-of-ai-writing).

#### Negation in two sentences ("Não é X. É Y.")

This is the contrast split into two short sentences, and it also produces the period rhythm João already flagged. On the web, negative parallelism nearly tripled between 2023 and 2025 (from 0.87 to 2.72 per 10 thousand words).

- Wrong → "Não é sobre a ferramenta. É sobre o processo."
- Right → "A ferramenta mudou pouco, o que mudou foi como eu organizo o trabalho antes de abrir ela."

[measured] [Pew 2026](https://www.pewresearch.org/data-labs/2026/08/20/how-much-of-the-internet-is-written-with-ai/), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Explainer clause at the end (", o que explica por que", ", e é por isso que")

The sentence ends by explaining itself. In Claude Code text this appears 13.7 times per 10 thousand words, and there is no human baseline.

- Wrong → "O contexto enche rápido, o que explica por que o agente esquece as regras no meio da tarefa."
- Right → "O contexto enche rápido e no meio da tarefa o agente esquece as regras, eu vi isso acontecer umas três vezes ontem."

[measured, no human baseline] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Label as subject ("O pulo do gato é", "A verdade é que", "O segredo é")

A label noun opens the sentence and announces the reveal before it arrives. It is the new version of "Here's the thing". In PT it shows up as "A pegadinha é", "A resposta honesta é", "O grande lance é" and "E aqui está a sacada".

- Wrong → "O pulo do gato é simples: deixar o agente planejar antes de codar."
- Right → "Eu peço o plano antes do código, e só isso já cortou metade das idas e voltas."

[observed] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/), [PostHero](https://posthero.ai/blog/ai-words-to-avoid), [Claudisms](https://claudisms.ai/).

#### Count announcement ("Duas ressalvas.", "Três coisas mudaram.")

A standalone sentence that says how many items are coming before giving them, and it also pulls in the triad. It appeared 69 times in 279,575 words written by Claude.

- Wrong → "Três coisas mudaram. Primeiro, o contexto. Segundo, os hooks. Terceiro, os subagentes."
- Right → "O que mais mudou pra mim foi o contexto, os hooks e os subagentes vieram depois e eu uso bem menos."

[measured, no human baseline] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Inanimate subject and components with a will of their own

A thing becomes the subject ("o harness decide", "o contexto agradece", "a mudança chegou silenciosa") and takes the place of whoever acted, usually João. This clashes head-on with rule 6.

- Wrong → "O harness decide sozinho quando compactar, e o contexto agradece."
- Right → "Eu deixei o harness compactar sozinho e parei de perder contexto no meio da tarefa."

[observed] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/), [Signal Box](https://research.signalbox.studio/research/opus-5-5-articles-vs-novels/), [paddo.dev](https://paddo.dev/blog/a-dial-worth-turning/).

#### Textbook pronoun placement (enclisis and mesoclisis)

AI follows the school norm ("Percebi-me", "atualizá-lo", "Dir-se-ia"). Brazilians use proclisis and even start sentences with a pronoun, and this already shows up in magazine columns. In a personal blog, "atualizar ele" is natural. Nobody measured enclisis in LLM text, so the link to AI is an inference.

- Wrong → "Percebi-me refém do meu próprio setup e decidi atualizá-lo."
- Right → "Me peguei refém do meu próprio setup e resolvi atualizar ele."

[observed] [Valadares/UFVJM](https://site.ufvjm.edu.br/revistamultidisciplinar/files/2015/05/Fl%C3%A1vio-Valadares.pdf), [Veredas/UFJF](https://periodicos.ufjf.br/index.php/veredas/article/download/43701/28277/205892), [OpenL](https://blog.openl.io/pt/brazilian-vs-european-portuguese/).

#### Litotes ("não é raro", "não foi nada mau")

Asserting something by denying its opposite. The direct form says the same thing with less detour.

- Wrong → "Não é raro o hook falhar, e o resultado não foi nada mau."
- Right → "O hook falha direto, mas o resultado ficou bom."

[opinion] [Thais Paneto](https://pt.linkedin.com/posts/thaispaneto_escritacomia-produ%C3%A7%C3%A3odeconteudo-inteligenciaartificial-activity-7526739361875357697-N3O1).

#### Correction of the old rule, passive voice is NOT a reliable signal

GPT-4o uses agentless passive at about half the human frequency. Do not convert every passive to active as an anti-AI measure. Gerund tails and nominalization weigh much more. João's natural passive stays.

- Wrong (blind rule) → "o revisor realizou o merge do PR ontem"
- Right → "O PR foi mergeado ontem e eu só vi hoje de manhã."

[measured, in English] [Reinhart et al.](https://www.pnas.org/doi/10.1073/pnas.2422455122).

## PT and EN vocabulary

#### Claude's sincerity tics (genuinamente, honestamente, sinceramente, de fato, realmente)

Anthropic's own system prompts forbid "genuinely", "honestly" and "actually", but only on claude.ai. Claude Opus 5 wrote "is genuinely" 1,021 times against 4 in human articles. In 279 thousand words of Claude Code, "genuinely" appears 52 times and "actually" 114. In PT the equivalents are genuinamente, honestamente, sinceramente, de fato, na verdade (as decoration), realmente and francamente.

- Wrong → "Isso é genuinamente melhor que o setup antigo, e honestamente eu não esperava."
- Right → "Ficou melhor que o setup antigo, e eu não esperava isso não."

[measured] [Prompt Opus 4.8](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-opus-4-8), [Prompt Fable 5.1](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-fable-5-1), [Graphite](https://graphite.io/research/ai-tells), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Announcing that it matters ("isso importa", "por que isso importa", "o que realmente importa")

This is the strongest measured signal of Claude Opus 5.5. "This matters" appears 116 times more than in human text, "why _ matters" 92 times more, and "distinction matters" never appears in human text. Remove the sentence and show the consequence.

- Wrong → "Essa diferença importa porque muda a forma como trabalhamos."
- Right → "Por causa disso eu parei de abrir três terminais."

[measured] [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update), [Graphite](https://graphite.io/research/ai-tells).

#### Long, Latinate words (utilizar, realizar, possuir, efetuar, disponibilizar, viabilizar, potencializar)

In PT, the machine uses more syllables per word (2.39 against 2.17, d = 1.87) and rarer, later-acquired words. Humans use words learned early, concrete and easy to picture. Use the word you would say out loud and name concrete objects (the terminal, the file, the error message).

- Wrong → "Para realizar a migração, utilizei uma ferramenta que possui suporte nativo a hooks e disponibiliza diversas funcionalidades."
- Right → "Pra fazer a migração eu usei uma ferramenta que já tem hook nativo e faz muita coisa sozinha."

[measured] [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf), [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Antonelli 2025](https://www.scielo.br/j/tl/a/PhbtJMN7DygfqTfnDnS8zZv/?format=pdf&lang=pt), [TextPulse](https://textpulse.ai/research/ai-style-fingerprints).

#### Measured words of generated PT (cenário, fundamental, essencial, crucial, especialmente, não apenas)

Against human pages on the same subject, "cenário" appears in 30% of AI articles and 3% of human ones. "Fundamental/essencial/crucial" appears in 62% against 11%, "especialmente" in 42% against 6%, and "não apenas/não só" in 28% against 8%. Another PT analysis found "além disso", "mas também", "em relação a", "importância", "é fundamental", "é essencial" and "para garantir" on the machine side. On the human side were "por isso", "vai", "então" and "porque".

- Wrong → "No cenário atual, é fundamental entender o harness, especialmente porque ele não apenas organiza os agentes, mas também..."
- Right → "Hoje vale entender o harness, principalmente porque ele já organiza os agentes sozinho."

[measured] [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [Rodrigues et al. 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12969083/).

#### Formal connective density (além disso, no entanto, dessa forma, nesse sentido)

No connective is banned. What gives it away is density and the habit of opening a paragraph with one. In a human PT corpus (Brazilian blogs from 2018 to 2021, Wikipedia, Agência Brasil), 154 of 212 typical AI expressions never appeared. Even the most common stayed below one per thousand words ("no entanto" 0.27, "além disso" 0.18, "dessa forma" 0.12). The target is zero or one per post. Cut the connective or state the real relation ("por isso", "mesmo assim", "só que", "aí").

- Wrong → "Além disso, o harness gerencia contexto. Dessa forma, nesse sentido, vale ressaltar que o workflow ficou mais leve."
- Right → "O harness também gerencia o contexto sozinho, por isso eu apaguei o comando que fazia resumo da sessão."

[observed, single-site corpus, not peer reviewed] [Sem Lero-Lero](https://semlerolero.com.br/blog/palavras-que-entregam-texto-de-ia), [Exame](https://exame.com/tecnologia/examelab/como-saber-se-um-texto-foi-feito-por-inteligencia-artificial/), [Fast Company Brasil](https://fastcompanybrasil.com/ia/5-formas-identificar-texto-criado-inteligencia-artificial/).

#### Announcement crutch and the "vale X" family (vale ressaltar, é importante destacar, cabe mencionar, vale lembrar)

The phrase announces that something important is coming and does not say the thing, and it can be removed whole without taking any meaning with it. In Claude's text, the "worth X" family appeared 85 times in 61 pages.

- Wrong → "Vale ressaltar que é importante destacar que os hooks continuam úteis."
- Right → "Os hooks continuam úteis, eu uso um pra bloquear commit com segredo."

[observed] [Sem Lero-Lero](https://semlerolero.com.br/blog/palavras-que-entregam-texto-de-ia), [Exame](https://exame.com/inteligencia-artificial/estas-x-frases-entregam-que-seu-texto-foi-escrito-por-inteligencia-artificial-como-evitar/), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/), [IAê](https://iaenews.substack.com/p/as-100-palavras-que-fazem-seu-texto).

#### Adjectives that judge without describing (deliberado, consistente, sólido, significativo, robusto, prático)

Each model has its own set. In Claude it is deliberate (26x), steady, measured, dependable, thoughtful and meaningful. In GPT-6 it is dependable (59x) and practical (26x). In Gemini it is profound, immense and incredibly. In PubMed, 66% of the excess style words in 2024 were verbs and 14% adjectives. Replace them with a number or a detail you can see.

- Wrong → "Uma solução incrivelmente prática, meticulosa e significativamente mais robusta."
- Right → "Rodou 40 dias sem eu precisar mexer."

[measured] [Graphite](https://graphite.io/research/ai-tells), [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update), [Kobak et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC12219543/), [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf).

#### Totalizers and superlatives (o mecanismo inteiro, de longe o mais, cada um dos, absolutamente)

Claude frames everything as complete or extreme. "Single most" and "arguably the most" never appear in GPT-6, and "every single" appears 112 times more in Claude Opus 5.

- Wrong → "Esse é o mecanismo inteiro. É de longe a mudança mais importante do ano."
- Right → "Pra mim foi a mudança que mais fez diferença esse ano, mas eu uso pouco das outras então posso estar enviesado."

[measured] [Graphite](https://graphite.io/research/ai-tells), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Benefit without cost (sem abrir mão de, sem perder, sem comprometer)

AI promises gain without a price, and a real dev post says what it cost. "Without requiring" appears 70 times more in GPT-6 and "without losing" 6.1 times more in Claude Opus 5.

- Wrong → "Simplifiquei o setup sem abrir mão da flexibilidade e sem perder controle."
- Right → "Simplifiquei o setup e perdi umas coisas, o comando de review que eu tinha era melhor que o nativo e eu sinto falta dele."

[measured] [Graphite](https://graphite.io/research/ai-tells).

#### Mannered prose (metaphor instead of the literal sentence)

Anthropic calls Claude's habit of decorating where a plain sentence exists "mannered prose". This covers exchange and labor verbs for abstract things ("carrega o peso", "paga o preço", "faz o trabalho pesado", "ganha seu lugar") and "load-bearing" ("a peça que segura tudo"). Claude Opus 5.5 still does this 1.6 times more than humans. Anthropic's own guide suggests putting "Please remove all mannered prose." in the prompt.

- Wrong → "Esse hook é a peça que segura o resto, ele faz o trabalho pesado e paga o próprio custo."
- Right → "Sem esse hook o build quebra, e ele roda em menos de um segundo."

[measured] [Guia Fable 5.1](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-1), [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update).

#### Off-the-shelf analogy ("pense nisso como um canivete suíço")

The stock is small (orchestra conductor, Swiss army knife, lighthouse, bridge, compass, scaffolding) and usually comes with "Pense nisso como" or "É como se". It gets worse when the same metaphor runs through the whole post or when historical comparisons pile up ("assim como foi com a web, o mobile e a cloud").

- Wrong → "Pense no harness como um maestro de orquestra, que coordena cada agente como um instrumento."
- Right → "O harness faz o que eu fazia na mão com 20 comandos, ele decide sozinho qual agente chamar."

[observed] [tropes.fyi](https://tropes.fyi), [Bremner 2026](https://stevebremner.com/2026/08/metaphors-ai-overuses), [Cheng et al. 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12808644/).

#### Transition to the future (olhando pra frente, o que vem pela frente, isso adiciona mais uma camada)

In Claude Opus 5.5, "looking ahead the" appears 40 times more than in human text, "adds another layer" 27 times and "what comes next" 24 times. In Gemini the habit is "além disso", "adicionalmente" and "em última análise".

- Wrong → "Olhando pra frente, o que vem a seguir adiciona mais uma camada a essa discussão."
- Right → "Semana que vem eu vou testar o mesmo fluxo no repo do trabalho, que é bem maior, e conto aqui se quebrou."

[measured] [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update).

#### Reader-benefit language (pode te ajudar a, facilita, é especialmente útil)

Claude Opus 5.5 slips into a tutorial tone. "Is especially helpful" appears 12 times more and "can help you" 8 times more than in Opus 5. A personal post tells what happened to João.

- Wrong → "Esse hook é especialmente útil e pode te ajudar a evitar erros, tornando o fluxo mais fácil."
- Right → "Esse hook me salvou de commitar um .env pelo menos duas vezes."

[measured] [Graphite Opus 5.5](https://graphite.io/research/ai-tells-opus-5-5-update).

#### Silenciosamente, discretamente, sem alarde

The adverb suggests hidden drama. It is on the mid-2026 GPT-6 vocabulary list and also appears in Claude Code (silently 25 times, quietly 14).

- Wrong → "A Anthropic mudou silenciosamente o harness e meu workflow ficou obsoleto sem alarde."
- Right → "Eu só percebi que o harness tinha mudado quando li o changelog da 2.1."

[observed] [Wikipedia](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing), [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/), [PostHero](https://posthero.ai/blog/ai-words-to-avoid).

#### Synonym rotation (repeat the plain word)

Humans repeat the noun and even the same sentence opening ("Eu...", "Eu..."). AI varies it (ferramenta, solução, plataforma) and ends up with higher lexical diversity within the text (MATTR 0.785 for humans and 0.827 for AI). In human texts, consecutive sentences start with the same word 7.2 times per 100 transitions, against 2.7 for AI. This corrects the old rule about repeated openings, which should target only formulaic anaphora ("É pensar. É planejar."). Repeating "eu" or repeating the noun is human.

- Wrong → "O harness executa a tarefa. A ferramenta então valida o resultado, e a solução por fim registra tudo."
- Right → "O harness roda a tarefa, depois o harness valida e loga tudo. Eu gosto do harness por isso."

[measured] [TextPulse](https://textpulse.ai/research/ai-style-fingerprints), [Style of Machines](https://aclanthology.org/2026.stygenai-1.5.pdf), [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Russell et al.](https://arxiv.org/html/2501.15654v2).

#### Missing "porque", "se", "quando", "ia", "acho que"

AI uses fewer causal and conditional conjunctions and less would, might and could, and uses more "can". In PT, write the reasoning with "porque", "se" and "quando", and use conditional and hedging ("ia", "teria", "acho que") instead of "é possível" and "pode-se". The measurement is in English and the transfer to PT is an inference.

- Wrong → "É possível configurar hooks para automatizar a validação. Pode-se também integrar com o CI."
- Right → "Se eu tivesse descoberto os hooks antes, acho que nem teria escrito metade desses comandos, porque era isso que eles faziam."

[measured, in English] [Terčon & Dobrovoljc](https://arxiv.org/pdf/2510.05136v1.pdf).

#### Empty nouns (algo, coisa, nada, tudo)

Claude picks an empty noun where a specific one exists, often in the form of a maxim.

- Wrong → "Algo mudou no harness, e nada mais foi igual."
- Right → "O harness ganhou subagentes nativos, e aí meus 45 agentes ficaram sem função."

[measured, no human baseline] [Bitsy](https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/).

#### Calques of corporate English (no final do dia, entregar valor, mergulhar fundo, jornada, alavancar, desbloquear, navegar)

These are expressions that sound run through a translator, and some are direct calques of English AI vocabulary (delve becomes mergulhar, leverage becomes alavancar, landscape becomes cenário, testament becomes "verdadeiro testemunho").

- Wrong → "No final do dia, o que realmente entrega valor é mergulhar fundo na sua jornada com o Claude Code."
- Right → "No fim das contas o que me ajudou foi ler o changelog do Claude Code, coisa que eu nunca fazia."

[observed] [unslop ptbr](https://github.com/badmuriss/unslop/blob/a952141f/references/ptbr.md), [Jefferson Barbosa](https://jeffersonfbarbosa.substack.com/p/voce-esta-falando-como-o-chatgpt), [O Tecido](https://otecido.com.br/article/o-escritorio-comecou-a-falar-como-o-chatbot), [Correria Digital](https://correria.digital/sotaque-de-ia/).

#### "Simplesmente", "basta", "é só", "fácil" in instructions

In a tutorial step, these minimizers sound like marketing and talk down to the reader. The Google and Vercel guides say to avoid them. An "aí é só esperar o build" inside João's narrative is normal speech and can stay.

- Wrong → "Para resolver, basta simplesmente adicionar a flag e tudo funcionará facilmente."
- Right → "Eu adicionei a flag --no-cache e o build passou."

[observed] [Google style](https://developers.google.com/style/tone), [Quegenx TELLS](https://github.com/Quegenx/agent-skills/blob/main/skills/anti-ai-slop/anti-slop-writing/TELLS.md).

#### EN list for translations (secondary, ages)

In PubMed the common set is across, additionally, comprehensive, crucial, enhancing, exhibited, insights, notably, particularly and within ("delves" r = 28.0). At least 13.5% of 2024 abstracts went through an LLM. ChatGPT swapped delve for core (5x) and modern (more than 8% of messages). Wikipedia's GPT-6 list has challenge, clearer, dependable, foster, leverage, matters, practical, prioritize, quietly and steady. Use these lists only as a secondary check.

- Wrong → "The core idea is a modern approach to agent orchestration."
- Right → "The idea is simple, I stopped orchestrating agents myself."

[measured] [Kobak et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC12219543/), [Washington Post via Boston Globe](https://www.bostonglobe.com/2025/11/13/business/chatgpt-writing-style-clues/), [Wikipedia](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing).

## Titles and descriptions

#### Title with a colon ("Tema: subtítulo explicativo")

LLMs put a colon in almost every title, even when the prompt forbids it. In one test, Phi-3.5 did it in 97.8% of 3,006 headlines, and the same happened with Claude 3.5 Sonnet and GPT-4o. In scientific titles, ChatGPT-4 used a colon in 100% of cases and humans in 30%. On HN /best, only 2 of 30 titles had a colon.

- Wrong → "Claude Code Harness: como a nova arquitetura de agentes mudou meu workflow"
- Right → "O Claude Code engoliu meu workflow"

[measured] [GATTINA CLiC-it 2024](https://aclanthology.org/2024.clicit-1.121.pdf), [Sebo et al. 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13367301/).

#### Parenthetical tag-on (see João's rule 3) [observed]

#### Long title that tries to hold the whole post

An AI title tries to carry the tool, the method, the result and the audience. In scientific titles, the median was 16 words for ChatGPT and 12.5 for humans. Pick one fact or one feeling.

- Wrong → "Como o harness do Claude Code com subagentes, hooks e skills substituiu meu workflow de 20 comandos e 45 agentes"
- Right → "Joguei fora 45 agentes que eu mesmo criei"

[measured] [Sebo et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC13367301/), [KASBA](https://kasba.or.kr/uploads/papers/NODE12408905.pdf).

#### Discovery verb opening the title (Desvendando, Desbloqueando, Dominando, Explorando, Revolucionando)

In Scopus, titles with "Revolutionizing" went from 80 in 2022 to 616 in 2023, and "Unveiling" and "Unlocking" grew more than 130% a year. In PT the template is the gerund at the start of the title.

- Wrong → "Desvendando o harness do Claude Code: o que muda para devs"
- Right → "Fui ver o que o harness do Claude Code faz por baixo"

[measured] [Comas-Forgas et al. 2024](https://doi.org/10.1002/leap.1647).

#### No strong word at all, or too much hype

Without instruction, an AI title comes out neutral and explanatory. In Korean headlines, 35.4% of journalists' headlines had a stimulating word, against 12.5% of ChatGPT's. When someone asks for "engaging", the model overshoots and comes back with exclamation marks, CAPS and "SHOCKING". A human title has one strong, honest word.

- Wrong → "Uma análise das mudanças no harness do Claude Code e seus impactos no desenvolvimento"
- Right → "Demorei seis meses pra perceber que o Claude Code já fazia o que meu setup fazia"

[measured] [KASBA](https://kasba.or.kr/uploads/papers/NODE12408905.pdf), [ACM TSC 2026](https://dl.acm.org/doi/full/10.1145/3839336), [Gherhes 2024](https://www.mdpi.com/2673-5172/5/4/110).

#### SEO power words (guia definitivo, tudo o que você precisa saber, [2026])

SEO formula files hand these words to the LLM as a rule. On a personal blog, a post that calls itself a complete guide reads like a content farm.

- Wrong → "Claude Code em 2026: o guia definitivo com tudo o que você precisa saber"
- Right → "O que eu ainda configuro à mão no Claude Code"

[observed] [Mnemosyne-AI](https://github.com/dhaher-labs/Mnemosyne-AI/blob/main/skills/seo-content-writer/references/title-formulas.md), [EarnQuill](https://earnquill.com/blogging/how-to-write-blog-headlines).

#### Recap title ("X, e o que aprendi")

First comes the event and then the promise of lessons. It is LinkedIn's "lessons learned" template, which appeared in 26 of 100 AI posts.

- Wrong → "Criei 45 agentes, o harness tornou eles inúteis, e o que eu aprendi com isso"
- Right → "Criei 45 agentes e o Claude Code tornou quase todos inúteis"

[observed] [Desloppy](https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai).

#### Telegraphic title without articles

To fit keywords, the model cuts articles and connectives. In PT this reads as machine output, because a human title keeps "o", "meu" and a verb.

- Wrong → "Claude Code harness: agentes, hooks e workflows modernos"
- Right → "Meu workflow de agentes virou peso morto"

[observed] [GATTINA](https://aclanthology.org/2024.clicit-1.121.pdf).

#### Title Case and a final period in a PT title

In Portuguese, only the first word and proper names are capitalized. Estadão also does not put a period in titles. This applies to the post title and to subheadings.

- Wrong → "## O Que Mudou No Harness Do Claude Code."
- Right → "## O que mudou no harness do Claude Code"

[observed] [Manual do Estadão](https://www.estadao.com.br/manualredacao/esclareca/t.php), [Folha](https://www1.folha.uol.com.br/folha/circulo/manual_texto_m.htm), [Wikipédia PT](https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:Sinais_de_texto_gerado_por_intelig%C3%AAncia_artificial).

#### Description repeated in the first paragraph (double introduction)

In Astro, the description shows under the title, and the first paragraph tends to paraphrase it. That gives the same template two chances to appear. The first paragraph should start after what the description said.

- Wrong → description "Criei um workflow com 20 comandos e hoje o Claude Code faz quase tudo sozinho" and first paragraph "Há alguns meses eu criei um workflow com 20 comandos. Hoje, o Claude Code faz quase tudo isso sozinho."
- Right → same description, and the first paragraph "O que me fez perceber foi um sábado que eu fui atualizar o OMC e metade dos comandos dava conflito com os nativos."

[observed] [AEO Content](https://aeocontent.com/research/which-parts-of-an-ai-written-article-give-it-away/), [Mike Fluff](https://www.mikefluff.com/pt/ai-text-checker).

#### Generic subheadings and too many subheadings

"Introdução", "Contexto", "Por que isso importa", "Principais aprendizados", "Desafios e perspectivas" and "Considerações finais" would fit any article. The model also adds subheadings nobody asked for. 40% of AI articles in PT had Markdown headings, and a Chinese corpus measured about 10 subheadings per generated article against 1 or 2 in human ones. For a 900-word post, use 0 to 3 subheadings that name what is there. The counterpoint is a pilot with N = 60, which found no significant difference in header use.

- Wrong → "## Por que isso importa", "## Desafios e perspectivas futuras", "## Considerações finais"
- Right → "## O hook que eu não consegui matar", "## Onde o /code-review nativo ainda erra"

[measured for volume, observed for generic] [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md), [Build to Launch](https://buildtolaunch.ai/p/make-ai-writing-sound-human), [Godar 2026](https://doi.org/10.1109/gaiss66401.2026.11779697).

#### Positive model (what a well-voted human title looks like)

On HN /best and TabNews, a well-voted title is usually a plain sentence in normal case, with a first-person event, a real number and sometimes slang, with no colon and no parentheses. The TabNews examples are "Demorei 3 dias pra entender que meu voice agent perdia 300ms esperando o LLM terminar" and "A mesma tarefa no Claude Code custou de US$ 0,263 a 0,050 sem eu mudar nada". TabNews has titles that look AI-made, so HN is a cleaner reference [observed].

## Post structure

#### Conclusion that repeats the opening ("Em resumo", "Em suma", "Conclusão")

This is the strongest measured structural signal in blogs. In SlopShape (2,250 human posts from before ChatGPT against 11,250 AI mirrors), the closer that repeats the thesis was the trait most skewed toward AI. The numbers relayed by IntactVoice are 77% of AI closers repeating the opening against 12% of human ones. In PT, "em resumo/em suma/em conclusão" appears in 12% of AI articles and in 1% of human pages. A human post ends on the last new fact, a caveat or the next step.

- Wrong → "## Conclusão. Em resumo, o harness do Claude Code mudou muito. Vimos que os subagentes, os hooks e as skills substituem boa parte do meu workflow antigo."
- Right → "Ainda mantenho o hook de commit por fora, porque o do harness não respeita o gitmoji. Se isso mudar na próxima versão eu apago ele também."

[measured] [SlopShape](https://arxiv.org/html/2609.15369), [IntactVoice](https://intactvoice.com/guides/how-readers-spot-ai-writing), [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [Russell et al.](https://arxiv.org/html/2501.15654v2).

#### School-essay opening and closing

The openings are "Em um mundo cada vez mais...", "No cenário atual", "Nos dias de hoje", "Com o avanço da tecnologia", "Neste artigo vamos explorar" and "Você já parou para pensar". The closers are "Diante do exposto", "Espero ter ajudado", "E isso é só o começo", "Só o tempo dirá" and "Apesar dos desafios, o futuro é promissor". The first paragraph is the part that reads most like AI (87% in an internal test with 146 articles). Rewrite the opening by hand first, starting with something concrete.

- Wrong → "Em um mundo cada vez mais dominado por agentes de IA, neste artigo vamos explorar como o harness evoluiu."
- Right → "Abri meu ~/.claude ontem e tinha 20 comandos que eu não uso faz três meses."

[observed, and measured for the opening] [Sem Lero-Lero](https://semlerolero.com.br/blog/palavras-que-entregam-texto-de-ia), [AEO Content](https://aeocontent.com/research/which-parts-of-an-ai-written-article-give-it-away/), [Fast Company Brasil](https://fastcompanybrasil.com/ia/5-formas-identificar-texto-criado-inteligencia-artificial/).

#### Thesis roadmap before the first section

The relayed numbers are 93% of AI posts against 51% of human ones. With this, AI states the point three times (in the roadmap, in the body and in the summary). This puts numbers on the already covered pattern of writing about the document itself.

- Wrong → "Neste post vou mostrar o que mudou no harness, quais ferramentas eu abandonei e o que eu ainda uso por fora."
- Right → "Semana passada eu apaguei 14 dos 20 comandos que eu tinha no ~/.claude, e nada quebrou."

[measured] [SlopShape](https://arxiv.org/html/2609.15369), [IntactVoice](https://intactvoice.com/guides/how-readers-spot-ai-writing).

#### Old way against new way and escalating importance

The relayed numbers are 76% of AI posts against 26% of human ones for the old versus new template, and 88% against 52% for escalating importance. This weighs on João's titles ("deixou meu workflow obsoleto"). Keep the contrast only when it is literal and has a dated fact.

- Wrong → "O jeito antigo de configurar agentes ficou para trás. A nova geração do harness muda completamente a forma como trabalhamos."
- Right → "Em março eu tinha um comando /review meu, em outubro o /code-review nativo fazia a mesma coisa e eu tirei o meu."

[measured] [SlopShape](https://arxiv.org/html/2609.15369).

#### Nothing the reader can use

The relayed numbers are 97% of AI posts with no path for the reader to take part, against 38% of human ones. In a technical blog, include the file, the command, the repo link or the version.

- Wrong → "Espero que essas dicas ajudem você a repensar o seu workflow com IA."
- Right → "Meu settings.json atual tá no repo dotfiles, pasta claude/, e o hook de commit é esse aqui."

[measured] [SlopShape](https://arxiv.org/html/2609.15369).

#### Template blocks (TL;DR, Principais aprendizados, FAQ, mito contra fato, antes e depois, o que vem por aí)

In AEO Content's internal test, decision boxes read as AI in 100% of cases, before and after comparisons in 94%, key takeaways in 87% and FAQ in 81%, and the format alone was enough to give the signal. A personal post needs none of these blocks. If a reader's question matters, answer it inside the text.

- Wrong → "## Principais aprendizados" with three bullets and then "## Perguntas frequentes"
- Right → "alguém me perguntou no TabNews se dá pra usar isso sem o OMC, dá, eu testei numa máquina limpa"

[measured, vendor internal test] [AEO Content](https://aeocontent.com/research/which-parts-of-an-ai-written-article-give-it-away/), [agent-kb](https://agent-kb-autopublish.vercel.app/text-uniform-structure/).

#### Every section in the same template, with a moral at the end of each

The template is heading, intro paragraph, three bullets and a sentence that gives the lesson ("Isso mostra que..."). In human text, the structure follows the argument, so one section has three paragraphs and the next is a code block. To test it, delete the last sentence of each section and see if it is missed.

- Wrong → "...e o build caiu de 4 min pra 1 min. Isso mostra como simplificar o setup pode trazer ganhos reais."
- Right → "...e o build caiu de 4 min pra 1 min."

[observed] [Benchwrite](https://benchwrite.com/blog/how-to-spot-ai-written-text-using-structural-review), [Unscarcity](https://unscarcity.ai/static/docs/ai-slop-cleanup-guide.md), [Pangram PT](https://www.pangram.com/pt/blog/how-to-detect-ai-writing).

#### Markdown in running text (bullets with a bold label, lists for arguments)

In Pangram's corpus, Markdown appears 12 times more and bullets 9 times more in AI. 42% of AI articles in PT used bold without anyone asking. The "- **Label:** text" template reads like a slide. Lists are for steps, commands and files. For reasons and opinions, use a paragraph.

- Wrong → "- **Velocidade:** mais rápido", "- **Simplicidade:** menos comandos", "- **Confiabilidade:** menos erros"
- Right → "Ficou mais rápido e eu apaguei uns quinze comandos, erro eu ainda tenho, mas são outros."

[measured] [Pangram](https://www.pangram.com/signs-of-ai-writing), [Hastewire](https://hastewire.com/research/words-that-give-ai-away), [Freeburg 2026](http://arxiv.org/abs/2603.27006).

#### Lists always of three, with symmetric items

Vary the number of items and let a long item sit next to a two-word one. There is a measured caveat. In the paired Chinese corpus, parallelism within a sentence came out more human, and the triad finding did not repeat. So this applies to lists and sections, and does not ban parallelism within a sentence.

- Wrong → three sections, each with exactly 3 bullets of 6 to 8 words.
- Right → a list of 7 deleted commands (just the names in code), a 2-item aside in prose and no list in the third section.

[observed] [Unscarcity](https://unscarcity.ai/static/docs/ai-slop-cleanup-guide.md), [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md).

#### Comparison table for opinion

Use a table only for real data (times, versions, benchmarks).

- Wrong → a table "Workflow antigo contra Harness nativo" with rows "Complexidade alta/baixa".
- Right → a table with the build time measured before and after.

[measured, internal test] [AEO Content](https://aeocontent.com/research/which-parts-of-an-ai-written-article-give-it-away/).

#### Seams too smooth (each sentence repeats the previous one)

In PT-BR the machine has high semantic overlap between sentences (LSA δ ≈ -0.69), while humans jump, comment on the side and change subject without a bridge. Delete the bridge sentence that only repeats.

- Wrong → "O cache resolveu o problema de lentidão. Ao resolver esse problema de lentidão, o cache também melhorou a experiência."
- Right → "O cache resolveu a lentidão. Meu chefe nem percebeu, quem percebeu foi o cara do suporte que parou de me mandar print."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf).

#### Paragraph that does not pick up the previous one

The paragraph opens as if it stood alone, with "Além disso" instead of a reference to what was just said. Humans tie it with "foi aí que", "esse", "isso que eu falei". In Chinese, opening a paragraph without anaphora was 4.4 times more common in AI.

- Wrong → "...e o cache estourou. Além disso, os hooks também são uma parte importante do harness."
- Right → "...e o cache estourou. Foi aí que eu fui olhar os hooks, porque o que limpava o cache era meu e não do harness."

[measured, Chinese and HC3] [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md), [WROITER](https://wroiter.com/research/quantitative-signals/).

#### Famous company example instead of the author's own case

The template is "Empresas como a Shopify e a Stripe já usam...". This was 3 times more common in AI, in Chinese. The example has to be João's repo or the error he saw.

- Wrong → "Empresas como a Shopify e a Stripe já usam agentes de IA para automatizar code review."
- Right → "No projeto que eu mantenho, o /code-review pegou um null que passou por mim e por um colega no PR #212."

[measured, Chinese] [lieflat](https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md).

#### Artificial balance (both sides, no position)

GPT-4o presents arguments for both sides, and humans take a side. In PT, on the UEM university entrance exam, ChatGPT answered "uma combinação dos três fatores". In a Japanese study, it took the same side in all 50 essays of each topic.

- Wrong → "O harness é poderoso, mas workflows customizados também têm seu valor, e o ideal é encontrar um equilíbrio."
- Right → "Pra mim o harness ganhou. Mantive só dois comandos, e só porque o Claude Code ainda não faz deploy do jeito que eu quero."

[measured] [HKU AJAL](https://caes.hku.hk/ajal/index.php/ajal/article/download/1554/780), [Antonio & Antonelli 2025](https://periodicos.uem.br/ojs/index.php/ActaSciLangCult/article/view/72030), [Kobe](https://da.lib.kobe-u.ac.jp/da/kernel/0100487714/0100487714.pdf).

#### Text too long

In SlopShape, posts under 800 words tend to be human. On Brazilian Reddit, human comments averaged 43 words and those from GPT, Sabiá and Gemini between 329 and 441. Cut the sections that exist only to look complete (definitions the reader already knows, background, outlook).

- Wrong → a 1,500-word post with 400 words defining "agente", "hook" and "skill".
- Right → a 600 to 900 word post that starts at the change and links the documentation.

[measured] [SlopShape](https://arxiv.org/html/2609.15369), [WebMedia 2025](https://doi.org/10.5753/webmedia.2025.15908).

#### Code comments that narrate the obvious

In dev blogs, AI-written code comes with "// Passo 1", "Esta função é responsável por", NOTE and IMPORTANT on ordinary lines, and decorative separators. Humans comment little, explain the why and mix PT with EN.

- Wrong → "// Passo 1: Importar as dependências necessárias" and "// Esta função é responsável por ler o arquivo de configuração"
- Right → "// o Windows salva com BOM, por isso o trim"

[observed] [SynthScan](https://github.com/marcoramilli/SynthScan/blob/main/patterns/synthetic_patterns.md), [aislop](https://deepwiki.com/scanaislop/aislop/3.1-ai-slop-engine), [anti-ai-slop](https://github.com/zuancrisp/anti-ai-slop/blob/main/skills/antislop-code/SKILL.md).

#### Generic technical example (no version, foo/bar, invented error)

"Certifique-se de ter o Node instalado" with no version, YOUR_API_KEY and a paraphrased error message give the text away. Whoever did the work pastes the real version, path and stack trace.

- Wrong → "Primeiro, certifique-se de ter o Node.js instalado. Em seguida, configure suas variáveis de ambiente."
- Right → "Eu tava no Node 20.11 e o npm run build cuspia `ERR_REQUIRE_ESM` no astro.config.mjs, tive que trocar o require por import."

[opinion] [mr-k-man style guide](https://github.com/mr-k-man/llm-tips/blob/main/style_guide.md).

#### Vague, optimistic closer

In PT-BR, the machine has more positive emotion in LIWC (d = 0.472), and experts cite "conclusões otimistas e vagas". A real post complains and may end without resolving.

- Wrong → "Apesar dos desafios, o futuro do desenvolvimento com IA é promissor e cheio de possibilidades."
- Right → "Ainda não sei se volto a escrever comando próprio, por enquanto tô deixando o harness fazer e reclamando quando ele erra."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [Muñoz-Ortiz 2024](https://link.springer.com/article/10.1007/s10462-024-10903-2), [Russell et al.](https://arxiv.org/html/2501.15654v2).

## Voice and first person

#### Dense first person, no rhetorical "nós" (see rule 6)

Besides the lack of "eu", GPT-4 uses an inclusive, repetitive "nós" ("precisamos", "devemos", "podemos nos perguntar"). In essays on the same topic, "I" appeared 243 times in student texts and once in ChatGPT's. There is a caveat. Lay readers treat first person as a human signal, but on its own it does not tell them apart (Jakesch, N = 4,600), so the "eu" has to come with real content.

- Wrong → "Precisamos repensar a forma como usamos agentes. Podemos, então, nos perguntar se vale a pena manter um workflow próprio."
- Right → "Eu passei uns três meses mantendo 20 comandos e 45 agentes, e na real hoje eu uso uns quatro, o resto eu nem lembro que existe."

[measured] [Thorold 2025](https://hdl.handle.net/2077/90156), [Jiang & Hyland 2026](https://www.degruyterbrill.com/de/document/doi/10.1515/applirev-2025-0188/html), [Jakesch et al. PNAS 2023](https://www.pnas.org/doi/10.1073/pnas.2208839120).

#### Narrating in the past instead of the timeless present

In PT-BR, the no. 1 feature of a classifier was the share of verbs in the present indicative (25.4% of importance), a "timeless generative style". Humans focus more on the past (d = 0.595).

- Wrong → "Os subagentes permitem paralelizar tarefas e o harness gerencia o contexto de forma eficiente."
- Right → "Semana passada eu rodei três subagentes em paralelo pra revisar um PR, e foi a primeira vez que não precisei do meu script de orquestração."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf).

#### Brazilian colloquial register (pra, tá, tô, a gente, tem por há, dá pra)

In PT news, informal language was 54 to 72% lower in LLMs and netspeak about 81% lower. On Brazilian Reddit, reading human comments takes 2 to 7 years of schooling and reading the models' takes 10 to 12. Use the markers at a natural rate, without stuffing one into every sentence.

- Wrong → "Nós havíamos configurado diversos agentes, porém está claro que há formas mais simples de fazer isso."
- Right → "A gente tinha configurado um monte de agente, mas tá na cara que tem jeito mais simples de fazer isso."

[measured] [Rodrigues et al. 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12969083/), [WebMedia 2025](https://doi.org/10.5753/webmedia.2025.15908), [HC3](https://arxiv.org/pdf/2301.07597).

#### Oral markers and reactions (né, tipo, aí, enfim, sei lá, putz, kkk, emoji inside the sentence)

Humans have filler, mild swearing, loose English ("please", "já era") and emoji as a reaction mid-sentence. In the right dose this sounds human, and in excess it sounds forced.

- Wrong → "Os testes não foram implementados devido à complexidade de testar geração de imagens."
- Right → "Testes? Simplesmente não existe 😐 eu sei que é essencial, mas não faço a menor ideia de como testar geração de imagem, se alguém souber me fala, please."

[measured] [EPIA 2026](https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf), [TabNews thi](https://www.tabnews.com.br/thi/meu-primeiro-projeto-open-source), [humanaizer](https://humanaizer.io/pt/blog/como-deixar-o-texto-do-chatgpt-mais-natural-em-portugus-guia-prtico).

#### Impersonal where a human says "eu" (pode-se, acredita-se, foi identificado, faz-se necessário, é possível)

These forms hide who did the thing. A Brazilian dev writes "eu escolhi Python, eu escolhi a arquitetura".

- Wrong → "Foi identificado que a orquestração externa tornou-se desnecessária."
- Right → "Eu percebi que não precisava mais do meu orquestrador quando passei uma semana sem abrir ele."

[measured] [PROPOR 2026](https://aclanthology.org/2026.propor-2.22.pdf), [TabNews deividsousan](https://www.tabnews.com.br/deividsousan/sobre-minha-experiencia-criando-algo-100-por-cento-com-ia).

#### Taking a side with personal conviction (sempre, nunca, na real, eu acho, claro)

Boosters appear 4.01 times per thousand words in human essays and 1.75 in AI. "Always" appears 0.91 against 0.26 and "actually" 0.54 against 0.15. On hedging the evidence is mixed. The clear signal is the lack of commitment.

- Wrong → "Há vantagens e desvantagens em manter um workflow próprio, e a escolha depende do contexto de cada desenvolvedor."
- Right → "Eu acho que não vale mais a pena manter workflow próprio pra quase nada, sempre que eu tentei manter, quebrou na versão seguinte do Claude Code."

[measured] [He 2025](https://doi.org/10.22158/eltls.v7n6p103), [Jiang & Hyland](https://www.degruyterbrill.com/de/document/doi/10.1515/applirev-2025-0188/html).

#### Concrete detail and time anchor (date, weekday, version, how long it took)

In PT, the terms that stood out on the human side were "novembro", "terça-feira", "8:00" and "salário", and on the LLM side "importância", "é fundamental" and "para garantir". Humans tell little anecdotes ("ano passado", "um colega me falou"). Put at least one "when it happened to me" moment in each section.

- Wrong → "Após a atualização, o desempenho melhorou significativamente e o fluxo ficou mais eficiente."
- Right → "Depois que eu atualizei pra 2.1 numa terça, o build caiu de uns 40 segundos pra 12, e eu nem mexi no tsconfig."

[measured] [Rodrigues et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC12969083/), [Appel et al.](https://www.nature.com/articles/s41599-025-06341-2), [Graphite](https://graphite.io/research/ai-tells).

#### Round numbers that look made up (uns vinte minutos, meia dúzia, dois ou três, 23h47)

Claude learned to sound specific with round quantities nobody can check. The decorative timestamp is the LinkedIn version of this. Use only the numbers João really has.

- Wrong → "Em vinte minutos eu tinha meia dúzia de agentes rodando."
- Right → "Levei a tarde toda pra deixar quatro agentes rodando, e um deles eu desliguei no dia seguinte."

[measured for round numbers, opinion for timestamps] [Graphite](https://graphite.io/research/ai-tells), [Geostar](https://www.geostar.ai/resources/ai-writing-patterns-research-data/linkedin).

#### Complaining, being ironic and laughing at yourself

Positive emotion appears 114 to 133% more in LLM news in PT. Humans complain, use irony and mock their own over-engineering.

- Wrong → "Essa experiência foi extremamente enriquecedora e me trouxe aprendizados valiosos sobre automação."
- Right → "Confesso que fiquei meio puto, passei um fim de semana montando 45 agentes pra descobrir que o próprio Claude já fazia aquilo melhor."

[measured] [Rodrigues et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC12969083/), [Appel et al.](https://www.nature.com/articles/s41599-025-06341-2), [HC3](https://arxiv.org/pdf/2301.07597).

#### Asides, digressions and self-correction

An LLM answer stays stuck on the literal question, while humans comment on the side and correct what they just said ("quer dizer", "ou melhor", "pelo menos no meu caso"). Use it once per post, when it is true.

- Wrong → "A ferramenta resolve todos os problemas de orquestração."
- Right → "A ferramenta resolve a orquestração, quer dizer, quase toda, o paralelismo eu ainda faço na mão (isso é outro post)."

[measured qualitatively, and self-correction is observed] [HC3](https://arxiv.org/pdf/2301.07597), [He 2025](https://doi.org/10.22158/eltls.v7n6p103).

#### Direct "você" when giving advice

"Eu" tells the story and "você" gives the advice. Human articles use much more second person (Graphite, without a numeric ratio). A secondary guide attributes to Reinhart et al. rates of 52% and 63% of the human rate, but the table was not checked in the primary source.

- Wrong → "É possível configurar o hook no arquivo settings.json, o que permite ao desenvolvedor automatizar a tarefa."
- Right → "Se você quiser automatizar isso, joga o hook no settings.json e pronto."

[measured without a confirmed number] [Graphite](https://graphite.io/research/ai-tells).

#### Overly formal quotes and invented names

An AI quote speaks in the same clean register as the text. In GPT-4o and Claude 3.5 texts, "Emily" or "Sarah" appeared in 63 to 70% of articles. No invented colleagues or quotes. A real quote is short, truncated and colloquial.

- Wrong → "Como meu colega observou, a adoção de subagentes representa uma mudança significativa na forma como estruturamos fluxos de trabalho."
- Right → "Um colega olhou meu setup e falou \"cara, metade disso o Claude já faz\", e ele tava certo."

[measured] [Russell et al.](https://arxiv.org/html/2501.15654v2).

#### Credibility from textbook explanation instead of experience

AI earns authority by confidently explaining how the thing works. Humans earn authority by telling what they tested and what broke.

- Wrong → "O harness do Claude Code é composto por três camadas principais, que trabalham em conjunto para orquestrar as tarefas."
- Right → "Eu só entendi as camadas do harness quando um hook meu rodou duas vezes e fui ler o log."

[measured] [SlopShape](https://arxiv.org/html/2609.15369), [Godar 2026](https://doi.org/10.1109/gaiss66401.2026.11779697).

#### Generic topic with no personal reason

On TabNews, posts like "O que são hooks" or "Boas práticas de X", which repeat the documentation, are read as AI even when a human wrote them. Start from what happened to João.

- Wrong → "Hooks no Claude Code, o que são e como usar. Hooks são scripts executados em eventos do ciclo de vida..."
- Right → "Eu escrevi um hook que apagava meu .env sem querer, e foi assim que eu fui entender de verdade quando cada evento dispara."

[observed] [TabNews raulpy271](https://www.tabnews.com.br/raulpy271/como-o-chatgpt-esta-me-desmotivando-a-usar-o-tabnews), [TabNews lucasdiasnoronha](https://www.tabnews.com.br/lucasdiasnoronha/quando-tabnews-se-tornou-umlinkedin-nunca-vi-tanto-texto-fake-criado-por-ia-como-aqui).

#### Slang in quotes or in bold

When an LLM writes informally in PT, it marks the colloquial expression as if it were a deviation. Brazilians write gambiarra, deu ruim and na mão without quotes.

- Wrong → "Era uma \"gambiarra\" que funcionava, mas quando **deu ruim** eu tive que refazer tudo."
- Right → "Era uma gambiarra que funcionava, mas quando deu ruim eu tive que refazer tudo na mão."

[observed] [Lira & Barbosa 2026](https://periodicos.ufam.edu.br/index.php/amazonica/article/view/21436).

#### A little looseness is human (tem um, muito, meio que, o fato de que, o melhor que eu já usei)

Wikipedia records that wordiness, common intensifiers and plain superlatives appear more in human text. Prose that is too tight looks model-edited.

- Wrong → "A ferramenta destaca-se pela eficiência e configura-se como solução de referência."
- Right → "Tem uma coisa nessa ferramenta que eu acho muito boa, é de longe a melhor que eu já usei pra isso, e olha que eu testei umas cinco."

[observed] [Wikipedia](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing).

## EN/ES translation

#### Rewrite in the target language instead of translating (shining-through)

Translation keeps the shape of the PT sentence, and João's long comma-joined sentences turn into comma splices in English. More than 40% of GPT-4 translations had translationese errors. A two-step flow (translate, then polish in another pass) brought it down from 43% to 25%. Asking "be natural" in the same prompt did not help and sometimes made it worse. Make each version as a rewrite from the PT meaning, reorganize the sentences by the norms of the target language and do a separate polishing pass.

- Wrong → "I tested this for two weeks, it broke three times, then I gave up and returned to the old script."
- Right → "I gave it two weeks. It broke three times, so I went back to my old script."

[measured] [Li et al. ACL 2025](https://aclanthology.org/2025.acl-long.630/), [Bizzoni et al. 2020](https://aclanthology.org/2020.iwslt-1.34.pdf).

#### The comma flips sign between PT and EN

In PT, AI uses too few commas (d = -0.83). In EN it uses too many (d = +0.45, against 853 Dev.to articles from before ChatGPT). PT comma density cannot carry over mechanically into English. In EN, break with a period or "and". For ES there is no comma measurement, but GPT uses more periods than humans (human ES has 19.6 words per sentence and GPT 8.9).

- Wrong → "I had built a workflow with 20 commands, and today Claude Code does almost all of it, so I decided to write about what changed, and what I still use."
- Right → "I had a workflow with 20 commands. Claude Code now does most of it on its own, so here's what changed and the two things I still run outside it."

[measured] [Imoto 2026](https://doi.org/10.5281/zenodo.21424903), [Style of Machines](https://aclanthology.org/2026.stygenai-1.5.pdf).

#### Em dash injected by translation

Even with no em dash in the original, GPT-4o puts 27.3 em dashes per thousand tokens in PT and 25.3 in ES. Check every translated version.

- Wrong → "El harness cambió todo [em dash] y la mayoría de mis comandos [em dash] dejaron de tener sentido."
- Right → "El harness cambió bastante y la mayoría de mis comandos dejaron de tener sentido."

[measured] [Style of Machines](https://aclanthology.org/2026.stygenai-1.5.pdf).

#### Slang flattened into a neutral word

Machine translation loses lexical richness. In the comparison, the original had MTLD 10.05, the human translation 8.26 and Google MT 7.56. Translate each PT colloquial expression into a colloquial dev expression in the target language.

- Wrong → "I made an improvised solution and it went badly" and "hice una solución improvisada y salió mal"
- Right → "I hacked it together and it blew up" and "lo hice a lo bruto y se rompió todo"

[measured] [Vanmassenhove et al. 2021](https://aclanthology.org/2021.eacl-main.188.pdf), [Niu & Jiang 2024](https://www.nature.com/articles/s41599-024-02986-7).

#### Numbers, dates and currency without localization

Average localization accuracy was 50.3%, and chain-of-thought dropped it to 40.2%. In MT into PT, 66% of dates "in the right format" were hallucinated. EN uses 1,500.50, "Nov 26" and "2 pm". ES follows the reader's country (Spain writes 1.500,50 and Mexico 1,500.50). Convert the currency for the reader or keep it on purpose, with context.

- Wrong → "The bill went from R$ 1.200,00 to R$ 340,00 on 03/10."
- Right → "The bill dropped from about R$1,200 to R$340 (roughly $220 to $60) in early October."

[measured] [Kaye 2026](https://arxiv.org/html/2608.05232), [Sousa et al. SBES 2024](https://doi.org/10.5753/sbes.2024.3587).

#### Portunhol (PT and ES false friends)

Close languages come out worse, because the similarity hides the difference in meaning. About 20% of ES-PT cognates are false. The most dangerous ones in a dev post are apagar (PT delete, ES switch off, use borrar), esquisito (ES exquisito means delicious), contestar (ES answer), pegar (ES hit or glue), tirar (ES throw away) and largar (ES largo means long). These dev examples are illustrations, and the paper's example is salsa (parsley) translated as salsa (sauce).

- Wrong → "Apagué la tabla en producción y el comportamiento fue muy exquisito."
- Right → "Borré la tabla en producción y pasó algo rarísimo."

[measured] [Vázquez Abuín et al. ACL 2026](https://aclanthology.org/2026.acl-long.1818.pdf), [Sepúlveda Torres & Aluísio 2011](https://aclanthology.org/W11-4508).

#### ES with impersonal "se", "es fundamental" and enumeration

In 82% of ChatGPT texts in Spanish, the double structure of enumeration plus impersonal evaluation appeared, closed with "en la actualidad", "por lo tanto" and "en conclusión". The ES version needs "yo" and experience verbs (probé, me di cuenta, me pasó).

- Wrong → "En la actualidad, es fundamental automatizar el despliegue. Por lo tanto, se recomienda utilizar herramientas de CI."
- Right → "Yo automaticé el deploy después de romper producción un viernes, y desde entonces lo hace GitHub Actions."

[measured] [RIFOP/Murcia](https://revistas.um.es/rifop/article/download/738601/408771/3001081).

#### ES with too many adjectives and too few pronouns and adverbs

GPT uses more adjectives, and humans more adverbs and pronouns. Put back ya, todavía, casi, bastante, igual, lo, le and me.

- Wrong → "Implementé una solución robusta, escalable y eficiente para la gestión integral de colas."
- Right → "Lo armé con una cola en Redis, y todavía aguanta bastante bien."

[measured] [Alonso Simón et al. 2025](https://doi.org/10.58859/rael.v23i1.666).

## LinkedIn and social media

#### Stack of generic hashtags

86 of 100 AI posts had hashtags, averaging 4.5 per post for Claude and 6.5 for GPT-OSS. Use none, or one or two specific ones.

- Wrong → "#IA #ClaudeCode #Produtividade #Inovação #DesenvolvimentoDeSoftware #Tecnologia"
- Right → "#claudecode"

[measured, vendor with a small sample] [Desloppy](https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai).

#### Emoji as bullet (🚀 ✅ 💡 👉 👇)

In July 2025, 70% of ChatGPT messages had emoji, and ✅ appeared 11 times more than in human text. 🚀 appeared in 43 of 100 AI posts on LinkedIn. Emoji only counts as a reaction inside a sentence.

- Wrong → "🚀 Menos comandos", "✅ Mais autonomia", "💡 Mais foco no que importa"
- Right → "Hoje eu uso dois comandos meus, o resto é o que o Claude Code já traz."

[measured] [Washington Post via Boston Globe](https://www.bostonglobe.com/2025/11/13/business/chatgpt-writing-style-clues/), [Desloppy](https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai).

#### Announcement opening and career vocabulary (feliz em compartilhar, jornada, novo capítulo, grato a todos)

"Thrilled to share" appeared in 24 of 100 posts, "grateful" in 31 and "journey" in 22. Start with the news. If you thank someone, thank a named person for a specific thing.

- Wrong → "Muito feliz em compartilhar que publiquei um novo artigo no blog! Essa jornada foi incrível e sou muito grato a todos."
- Right → "Joguei fora 43 dos 45 agentes que eu tinha criado. Escrevi o porquê no blog. Valeu ao Pedro, que me mostrou os hooks numa call de 10 minutos."

[measured] [Desloppy](https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai), [Presend](https://getpresend.com/blog/linkedin-post-not-sound-like-chatgpt).

#### Broetry (one sentence per paragraph, "Hoje?", "Resultado?")

LinkedIn content creator courses taught this template, and the models learned from them. Use paragraphs of 2 to 4 sentences and at most one standalone line.

- Wrong → "Eu tinha 45 agentes." / "20 comandos." / "Hoje?" / "Uso 2."
- Right → "Eu tinha 45 agentes e 20 comandos, e hoje uso dois comandos e quase nenhum agente meu. O resto o Claude Code já faz."

[observed] [Underslop](https://underslop.com/why/linkedin-post-sounds-like-chatgpt), [WriteNexa](https://www.writenexa.com/blog/how-to-write-linkedin-posts-with-ai-without-sounding-like-linkedin/), [Sagnik Bhattacharya](https://sagnikbhattacharya.com/blog/linkedin-posts-with-ai-without-sounding-ai).

#### Empty hook before "see more"

LinkedIn cuts the post at about 140 characters on mobile and 210 on desktop. The AI hook is drama without information. Humans put a fact, a number and tension. A good trick is to start from the second sentence of the draft, which is usually the real one.

- Wrong → "Ninguém te conta isso sobre o Claude Code."
- Right → "Apaguei 43 dos 45 agentes que eu tinha escrito pro Claude Code, porque o harness novo já fazia o trabalho deles."

[observed] [Sagnik Bhattacharya](https://sagnikbhattacharya.com/blog/linkedin-posts-with-ai-without-sounding-ai), [WriteNexa](https://www.writenexa.com/blog/how-to-write-linkedin-posts-with-ai-without-sounding-like-linkedin/).

#### Label with a colon ("Opinião impopular:", "Verdade dura:", "Aqui está o que aconteceu:")

This already breaks João's rule 1, and on LinkedIn it is even more frequent.

- Wrong → "Opinião impopular: você não precisa de 45 agentes."
- Right → "Eu acho que quase ninguém precisa de 45 agentes, eu com certeza não precisava."

[observed] [WriteNexa](https://www.writenexa.com/blog/how-to-write-linkedin-posts-with-ai-without-sounding-like-linkedin/), [skillsdirectory](https://www.skillsdirectory.com/skills/thesmokedev-linkedin-post).

#### Bait closer ("E você, o que acha? 👇", "Concorda?")

End on your point, or ask a specific question whose answer you really want.

- Wrong → "E você, ainda usa workflows customizados? Comenta aqui 👇"
- Right → "Se alguém achou um jeito de fazer o Claude Code respeitar o meu fluxo de deploy, me fala, porque esse é o único comando que eu ainda mantenho."

[measured] [Desloppy](https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai).

## Deliberate Portuguese mistakes?

The question is whether it is worth making mistakes on purpose to look human. The evidence separates two very different things, colloquial register and spelling errors.

What is measured in favor of "imperfection".

- Russell et al. (ACL 2025) show that grammar and punctuation come up in 24.8% of the experts' explanations. They know humans make more mistakes, and lay readers think the opposite.
- Jakesch et al. (PNAS 2023) found that self-introductions with a grammar error were 15% less likely to be AI. But lay readers were 5% more likely to call a text with a grammar problem AI, so the effect depends on who reads.
- In a study with PISA essays, students wrote 4.36 spelling errors per 100 words and chatbots 0.72. Teachers say they go by the absence of errors.
- In Stumbling Blocks (ACL 2024), 2 to 6 typos in a text of about 110 tokens pushed most metric-based detectors below chance.

What is measured against invented typos.

- In RAID (ACL 2024), an attack with common spelling errors barely changed commercial detector accuracy (GPTZero -1.4 points, Originality -6.4, Winston -3.5).
- In the PISA study, inserting spelling errors changed macro-F1 by at most 0.03.
- A 2026 test (Brar) found detectors that raised the AI score when typos were added.
- Errors cost credibility. Two typos cut trust by 5.91 points out of 100 and five typos by 13.5 (Witchel et al. 2022). Four errors had no significant effect and many errors lowered the writing ability score (Kreiner et al. 2002). An email test found a 21.5% drop in perceived intelligence with 4 typos (AB-Lab, vendor source).
- Google's helpful content self-assessment asks whether the content "has any spelling or stylistic issues". Google does not say this is a ranking signal, but the question is there.
- Russell et al.'s experts kept getting it right after paraphrasing and after a humanizer built from their own clues.

What is practitioner opinion.

- Humanization guides (FEP, humanaizer, unslop) warn that too many errors and forced slang look "obviously deliberate". Teacher reports on r/Professors (via HumanPen, secondary source) say implausible errors increase suspicion.

The recommendation for the skill is to use the grammar of Brazilian speech, which João already uses, and never invented spelling errors. What goes in, at a natural dose, is this.

- Contractions and spoken forms, like pra, pro, tá, tô, tava, né, dá pra, a gente, vou instead of irei.
- "Ter" instead of "haver" ("tem dois jeitos").
- Proclisis, including at the start of a sentence ("Me deu trabalho", "Me peguei"), and subject pronoun as object ("atualizar ele", "abrir ela").
- Spoken verb government, like "assisti o vídeo", "aonde" instead of "onde" now and then, and "chegar em".
- Sentences joined by commas (comma splice) and a missing comma before "mas" now and then.
- Loose agreement in constructions Brazilians say that way ("tem muita coisa que eu não uso mais", "faz três meses").
- Self-correction mid-sentence ("quer dizer", "ou melhor").

What does not go in.

- Words that do not exist, swapped letters, accents removed on purpose ("interesante", "perfomance", "eramos").
- Errors in a technical term, tool name, command or code (it breaks dev credibility instantly).
- More than one "deviation" per sentence, or a deviation nobody actually says.

## Pre-publish check

The grep check that used to live here became a test. The lint (`../scripts/cli.ts`) covers the searches a regex can do, the judge (`../scripts/judge.ts`) covers what requires reading, and the rest are the rules with a `manual` test in `../RULES.md`. The final read still applies: every paragraph has to contain something only João knows (a date, a number of his, an error he saw, an opinion with "eu acho"). If it does not, no test saves the text.

## Voice capture and the drafting process (research of 2026-11-29)

Two research runs (one in English, one in Portuguese, six angles each, every proposal checked by a skeptic) found that the catalog already covers most AI tells, and that the biggest remaining gap is the drafting process. These findings shaped `voice-data.md`, the drafting steps of the two writing skills and the rules added that day (calibrated-context, number-provenance, keep-local-specifics, gerundism-and-calques, the hinge phrases, the English tails and copula avoidance, the template heading).

- **Samples of the author beat descriptions of the author.** Wang et al. (EMNLP Findings 2025, 400+ authors, 40k+ generations): five samples raised blog attribution from 16-20% to 38-44% (top-5). Picking samples by topic similarity cut it from 43.9 to 22.1. Going from 2 to 10 samples changed little. Blogs were the hardest genre to imitate. [measured] https://arxiv.org/html/2509.14543v1
- **Seeding with the author's own opening.** Same study: continuing from the author's first words raised the share a detector judged human from 9.0% to 21.7% on blogs, the largest gain of any setting. [measured, detector-judged]
- **Editing a human original leaves less AI footprint than generating.** Shan, Lee and Hao (2026), 8 LLMs and 5 domains: stylometry separates AI-edited text from human text much less well than AI-generated text. [measured] https://arxiv.org/abs/2608.27855
- **Few-shot over zero-shot.** Jemama and Kumar (IEEE UEMCON 2025): few-shot prompting reached up to 23.5x the style agreement of zero-shot, and prompting mattered more than model size. [measured] https://arxiv.org/abs/2509.24930
- **Style guides built from reactions and pairs.** Every.to's AI style guide: flattering descriptors did not change model behavior, the author reacts better than self-describes ("which of these two openings sounds like you?"), and the ban list grew item by item from real draft errors. Voice-guide practitioners: the most useful part is the before/after pairs. [expert]
- **Instructions pull toward a generic register, examples carry style.** Popp et al. (KIT 2026). [measured] https://arxiv.org/abs/2610.03163
- **LLM review passes polish the voice away.** A humanizer that rewrites swaps one tic for another, so it should flag and the writer fixes, one pass at a time, with a check that no fact changed (van Nuenen 2026, practitioner reports). [measured, anecdote]
- **What the skeptic dropped.** Linting "por fim", "por último", "costuma ser", "apresenta", "oferece" (normal Portuguese), a required objection section in every opinion post (a repeated skeleton), a fixed carousel shape (only a vendor blog as source), escalating co-occurring warnings into errors (warnings have false positives), and a blind test against João's own published post (he would recognize it).

## Deep research on AI tells not yet detected (2026-11-29)

Two runs, one in Portuguese and one in English, about 300 Sonnet agents in all. Each run had 12 search angles, a merge, two skeptics per candidate (one tried to refute the evidence, the other looked for false positives in João's published posts), a test design measured on those posts, a completeness critic and a second sweep on the gaps. Of 58 candidates that survived, 4 fiction-only ones (stock names, body reactions, eerie sensory words, hushed voice tags) were left out because a technical blog does not use them. None of the new lint rules matches the 18 published posts, but the corpus is about 12,000 words per language, so almost all of them are warnings. Only mechanical residue (dash stand-ins, chat citation tokens and tracking tags, interface symbols, stock LinkedIn frames) is an error.

- **Disguised contrast frames.** Mnemosyne (pre-registered, 600 human vs 4,199 model replies, 7 models): "rather than" 4.26x (CI 2.70 to 6.71), and the canonical "it's not X, it's Y" reversed to 0.63x. Graphite (10k human vs 90k AI articles): "rather than merely" 160x, "less like a _ and more like" 105x, "the _ is not simply" 576x. [measured] https://mnemosyneresearch.com/findings/what-gives-away-ai-writing, https://graphite.io/research/ai-tells
- **Importance verdicts and emphasis verbs.** "this matters", "that's the whole point", "this underscores", "isso ressalta a importância", "reflete uma mudança mais ampla". Graphite ratios and Wikipedia's "Signs of AI writing" (undue emphasis on significance). [measured, expert] https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing
- **Human punctuation.** EPIA 2026 (NILC/USP, 10,782 PT-BR documents): punctuation diversity was the top human-leaning feature (Cliff's delta +0.725). Technical prose: parentheses 6.19 vs 0.15 per 1,000 words. João's posts measure 0.7 to 6.5, so the floor in `measure_voice.py` is 0.5 and a parenthesis is the preferred swap for a dash. [measured] https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf
- **Flat rhythm by section.** Sentence-length band and equal-size sections, measured as model-level averages. Only a warning when two of three signs agree, since one matched study found no difference. [measured]
- **Vocabulary.** EN: intricate, meticulous, realm, interplay, garnered, showcasing, groundbreaking, fostering, "play a key role", and the 2026-era quietly, dependable, steady, deliberate (only flagged when two appear in one post). PT: especialmente, sobretudo, posteriormente, se tornou, em última análise (density in a 300-word window), the hype words (vibrante, disruptivo, imersivo, insights valiosos) and intensifiers (absolutamente essencial, de longe o melhor). Kobak-style excess-vocabulary studies, Graphite, Sounday and Hastewire PT samples. [measured]
- **Chat residue.** Assistant openers and offers, `utm_source=chatgpt.com`, `oaicite`, `[cite: N]`, status emoji and arrows as shorthand. Wikipedia's AI cleanup project lists them as near-certain signs. [expert, near zero false positives]
- **Staged reveals and stock social frames.** "O resultado? Metade do custo.", fragment runs, "Stop X. Start Y.", "Read that again", "Comenta GUIA". Community and practitioner reports (LinkedIn, MagicPost reach data). "Salva pra consultar depois" stays allowed because João chose it as his closer. [community]
- **Unnamed sources and decoration.** "especialistas apontam", "studies show", a polished quote from "a colleague", "como diria [filósofo]". Wikipedia (vague attribution) and ENEM essay research (decorative repertoire). [expert]
- **School-essay register in Portuguese.** "Diante desse cenário", outrossim, "no mundo atual", "construir um futuro mais justo", "é fundamental que" with nobody acting. UFU 2025 and UFCG 2025 essay studies: mostly human school training, so warnings that count toward the connective ceiling, not AI tells. [expert, small samples]
- **What needs the judge.** Generalizing one's own result into a category rule and causal certainty without a mechanism, rebutting objections nobody raised, praising every side, abstract triads, checklist intros and unargued value add-ons, reply shape (ELEPHANT, arXiv 2505.13995, for sycophantic validation), and voice lost in AI editing (first-person events turned passive or general).
- **What the skeptics dropped.** European Portuguese leakage (the main source, P3B3, found the opposite), English calques in PT (translation guides, not measurements), bold and heading density (measured only on short text), PT sentence-length thresholds (sources did not support the numbers), forced orality (already covered), the ", então isso" tail (contradicts João's own rule to join with "então"), positive closers and invented aphorisms (thin evidence), and density scoring of all tells (no evidence for a threshold).

## Second research round on AI tells (2026-11-29)

A second sweep took 32 more candidates through the same design (evidence, a test measured on the 18 published posts, a verifier for false positives). Every new lint rule has 0 hits on the published posts and on the two carousels of `ia-nao-transforma-ninguem-em-dev`, but the corpus is small, so all of them are warnings except the mechanical ones (mixed-script words, a thin space, Markdown in a plain-text field, a directive on the wrong platform, a placeholder identifier).

- **The close restates the thesis.** SlopShape v3 (2,250 human B2B posts vs 11,250 mirrors from five 2026 models): close restates the thesis in 77% of AI posts vs 12% human, a synthesis stage 88% vs 27%. Single-author vendor preprint, B2B genre. Judge `no-filler` reads the first and last paragraph in a row, lint `summary-closer-en` and the synthesis headings in `template-heading`. [measured] https://arxiv.org/abs/2609.15369
- **Old way against new way.** Same study: a legacy-versus-modern contrast in 76% of AI posts vs 26% human. Judge `transplant`. [measured]
- **The verdict handed to time and performed complexity.** 225 argumentative texts: 24.0% of LLM texts end on an aporetic endpoint vs 2.7% of experts, and performed epistemic density is about 2x (0.114 vs 0.057). English corpus, so the PT phrase lists (`essay-cliche`, `complexity-tokens`) are translations. [measured] https://arxiv.org/html/2604.19768
- **Golden-mean verdicts.** "Argument Collapse": five vanilla LLMs converged on the same "basic hygiene yes, neurotic sterility no" argument, strong stance 76.1% human vs 63.4% LLM (`golden-mean-verdict`). [measured] https://arxiv.org/html/2606.01736
- **Fixed evaluation slots in Portuguese.** Appraisal analysis of 10 ChatGPT texts in PT: 10 of 10 tied "desafios" to the negative and "oportunidades" to the positive, several with "Por um lado" (`opportunities-challenges-pair`, `on-one-hand-slots`). Small n. [measured] https://ojs.uel.br/revistas/uel/index.php/entretextos/article/download/50215/50739/277238
- **Indirect advice and softened verdicts.** ELEPHANT (ICLR 2026): on open-ended advice, LLMs used indirect language 66% of the time vs 21% for humans, on chat replies (`indirect-advice-en`). Cheng et al. (Science 2026) and MARG 2024: "while unconventional, seems to stem from a genuine desire", "could benefit from" (`softened-verdict-en`). [measured] https://proceedings.iclr.cc/paper_files/paper/2026/file/d3362f84979d16cee000f09eef61244c-Paper-Conference.pdf, https://arxiv.org/html/2401.04259v1
- **Summative bundlers and performed reflection.** Graphite 2026 (10k human vs 90k AI articles): "together these" 95x the human rate. deslop.ink (5,078 Claude Opus 5 vs 5,078 human pieces): "what I keep coming back to" 66x, "That's it. That's the whole thing." 74x, precision hedges 2.28x with "roughly" 12x, real/actual 2-4x (`summative-bundler`, `importance-verdict`, `precision-hedge-en`, `authenticity-stamp-en`). [measured] https://graphite.io/research/ai-tells, https://deslop.ink/api/rules
- **Stock analogies, stand-ins and allusions.** Urbonaite and Shcherbino 2026: LLMs take metaphors from abstract systems and spell the mapping out (`stock-analogy-en`, judge `technical-precision`). Brzozowski 2026 and Hamilton and Mimno (EMNLP 2026): "Elena Vasquez", "Marcus Chen", "Aris Thorne", "Elara" fill the expert slot across vendors (`stand-in-example`, now also in PT). StoryScope: vague allusions 72% AI vs 50% human (`vague-allusion`). [measured] https://kalbos.ktu.lt/index.php/KStud/article/view/43076, https://arxiv.org/abs/2606.02184, https://arxiv.org/abs/2604.03136
- **Stock scenes and redemptive arcs.** A disclosed Claude Opus 4.5 PT essay opens and closes on "três da manhã, café esfriou, cursor pisca" (`stock-scene-pt`, anecdotal). Mansfield et al. 2026 (Nature HSSC): AI memories end on unprompted positive resolutions; Tian et al. (EMNLP 2024): GPT-4 places the setback early and resolves it (`redemptive-arc-hinges`, judge `no-filler`). [measured, anecdote] https://rafaelreinehr.substack.com/p/o-quintessencial-032-a-solidao-interrompida, https://www.nature.com/articles/s41599-025-06426-y
- **Titles.** Comas Forgas et al. 2024: "Revolutionizing" in Scopus titles 80 to 616 in a year, "Unveiling" 1,060 to 2,650 (`title-formula`). SlopShape: payoff promised in the title in 89% of AI posts vs 26% human; Pangram PT: "Eis o que precisa de saber" 11x (`payoff-promise-title`). [measured] https://doi.org/10.1002/leap.1647, https://www.pangram.com/pt/signs-of-ai-writing
- **2026 vocabulary.** OpenAI: "goblin" +175% and "gremlin" +52% after GPT-5.1; anthropics/claude-code #53454: "load-bearing" 0.5 per 10k words in Opus 4.6 vs 12.0 in Opus 4.7 (`tic-model-lexicon`). [measured, community] https://openai.com/pt-BR/index/where-the-goblins-came-from/, https://github.com/anthropics/claude-code/issues/53454
- **A present older than the pubDate.** van Adrichem et al. (COLM 2026): a date in the prompt moved the stated year in 94.6% of cases but the tense-implied year in 1.7%. 404 Media and El-Latef: "As of my last knowledge update" in published papers (`stale-present`, `date-placeholder`, cutoff stubs in `chat-residue`). [measured] https://arxiv.org/abs/2608.15507, https://www.404media.co/scientific-journals-are-publishing-papers-with-ai-generated-text/
- **Humanizer residue.** Stumbling Blocks (ACL 2024): homoglyph edits push detectors below chance and are caught by flagging multi-script words. Pangram 2025-2026: humanizers turn hyphens into commas ("multi, ethnic"), delete sentence spaces and use U+2009 as a space (`unicode-residue`, `cleanup-residue`). [measured] https://arxiv.org/abs/2402.11638, https://www.pangram.com/blog/ai-humanizers-the-slop-2-problem
- **Platform fit.** Pangram: Markdown in plain-text contexts 12x, `**bold**` 43x (`unrendered-markdown`). Aldous et al. 2026 (Strathclyde, 892 participants): 5 of 30 GPT-4 Instagram captions had "Swipe" or "[link to the video]" (`format-mismatched-directive`). [measured] https://www.pangram.com/signs-of-ai-writing, https://strathprints.strath.ac.uk/96084/7/Aldous-etal-2026-Understanding-user-engagement-with-cross-platform-social-media-content-created-by-humans-versus-AI.pdf
- **Alt text.** Two IHC 2025 papers print PT model alt texts that close on a mood verdict ("A imagem transmite uma atmosfera vibrante"), rated 2/5 by blind readers (`alt-text-no-mood`). [measured, small] https://sol.sbc.org.br/index.php/ihc/article/download/37698/37480
- **Editing and replies.** Röttger et al. 2026: AI-assisted writers read +9.6 more optimistic even when the model only polished; Abdulhai et al. 2026: minimal edits raised adjectives 40-87% and cut pronouns 31-56% (judge `voice-survival`). Tobias and Couto da Silva (WebMedia 2025): human replies take a stance, model replies validate (judge `reply-shape`). [measured] https://arxiv.org/html/2604.22503v3, https://sol.sbc.org.br/index.php/webmedia/article/view/38001
- **Portuguese rhythm.** kenimo49 2026 (7 models vs 403 pre-ChatGPT TabNews posts): 1.14 commas per sentence in human PT vs 0.6 to 0.7 in models. João's posts measure 1.24 to 2.0 with sentences of 43 words or more, so `measure_voice.py` warns only under 0.9 with no sentence over 35 words. [measured] https://www.tabnews.com.br/kenimo49/ia-escreve-monotono-em-70-de-70-celulas-em-3-linguas-e-o-corpus-humano-em-portugues-veio-do-tabnews
- **Sources that do not resolve.** arXiv 2604.03173: 3-13% of LLM and deep-research citation URLs are hallucinated (no response, never archived). Spracklen et al. (USENIX Security 2025): 19.7% of suggested packages do not exist; CloudAPIBench: 53-59% of invalid cloud API calls name an API that does not exist. Only resolution tells a fake from a real one, so `scripts/check-sources.ts` fetches each link and npm package, and its first run found a dead repository link in `migrei-cursor-para-claude-code` (rule `sources-resolve`). [measured] https://arxiv.org/html/2604.03173v1, https://arxiv.org/abs/2406.10279, https://arxiv.org/html/2407.09726v1
- **What stayed out.** "Thesis before the first section" (51% of humans do it too), escalating stakes alone (52% human), "mid-sized", "famously", the contemplative word palette (João never writes in that register), single-word brand pools (Aurora, Vertex, Nexus collide with real products), PT body idioms ("respirei fundo") without PT frequency data, and a before/after diff of adjectives and pronouns (no part-of-speech tagger, and it does not cross languages).

## Sources

A note on reading. Abstract only, or only the main excerpt: Imoto (Zenodo), Thorold, Petrenko, Pérez-Montero, Godar, Lira & Barbosa. Read through long excerpts returned by search, without a full fetch: Reinhart (PNAS), Kobak, Style of Machines, Freeburg, TextPulse burstiness, Pangram, Desaire, EDM 2024, WROITER, AEO Content and most of the practitioner guides. Not opened at the primary source: Liang et al. 2024 (the "commendable" and "meticulous" numbers came from secondary pages and were left out), Singhal et al. 2023, the Arena data cited by paddo.dev, and Reinhart's second-person table (52% and 63%). Juzek & Ward was discarded for lack of verification.

Studies and preprints

- https://www.pnas.org/doi/10.1073/pnas.2422455122
- https://arxiv.org/abs/2410.16107
- https://www.pnas.org/doi/10.1073/pnas.2208839120
- https://arxiv.org/abs/2501.15654
- https://arxiv.org/html/2501.15654v2
- https://aclanthology.org/2025.acl-long.267/
- https://arxiv.org/pdf/2510.05136v1.pdf
- https://epia2026.web.uma.pt/PAPERS_EPIA26/paper_59.pdf
- https://aclanthology.org/2026.propor-2.22.pdf
- https://aclanthology.org/2026.stygenai-1.5.pdf
- https://doi.org/10.5753/webmedia.2025.15908
- https://doi.org/10.5281/zenodo.21424903
- https://doi.org/10.5281/zenodo.21413035
- https://www.scielo.br/j/tl/a/PhbtJMN7DygfqTfnDnS8zZv/?format=pdf&lang=pt
- https://periodicos.uem.br/ojs/index.php/ActaSciLangCult/article/view/72030
- https://pmc.ncbi.nlm.nih.gov/articles/PMC12969083/
- https://www.cell.com/iscience/fulltext/S2589-0042(26)00351-2
- https://link.springer.com/article/10.1007/s10462-024-10903-2
- https://pmc.ncbi.nlm.nih.gov/articles/PMC12219543/
- https://www.science.org/doi/10.1126/sciadv.adt3813
- http://arxiv.org/abs/2603.27006
- https://arxiv.org/html/2608.12630v1
- https://arxiv.org/abs/2604.22142
- https://www.nature.com/articles/s41599-025-06341-2
- https://caes.hku.hk/ajal/index.php/ajal/article/download/1554/780
- https://da.lib.kobe-u.ac.jp/da/kernel/0100487714/0100487714.pdf
- https://doi.org/10.22158/eltls.v7n6p103
- https://www.degruyterbrill.com/de/document/doi/10.1515/applirev-2025-0188/html
- https://hdl.handle.net/2077/90156
- https://doi.org/10.1109/gaiss66401.2026.11779697
- https://arxiv.org/pdf/2301.07597
- https://arxiv.org/html/2611.12487
- https://aclanthology.org/2024.acl-long.160.pdf
- https://aclanthology.org/2024.acl-long.674.pdf
- https://doi.org/10.5281/zenodo.22651813
- https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2022.873844/full
- https://pubmed.ncbi.nlm.nih.gov/12038495/
- https://aclanthology.org/2024.clicit-1.121.pdf
- https://pmc.ncbi.nlm.nih.gov/articles/PMC13367301/
- https://kasba.or.kr/uploads/papers/NODE12408905.pdf
- https://doi.org/10.1002/leap.1647
- https://dl.acm.org/doi/full/10.1145/3839336
- https://www.mdpi.com/2673-5172/5/4/110
- https://arxiv.org/html/2609.15369
- https://www.cell.com/cell-reports-physical-science/fulltext/S2666-3864(23)00200-X
- https://educationaldatamining.org/edm2024/proceedings/2024.EDM-long-papers.9/2024.EDM-long-papers.9.pdf
- https://www.degruyterbrill.com/document/doi/10.1515/psicl-2025-0063/html
- https://aclanthology.org/2025.acl-long.630/
- https://arxiv.org/abs/2503.04369
- https://aclanthology.org/2020.iwslt-1.34.pdf
- http://hdl.handle.net/10045/104728
- https://aclanthology.org/2021.eacl-main.188.pdf
- https://www.nature.com/articles/s41599-024-02986-7
- https://arxiv.org/html/2608.05232
- https://doi.org/10.5753/sbes.2024.3587
- https://aclanthology.org/2026.acl-long.1818.pdf
- https://aclanthology.org/W11-4508
- https://revistas.um.es/rifop/article/download/738601/408771/3001081
- https://hdl.handle.net/10045/171166
- https://doi.org/10.58859/rael.v23i1.666
- https://pmc.ncbi.nlm.nih.gov/articles/PMC12808644/
- https://periodicos.ufam.edu.br/index.php/amazonica/article/view/21436
- https://aclanthology.org/2026.findings-emnlp.1539.pdf
- https://www.pewresearch.org/data-labs/2026/08/20/how-much-of-the-internet-is-written-with-ai/
- https://site.ufvjm.edu.br/revistamultidisciplinar/files/2015/05/Fl%C3%A1vio-Valadares.pdf
- https://periodicos.ufjf.br/index.php/veredas/article/download/43701/28277/205892
- https://revistas.gel.org.br/estudos-linguisticos/article/download/1359/901/3619
- https://www.scielo.br/j/delta/a/KQmrjr5yGgL49JPWMSGGhSj/?lang=pt

Vendor data and press analysis

- https://graphite.io/research/ai-tells
- https://graphite.io/research/ai-tells-opus-5-5-update
- https://textpulse.ai/research/ai-style-fingerprints
- https://textpulse.ai/research/ai-burstiness-sentence-length
- https://textpulse.ai/research/textpulse-burstiness-sentence-length-2026.pdf
- https://www.pangram.com/signs-of-ai-writing
- https://www.pangram.com/blog/comprehensive-guide-to-spotting-ai-writing-patterns
- https://www.pangram.com/pt/blog/how-to-detect-ai-writing
- https://www.pangram.com/pt/blog/comprehensive-guide-to-spotting-ai-writing-patterns
- https://hastewire.com/research/words-that-give-ai-away
- https://aeocontent.com/research/which-parts-of-an-ai-written-article-give-it-away/
- https://intactvoice.com/guides/how-readers-spot-ai-writing
- https://desloppy.com/blog/why-your-linkedin-post-sounds-like-ai
- https://wroiter.com/research/quantitative-signals/
- https://www.bostonglobe.com/2025/11/13/business/chatgpt-writing-style-clues/
- https://venturebeat.com/data/claude-opus-5-5-uses-em-dashes-99-less-often-and-sounds-more-human-but-still-exhibits-2-548-ai-writing-tells
- https://genpolish.app/blog/ai-tells-study
- https://research.signalbox.studio/research/opus-5-5-articles-vs-novels/
- https://www.ab-lab.org/email-typos.html
- https://semlerolero.com.br/blog/palavras-que-entregam-texto-de-ia
- https://humanizartexto.app/expressoes-de-ia
- https://wiki.bitsy.services/wiki/ai/verbal-tics/anthropic-claude/
- https://github.com/larashero3-dotcom/lieflat-less-ai-tone/blob/main/RESEARCH.en.md
- https://github.com/shandley/prose-check/blob/main/.claude/skills/human-writing/statistics.md

Anthropic, style guides and Wikipedia

- https://platform.claude.com/docs/en/release-notes/system-prompts/claude-opus-4-8
- https://platform.claude.com/docs/en/release-notes/system-prompts/claude-fable-5-1
- https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-1
- https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing
- https://pt.wikipedia.org/wiki/Wikip%C3%A9dia:Sinais_de_texto_gerado_por_intelig%C3%AAncia_artificial
- https://www.estadao.com.br/manualredacao/esclareca/t.php
- https://www1.folha.uol.com.br/folha/circulo/manual_texto_m.htm
- https://developers.google.com/search/docs/fundamentals/creating-helpful-content
- https://developers.google.com/style/tone
- https://cdn2.hubspot.net/hub/53/file-2505556912-pdf/Data%5FDriven%5FStrategies%5FFor%5FWriting%5FEffective%5FTitles%5Fand%5FHeadlines.pdf

Press and practitioners in PT and ES

- https://www.bbc.com/portuguese/articles/c4gkwxq8we3o
- https://exame.com/tecnologia/examelab/como-saber-se-um-texto-foi-feito-por-inteligencia-artificial/
- https://exame.com/inteligencia-artificial/estas-x-frases-entregam-que-seu-texto-foi-escrito-por-inteligencia-artificial-como-evitar/
- https://fastcompanybrasil.com/ia/5-formas-identificar-texto-criado-inteligencia-artificial/
- https://www.targethd.net/as-palavras-que-denunciam-um-texto-escrito-pelo-chatgpt/
- https://otecido.com.br/article/o-escritorio-comecou-a-falar-como-o-chatbot
- https://dorly.com.br/artigos/sinais-texto-escrito-por-ia/
- https://jeffersonfbarbosa.substack.com/p/voce-esta-falando-como-o-chatgpt
- https://iaenews.substack.com/p/as-100-palavras-que-fazem-seu-texto
- https://blog.marfin.co/escrever-com-ia-sem-parecer-ia
- https://correria.digital/sotaque-de-ia/
- https://labiialab.com.br/publicacoes/marcas-linguisticas-e-estruturais-no-chatgpt-implicacoes-da-ia-generativa-para-o-ensino-aprendizagem-da-escrita/
- https://www.lucassilva.io/skills/escrita-humanizada
- https://lp.boldschool.com.br/viral/skills-anti-slop
- https://iahumaniza.com/blog/palavras-que-denunciam-texto-de-ia/
- https://textumi.com/pt/ai-text-signs
- https://iaemfoco.com.br/humanizar-texto-ia/
- https://textadviser.com/pt/ai-guides/como-saber-se-um-texto-foi-feito-por-ia
- https://iahumanizador.org/como-saber-se-um-texto-foi-feito-por-ia
- https://www.mikefluff.com/pt/ai-text-checker
- https://www.educacaotecnologica.com.br/index.php/ojs/article/download/467/690/1671
- https://horadecodar.com.br/humanizar-textos-chatgpt/
- https://humanaizer.io/pt/blog/como-deixar-o-texto-do-chatgpt-mais-natural-em-portugus-guia-prtico
- https://inematds.github.io/FEP/conteudo/modulo2-humanizacao.md
- https://blog.openl.io/pt/brazilian-vs-european-portuguese/
- https://github.com/badmuriss/unslop/blob/a952141f/references/ptbr.md
- https://diariovida.com/tics-texto-escrito-con-ia-espanol/
- https://www.eldebate.com/tecnologia/20261013/posible-saber-texto-esta-escrito-inteligencia-artificial-cns_469014.html
- https://walterwrites.ai/es/como-saber-si-un-texto-es-de-ia/
- https://dialnet.unirioja.es/servlet/articulo?codigo=10651021
- https://pt.linkedin.com/posts/rafamiqueleto_nao-sei-voc%C3%AAs-mas-d%C3%A1-pra-notar-muito-f%C3%A1cil-activity-7350896618423889920-QCxT
- https://pt.linkedin.com/posts/arthurandraderj_eu-n%C3%A3o-aguento-mais-posts-de-ia-que-s%C3%A3o-activity-7465359922877247488-D5QK
- https://pt.linkedin.com/posts/wellingtoncruz_o-linkedin-est%C3%A1-cheio-de-textos-assim-escrito-activity-7382148149491941376-wFJL
- https://pt.linkedin.com/posts/thaispaneto_escritacomia-produ%C3%A7%C3%A3odeconteudo-inteligenciaartificial-activity-7526739361875357697-N3O1
- https://www.tabnews.com.br/
- https://www.tabnews.com.br/thi/meu-primeiro-projeto-open-source
- https://www.tabnews.com.br/iagofgermano/subi-meu-primeiro-site-no-ar-e-vou-detalhar-minha-experiencia
- https://www.tabnews.com.br/deividsousan/sobre-minha-experiencia-criando-algo-100-por-cento-com-ia
- https://www.tabnews.com.br/raulpy271/como-o-chatgpt-esta-me-desmotivando-a-usar-o-tabnews
- https://www.tabnews.com.br/lucasdiasnoronha/quando-tabnews-se-tornou-umlinkedin-nunca-vi-tanto-texto-fake-criado-por-ia-como-aqui
- https://news.ycombinator.com/best

Practitioners in EN (skills, guides, detectors)

- https://tropes.fyi
- https://github.com/understudylabs/understudy-agent-tools/blob/main/skills/deslop/references/tropes.md
- https://stevebremner.com/2026/08/metaphors-ai-overuses
- https://paddo.dev/blog/a-dial-worth-turning/
- https://posthero.ai/blog/ai-words-to-avoid
- https://claudisms.ai/
- https://davidkemp.ai/blog/the-ai-tells-reference-sheet/
- https://github.com/marcoramilli/SynthScan/blob/main/patterns/synthetic_patterns.md
- https://deepwiki.com/scanaislop/aislop/3.1-ai-slop-engine
- https://github.com/zuancrisp/anti-ai-slop/blob/main/skills/antislop-code/SKILL.md
- https://github.com/jeremylongshore/claude-code-plugins-plus-skills/blob/main/plugins/testing/code-cleanup/agents/slop-remover.md
- https://datafield.dev/vibe-coding/part-i-foundations/ch07-understanding-ai-generated-code/
- https://github.com/mr-k-man/llm-tips/blob/main/style_guide.md
- https://github.com/Quegenx/agent-skills/blob/main/skills/anti-ai-slop/anti-slop-writing/TELLS.md
- https://github.com/dhaher-labs/Mnemosyne-AI/blob/main/skills/seo-content-writer/references/title-formulas.md
- https://github.com/cdeistopened/skill-stack-skills/blob/main/writing-voice/seo-content-writer/SKILL.md
- https://github.com/stephenoffer/human-voice/blob/main/skills/human-voice/SKILL.md
- https://earnquill.com/blogging/how-to-write-blog-headlines
- https://thebreakoutinsights.substack.com/p/5-7-headline-formulas-that-will-get
- https://benchwrite.com/blog/how-to-spot-ai-written-text-using-structural-review
- https://unscarcity.ai/static/docs/ai-slop-cleanup-guide.md
- https://buildtolaunch.ai/p/make-ai-writing-sound-human
- https://agent-kb-autopublish.vercel.app/text-uniform-structure/
- https://www.stealthgpt.ai/blog/how-to-detect-ai-slop
- https://sagnikbhattacharya.com/blog/linkedin-posts-with-ai-without-sounding-ai
- https://www.freehumanizerai.com/blog/humanize-ai-linkedin-posts
- https://www.writenexa.com/blog/how-to-write-linkedin-posts-with-ai-without-sounding-like-linkedin/
- https://underslop.com/why/linkedin-post-sounds-like-chatgpt
- https://www.geostar.ai/resources/ai-writing-patterns-research-data/linkedin
- https://getpresend.com/blog/linkedin-post-not-sound-like-chatgpt
- https://www.skillsdirectory.com/skills/thesmokedev-linkedin-post
- https://humanpen.net/blog/do-typos-lower-ai-detection-score
- https://gptzero.me/news/perplexity-and-burstiness-what-is-it
