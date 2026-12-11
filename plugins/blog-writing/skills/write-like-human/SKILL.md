---
name: write-like-human
description: Writes, rewrites or reviews any kind of text (email, message, LinkedIn or forum post, README section, cover letter, bio, product page copy, proposal, essay, announcement) so it reads as written by a person and not by AI, using every good-writing rule of the blog-writing plugin (the same catalog, lint and AI judge the blog uses) plus the process that makes text human (gather facts, interview for concrete detail, outline, write in the author's voice, test in a loop). Use when João asks to "escreve um texto", "escreve como humano", "escreve sem cara de IA", "deixa esse texto humano", "reescreve isso pra não parecer IA", "revisa esse texto", "melhora esse texto", "write this like a human", "make this not sound like AI", "humanize this text", or asks for any written piece that is not a blog post. For a post on joaopster.com use write-blog-post; to republish a post use republish-blog-post.
---

# Write like a human

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

This skill writes any text with the rules of `write-blog-post`, without the blog parts (frontmatter, SEO, translations, publishing). The rules are not copied here: they live in one catalog that the lint and the judge test, so this skill, the blog and the republishing always follow the same version.

Text reads as AI for two reasons, and fixing only one does not work:

1. **Missing content.** No concrete detail only the author has (a date, a number, what went wrong, the real order of events). No style rule makes up for it.
2. **Style tics.** Dashes, "não é X, é Y" (it is not X, it is Y), inflated words, staged reveals, triads, one-line closers, an impersonal register. The lint and the judge catch these.

## Read before the first draft

- `../writing-rules/RULES.md`: every rule, with a bad example, a good example and how it is tested. Follow the rules whose Languages column includes the language of the text. "Which rules apply" below says which ones are for blogs or a specific platform only.
- `../write-blog-post/references/structure.md`: opening, sections, rhythm, closing and the diagnostic checklist. It was written for posts, but its principles (pace of revelation, the reader as protagonist, specific beats generic, explain without padding) hold for any text longer than a few lines.
- The author's voice data, when the project has it (`.claude/voice/`: `profile.md`, `samples/`, `feedback/`). What each file is: `../writing-rules/references/voice-data.md`.
- During review: `../writing-rules/references/research.md` (the evidence behind each rule) and `../writing-rules/scripts/measure_voice.py`.

## Process

### 1. Gather and check the material

- **Fix the transcript** when the input was dictated. Product and command names are the usual victims ("Cloud" for Claude, "/ptw" for `/btw`). If you are not sure about a name, check the source or ask.
- **Read the sources.** If the text mentions a repository, tool, doc, email thread or earlier text, open it and take numbers, dates, names and links from there.
- **Never invent.** A number, date, quote, name or feature you have not confirmed does not go into the text. If the text needs it, ask or write without the detail. The opinions are the author's: organize theirs, do not create new ones.

### 2. Define point, reader and format

Answer before writing a sentence:

- **The point in one sentence.** What the reader must know, decide or do after reading. Every paragraph serves it.
- **The reader.** Who they are, what they already know, why they will read it. A recruiter, a client, a colleague and a stranger on a forum need different context.
- **The format.** Email, chat message, social post, README, letter, page copy, document. It sets length, register and shape (a chat message has no headings, an email has a subject that states the point, a social post follows its platform's rules).
- **Whose voice.** Writing as the author (in first person, signed by them) or as a neutral piece (docs, product copy). Voice data applies only to the first.

### 3. Interview the author (when writing on their behalf)

If the text speaks for a person and their material lacks the concrete detail, ask before drafting. Ask as many questions, in as many rounds, as it takes. Each round can dig into a vague answer from the previous one. Stop when every part of the outline has something only the author knows, and say the interview is over. Cover what is missing:

- **The moment.** When it happened, what they were doing, the first time it worked or failed.
- **Their numbers.** How long, how much, how many, and if there is no number, why.
- **Decisions.** What they chose, what they rejected, what made them decide.
- **What went wrong or what bothers them.**
- **Opinion and doubt.** What they think and what they cannot explain.
- **Proof for general claims.** Where "most", "everyone" or "always" comes from, and a concrete case.
- **Dead ends.** What they tried first and dropped, and the real order of discovery. The real order reads human, a clean straight line reads generated.

Use the answers in their own words whenever you can. What they do not know goes into the text as doubt. Skip the interview for a short message or when the author asks to, and then say which details were missing. For neutral text (docs, product copy) the interview becomes reading the sources.

### 4. Outline first (texts longer than a few paragraphs)

List the parts and the point of each one. An idea that does not serve the point goes to an "ideas left out" list. For a short message, the outline is the point plus the one or two facts that back it.

### 5. Write

- **Open with the point.** The first sentence or two say what this is about and why the reader should care. No warm-up, no "Espero que esteja bem" (I hope you are well) as filler, no question you answer yourself.
- **Context, calibrated.** A term central to the point gets a short explanation in parentheses the first time, for the reader defined in step 2. What the reader already knows gets none.
- **Concrete detail in every paragraph.** A date, a version, a number, a name, what went wrong.
- **Varied rhythm.** Short sentence after a long one, paragraphs of 1 to 4 sentences, never three long ones in a row.
- **Lists only for data** that is truly parallel. Explanation flows in prose.
- **Limits.** When it fits, say what still does not work or what is still unknown. Honesty builds credibility.
- **Take a side.** State the verdict; do not hide behind "depende" (it depends) or "é uma questão complexa" (it is a complex question) without saying on what.
- **Close with something new** or stop. Never restate the opening.

**Voice, when writing as the author.** Follow `RULES.md` from the first draft. The rules that weigh most: first person, conversational grammar, fewer periods and more commas (in Portuguese no period in the middle of a paragraph: each paragraph is one long sentence chained with commas, a little loose on grammar, never a string of one-sentence paragraphs, and the lint rule `mid-paragraph-period` blocks the period), and the concrete detail only they have. The voice comes, in this order, from:

1. **Their own words** from the material and the interview, as they said them (fix only transcription errors). Build around them, so the model joins and orders more than it writes.
2. **`.claude/voice/profile.md`**, the habits they confirmed.
3. **`.claude/voice/samples/`**, 3 to 5 samples in the language of the text, picked for range of kind. Match them more closely than any description. Never copy a phrase.
4. **`.claude/voice/feedback/`**: for a text outside the blog, read the whole file of the closest surface (`linkedin.md`, `instagram.md`, `x.md`, `short-posts.md`, `tabnews.md`; if none fits, read only the entries tagged `geral` in every file), plus the conflicts table of `feedback/README.md`. The author's request wins over a rule in conflict.

Describe the voice to yourself in positive terms with those examples before drafting, and leave the bans to the lint and the judge. Never take voice from texts that were drafted with AI (published posts included): it teaches the model its own habits back. Without voice data, draft from the material and `RULES.md`, and say so at the end.

### 6. Review (mandatory, in this order)

No text goes to the author without these steps, short ones included. Save the text to a file first:

- **General text** (email, message, document, README section, letter): a `.txt`. It is read whole as prose, fenced code skipped.
- **Social post or reply:** a `.md` without frontmatter with the post inside a code fence, as the republish files do. Only that format runs the platform rules (emoji bullets, engagement bait, stacked hashtags, Unicode bold).
- **Text with headings and a title** (article, long page): a `.md` with `title` and `description` frontmatter, read as a post.

1. **Structure.** For anything longer than a few paragraphs, run the diagnostic checklist in `structure.md` (slow opening, sentence that adds nothing, unexplained term, claim without proof, monotonous rhythm, forced conclusion). For a short text: is the point in the first two sentences, and does every sentence add something?
2. **Humanizer, as a flagger.** If the `humanizer` plugin is installed, run `humanizer:humanizer` on the text and ask it to point out problems, not to rewrite. Fix each one yourself, touching only that sentence and never the author's own sentences. Check that no number, name, date or claim changed.
3. **Lint and judge in a loop until both pass**, from the project root:

   ```
   node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts <file>
   node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts <file>
   ```

   When you edited someone's draft, or after the humanizer or any other AI pass on the author's text, add `--source <their previous version>` to the judge so `fidelity` and `voice-survival` run. If `claude -p` fails or is unavailable in this runtime, use `--emit-prompt` and `--verdict` with a fast-tier subagent (Sonnet in Claude Code, Flash in Antigravity, gpt-5.4-mini in Codex) as `../writing-rules/SKILL.md` describes. The judge's suggestion is not a fact: check it before using it. Never loosen a rule to pass; a false positive goes to the author.
4. **Manual rules.** Go through the rules with a `manual` test in `RULES.md` that apply to the format and the language. Read each occurrence in context before changing it. For anything longer than a short message, run `python ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/measure_voice.py <file>` and read its WARN lines. When the text has links, run `node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/check-sources.ts <file>`.
5. **Humanizer, second flag pass**, the same way. Fixes tend to swap one tic for another.

After each pass, run `measure_voice.py` and the lint again and compare with the previous version. If first person dropped, periods overtook commas or the spread of sentence lengths shrank, the pass made the text worse, and what it removed goes back. Reviewing with an LLM tends to "polish" the voice out (van Nuenen, 2026).

### 7. Show and iterate

Show the text in the chat ready to copy: rendered markdown for a document, a code block for a message or a post that will be pasted somewhere. Add one line with what you could not confirm and, if any, the ideas left out.

Every change the author asks for becomes an entry in the closest file in `.claude/voice/feedback/` (exact before, after, why in their words; format in `feedback/README.md`) when the project has that folder; with no close surface, tag it `geral` in the file of the nearest one. If they did not say why, ask once, in one short question, before closing the round. Update the pattern count in the README index. At 3 entries of the same pattern, propose a rule (a catalog rule with the `writing-rules` skill); it becomes a rule only with their yes.

## Which rules apply

All of `RULES.md` applies to any text, except these, which apply only when the text is for that place:

| Rules | Only for |
|---|---|
| `clean-title`, `concrete-title`, `fresh-description` | Texts with a title or a meta description (posts, articles, pages) |
| `bluf-title` | Carousels and slides |
| `alt-text`, `sources-resolve` | Texts with images or links |
| `dated-present` | Texts with a publication date |
| `fidelity` | Rewrites, summaries and translations of another text |
| `rewrite-dont-translate`, `localize-numbers`, `keep-local-specifics`, `natural-spanish` | Translations |
| `open-with-a-fact`, `no-engagement-bait`, `platform-fit`, `no-platform-ask`, `linkedin-link-in-post`, `short-post-shape`, `x-post-shape`, `no-unicode-styling`, `no-stock-social-frame`, `direct-replies`, `no-emoji-bullets`, `few-hashtags`, `real-paragraphs` | Social posts and replies, on the platform each one names |

The lint scopes rules by format: a `.txt` runs the general and short-text rules but not the social-platform, carousel or post-heading ones, which is why a social post goes in a fenced `.md` (see step 6). The plugin hook lints on save only blog posts and `republish/` files, so run the lint yourself on any other file.
