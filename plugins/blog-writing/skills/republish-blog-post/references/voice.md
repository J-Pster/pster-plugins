# Voice: how to write short text the way João's blog does

Applies to every text in this skill: slides, LinkedIn post, Instagram caption, TabNews and short posts.

What good and bad text is lives in `../../writing-rules/RULES.md`, the same table the `write-blog-post` skill uses, with a bad example, a good example and how each rule is tested. Follow the rules for the language of the text you are writing. Read it in full before writing. This file is only the method for getting there in a short text that summarizes a post. João's habits and the pairs of sentences he corrected are in the project's `.claude/voice/` (see `../../writing-rules/references/voice-data.md`): read `profile.md` and the last rows of `corrections.md` before writing, when they exist.

## The method

1. **Start with the conclusion.** For each slide, first write the sentence the reader has to take away if they read only the title. That sentence is the title. The post usually hides this conclusion at the end of a paragraph ("era só ter aprendido primeiro e pedido depois" (I should have just learned first and asked later)): pull it up. The body holds only the proof (the number, the name, what broke), never the chronology ("no começo", "aí", "depois", "quando caiu a ficha" (at first, then, after, when it clicked)).
2. **Mine the fact from the post, not the figure of speech.** Find the passage in the post that says it. If the post's sentence is technical and concrete ("o banco não é relacional", "170 apps expondo dados por RLS mal configurada" (the database is not relational, 170 apps exposing data through misconfigured RLS)), use it almost as is. If it is an oral image ("uma infra que não cai e não te arruína no fim do mês" (an infra that does not fall over and does not ruin you at the end of the month)), keep what it means and write the technical term ("infraestrutura escalável, com custo previsível" (scalable infrastructure with predictable cost)).
3. **Name the thing.** Technology, concept and number instead of description: Firestore, Cloud Functions, anon key, RLS policy, join, transaction, monolith, microservices, integration test, debugging, CVE-2025-48757. If the post has the name, the slide uses the name.
4. **First person with technical content.** "Eu já mantive um sistema com dado relacional no Firestore" (I have maintained a system with relational data in Firestore) is João and is technical. "Eu já passei por isso e foi sofrimento" (I have been through this and it was painful) is João and is empty.
5. **Run the transplant test on each sentence.** If it fits in any carousel by anyone about AI, rewrite it with the detail only this post has.
6. **Cut what does not change the meaning.** Remove one sentence or phrase at a time ("eu mesmo", "a partir de", "uns", "e aí", the sentence that repeats the title). If the slide still says the same thing, it does not come back.
7. **The PT version comes from the PT post and the EN one from the EN post.** Never translate a slide from one language to the other.

Research from 2026-11-29 behind the method:

- a16z (2026-08-24) lists as AI tells abstract nouns, words that "point to the neighborhood of things instead of naming them", and overly tidy parallelism, and proposes the **transplant test**: if the sentence could go into someone else's text, on another subject, without anyone noticing, it is generic.
- The Westcliff Writing Center gives the exact example: swap the broad adjective for the field's precise term ("effective tools" becomes "scalable database performance analysis tools").
- The Pulumi and PostHog voice guides for writing for developers ask for the same thing: concrete instead of abstract, name the database, give the number ("P99 93% better" instead of "much faster"), no high-level language.
- BLUF and assertion-evidence (Alley and Neeley, Penn State; Ahrefs, 2026-10-30; CMU): technical text is deductive, the conclusion comes first and the rest proves it. The beginner writes "logical, sequential and narrative", in the order they thought it, and the reader has to wait for the end. A slide title is an assertion sentence of at most two lines, and in a test with 111 students the slide with an assertion title produced more comprehension than the one with a topic title. From Ahrefs: "the history of how you got there usually does not belong".
- Strokes and Writey (2026): cut the warm-up sentence and the closing summary, and test each sentence by removing it. If the slide loses nothing the reader uses, it goes.
- The humanize AI guide (Signal E) flags as AI any claim without a number, name, date or example, and a generic verb where the field's verb fits.


## Check (required, it is a test, not a read-through)

The text only moves on when both tests of the `writing-rules` skill pass. The full commands, with the script path, are in step 8 of this skill's `SKILL.md`. Do not trust your own reading in their place.

1. **Lint** (regex, free). Runs on its own through the hook whenever a carousel or `.md` in `republish/` is saved. Exits with code 1 and lists each error with rule, location, excerpt and how to fix it. Fix and run again until `0 error(s)`. Never rewrite the rule or the baseline to pass: if the rule is wrong (false positive), show the case to João.
2. **AI judge** (what regex cannot see). One binary check per group of rules in `RULES.md` marked `judge`, each failure with a critique and the exact excerpt. Run it with `--source` pointing to the post in the same language, for the fidelity check. The judge's suggested fix is not fact: check it against the post.
3. Do the same for EN and for `linkedin.md`, `instagram.md`, `tabnews-devto.md`, `x.md` and `short-posts.md`, and go through the `manual` rules in `RULES.md` that apply to short text (real paragraphs, highlight, lists).
4. Last, if the `humanizer` plugin is installed, run `humanizer:humanizer` on the texts as a flagger, fix each point yourself, and run both tests again. If a fix created a new error, changed a fact, or the judge started failing it, it is reverted.
