---
name: write-blog-post
description: Writes, rewrites, SEO-optimizes and publishes posts for João's personal blog at joaopster.com (Astro, PT/EN/ES). Use whenever João asks for a post, article or blog text, sends loose ideas or a voice transcript to turn into a post, asks to improve, structure, review the SEO of, translate or publish a post, or says "escrever sobre X no blog", "escreve um post", "melhora esse post", "write a blog post", "write about X on the blog", even without the word "post". Do not use to republish an already published post on other platforms (that is the republish-blog-post skill), nor for chat messages, email or technical code documentation.
---

# Write a post for João's blog

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

This skill runs at the root of the site repository (`joaopster-dotcom`, Astro), where the posts live in `src/content/blog/`.

The blog is personal and technical. João writes about applied AI, backend, infrastructure and what he builds. The reader is a developer, but often does not know the post's subject. João likes to give context and explain in an educational way, so someone who does not know the topic understands it, while staying fast, practical and to the point.

A good post here does both: someone who knows nothing leaves understanding, and someone who already knows does not feel they wasted time. It is also the kind of page Google and AI search engines want to show: written for people, with real experience from someone who used the thing. João has that experience, and it is the blog's biggest SEO asset. Use it.

Read before the first draft:

- `../writing-rules/RULES.md`: what good and bad text is for João, one rule per row with a bad example, a good example and how it is tested. It is the same table the `republish-blog-post` skill uses and that the lint and the judge test. Follow the rules for the language of the text you are writing.
- `references/structure.md`: how to build the title, opening, sections and closing, with the frameworks and the diagnostic checklist.
- `references/depth.md`: what depth means here, the research pass with a verifier, and the per-section evidence rule (João, 2026-12-01: the posts read shallow).
- `references/seo.md`: what to optimize and what not to do, based on Google's documentation, and what the site already does on its own.
- João's voice data in the project, `.claude/voice/` (`profile.md`, `samples/`, `feedback/`). What each file is and how to use it: `../writing-rules/references/voice-data.md`.

During review, also use `../writing-rules/references/research.md` (the evidence and more examples for each rule) and `../writing-rules/scripts/measure_voice.py` (first person, rhythm and punctuation of a post).

## Process

### 1. Gather and check the material

João sends loose ideas, often as a voice transcript. Before structuring:

- **Fix the transcript.** Real errors that already happened: "All My Cloud Code" was oh-my-claudecode, "/ptw" was `/btw`, "Cloud" was Claude, "seção" was "sessão". If you are not sure about a name, check the source or ask.
- **Read the sources.** If the post talks about a repository, tool, doc or earlier post, open it and take numbers, dates, command names and links from there. Concrete, verified facts are what give the post body and credibility.
- **Do not make things up.** A command name, number, date, quote or product feature you have not confirmed does not go into the text. If the text needs it, ask João or write without the detail. The opinions are João's: organize his, do not create new ones.

### 2. Define thesis, type, reader and search

Before writing a single sentence of the post, answer for yourself:

- **Thesis in one sentence.** E.g.: "o harness do Claude Code evoluiu tanto que deixou meu workflow e a maioria dos workflows obsoletos" (the Claude Code harness evolved so much that it made my workflow and most workflows obsolete). Every section serves it.
- **Post type.** Opinion, practical guide, project report, curated list or analysis. The type changes the structure (see `structure.md`).
- **Reader.** Who they are and what they already know. By default: a dev who uses AI daily but does not follow every release.
- **Search.** What someone would type into Google or ask an AI to land on this post, in each language. This drives the title, slug, first paragraph and section headings (see `seo.md`).

### 2.1 Research for depth (mandatory)

Before the interview, run the external research pass from `references/depth.md`: for each claim the post will make, find studies, official docs and engineering posts with numbers, and have a separate agent re-open every source and confirm the number and the quote. Bring the confirmed findings to the interview, because a study often prompts the question only João can answer ("the IFScale paper says models drop instructions past 150, did you see that happen?"). Also collect João's own numbers from his repositories (counts, before and after, what the lint caught).

### 3. Interview João before writing (mandatory)

After João explains the subject and asks for the post, do not write the draft yet. First interview him to get what only he knows, because that is what makes a post read as written by a person and not by AI, and no style rule makes up for its absence.

There is no limit on questions or rounds. Ask as many things as you want, in as many rounds as you need, until you judge you have enough material. Each round can dig into what he answered in the previous one (a number that stayed vague, a decision with no reason, a half-told story). The questions can be answered by voice too. Stop when every section of the outline has something only João knows, and tell him the interview is over.

**The questions are decided per post, never taken from a fixed list (João, 2026-12-02).** Before the first round, read the thesis, the post type, the outline and what he already told you, and work out what is missing from this post: which claim has no proof, which section has no detail only he has, which decision has no reason, which number stayed vague. Ask only about that. A post about a tool he dropped needs the reason and the date, a tutorial needs what broke on the way, an opinion needs the case that made him think it, and a post where nothing went wrong must not be asked "what bothers you". Never run through the same set of questions as in the last post, and skip every topic of the list below that this post does not call for. The list is a menu of what can be missing, not a checklist, and each question should be one that only makes sense for this post. What can be missing from his material:

- **The moment.** When it happened, the first time he saw it work or fail, what task he was doing.
- **His numbers.** How long it took, how much it cost, how many agents, how much RAM, how many months of use, and if there is no number, why.
- **Decisions.** When he switched tools or uninstalled something, and what made him decide.
- **What went wrong or what bothers him.** The cost, the limit, the problem nobody talks about.
- **Opinion and doubt.** What he thinks and what he cannot explain.
- **Proof for general claims.** If the post says "most", "everyone" or "always", where he gets that, and whether there is a concrete case (including from earlier blog posts).
- **Image.** Whether he has a real screenshot or diagram for the post.
- **Dead ends.** What he tried first and dropped, the alternative he rejected and why, and the order in which he found things out. The real order of discovery reads human, a clean straight line reads generated.

Use the answers in his own words whenever you can, without polishing. What he says he does not know goes into the text as doubt, it does not disappear. Only skip the interview if João explicitly asks to write without it, and even then say at the end which details were missing.

### 4. Outline first

List the sections and the point of each one before writing. This shows how many points the post has, how much each needs to grow and what is extra. An idea that does not serve the thesis goes to an "ideas left out" list, not into the post. It can become another post later.

### 5. Write

Follow `structure.md`. The summary:

- **Title** that is descriptive, with the subject and the promise, without exaggeration.
- **Opening** that says in a few sentences what the post is about, who it is for and what the reader gains. Never open by saying the post was written with AI (João, 2026-12-01: the reader reads "I used AI to write this" and leaves). If the post uses that as an argument, it goes further down, where it supports a point (for example, next to the part about using AI to learn instead of to do).
- **Context and terms.** Write for one reader, a dev who does not know this subject. A term central to the argument gets a short explanation in parentheses the first time it appears, and the text keeps going. A term that is not central gets none, and neither does what every dev knows (git, API, deploy). This is how João explains, and the judge checks it (`calibrated-context`).
- **Sections** with headings that say the content, each with concrete examples, and varied rhythm between them.
- **Limits.** When it fits, what still does not work or what João still does on the side. Honesty builds credibility.
- **Practical closing:** what the reader does with this.

**Voice.** The goal is that nobody notices the text went through AI. People who read Dev.to, TabNews and LinkedIn use LLMs every day, and that reader recognizes the set of signals (in an ACL 2025 study, five such readers got 1 of 300 articles wrong). Write following `../writing-rules/RULES.md` from the start, do not leave it for the review to fix. The ones that weigh most in a post are first person, conversational grammar, fewer periods and more commas (in Portuguese no period in the middle of a paragraph: each paragraph is one long sentence chained with commas, a little loose on grammar, never a string of one-sentence paragraphs, and the lint rule `mid-paragraph-period` blocks the period), and the concrete detail only João has in every paragraph (date, version, how long it took, what went wrong). Without that detail, no style rule saves the text.

**Where the voice comes from.** Never from the published posts: they were drafted with AI, and reading them for rhythm teaches the model its own habits back. Read them only for facts and links. The voice comes from João himself, in this order:

1. **His own words.** Sentences he wrote or said in the material and the interview go into the post as he said them, fixing only transcription errors. Build the sections around them, so the model joins and orders more than it writes. Review passes may fix a typo or a lint error in them and list every change, but they do not rephrase them.
2. **`.claude/voice/profile.md`**, the habits he confirmed.
3. **`.claude/voice/samples/`**: 3 to 5 samples in the language of the post, picked for range of kind (opinion, tutorial, incident, short note), never because they share the topic. Match them more closely than any description. Never copy a phrase from them.
4. **`.claude/voice/feedback/blog-post.md`**, read whole, plus the `geral` entries of the other files in `feedback/` and the conflicts table of `feedback/README.md`: what he changed in earlier drafts, as before/after examples. His request wins over a rule in conflict on this surface.

Describe the voice to yourself in positive terms with those examples before drafting, and leave the bans to the lint and the judge. When `samples/` has no samples yet, or the project has no `.claude/voice/`, draft from what exists and `RULES.md`, and say so in the line about what you could not confirm.


### 6. Review (mandatory, in this order)

No post goes to João without passing every one of these steps. Do not skip any, not in a hurry, not for a short post, not for a small edit.

1. **Structure:** run the diagnostic checklist from `structure.md` (slow opening, identical sections, sentence that adds nothing, forced conclusion, title that does not match the opening).
2. **SEO:** run the checklist from `seo.md`.
   **Depth:** run the check from `depth.md` (8 to 12 distinct external sources, one or two per section and never three, each in one sentence with the number that matters, each traced to a confirmed line of the research pass, and a word count near João's other posts, since depth is density and not length).
3. **Humanizer, as a flagger:** if the `humanizer` plugin is installed, call `humanizer:humanizer` on the whole post and ask it to point out the problems, not to rewrite. Fix each point yourself, touching only that sentence and never João's own sentences. Then check that no number, name, date or claim changed (compare with the previous version).
4. **Writing rules (tests, not reading):** run the `writing-rules` skill's tests in a loop until they pass. The lint also runs on its own through the plugin hook on every save.

   ```
   node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts src/content/blog/pt/<slug>.md
   node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts src/content/blog/pt/<slug>.md
   ```

   Then go through the rules with a `manual` test in `RULES.md` (rhythm and fewer periods with `python ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/measure_voice.py <post>`, title, subheadings, nominalization, lists and, in translations, numbers and Spanish). Read each occurrence in context before changing it.
5. **Humanizer, second flag pass:** if it is installed, run it again the same way on the corrected text. Fixes tend to swap one tic for another, and this pass catches those. Same fact check after it.

Do the same on the translations before publishing, and run the judge on each translation with the Portuguese post as the source, so the `fidelity`, `localization` and `voice-survival` checks run (after a humanizer or other AI edit of the Portuguese post, run the judge the same way with João's previous version as the source):

   ```
   node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts src/content/blog/en/<slug>.md --source src/content/blog/pt/<slug>.md
   ```

Be careful that the review does not "polish" the text. Reviewing with an LLM tends to cut first person and speech markers and to lengthen words, even when the request is to preserve the voice (van Nuenen, 2026). After each pass, run `measure_voice.py` and the lint again and compare with the previous version. If first person dropped, if periods overtook commas or if the spread of sentence lengths shrank, the pass made the text worse, and what it removed goes back.

### 7. Show João and iterate

Show it in the chat message itself, with the post in normal markdown so it already renders formatted. Never put the post inside a triple-backtick code block: that breaks the rendering, and João wants to see headings, tables and bold rendered.

1. 3 to 5 title options, with the recommended one marked and why.
2. The proposed `description` and the tags.
3. The full post in PT, rendered. The frontmatter does not need to appear as YAML: title, description and tags are already in the items above.
4. The "ideas left out", if any.
5. One line with what you could not confirm.

Wait for him to review. He iterates several times, and each request of his applies to this version and the next ones.

**João always reviews the post in English (João, 2026-12-02).** After the Portuguese version is approved, translate it to EN and show the full English text in the chat, rendered, with the same items as above (title options in English, `description`, tags, post, what you could not confirm), and wait for his review before creating any file or moving to ES. Run the review steps and the judge with `--source` on the EN text first, so what he reads has already passed them. His changes to the English text go into `feedback/blog-post.md` like any other, and apply to PT and ES when they affect meaning. The ES version is only translated after the EN text is approved.

Every change he asks for (sentence, title, structure, fact) becomes an entry in `.claude/voice/feedback/blog-post.md` (exact before, after, why in his words; format in `feedback/README.md`). If he did not say why, ask once, in one short question, before closing the round. Update the pattern count in the README index. At 3 entries of the same pattern, propose a rule to him (a catalog rule with the `writing-rules` skill); it becomes a rule only with his yes.

### 8. Publish only after approval

1. Translate to EN and ES. Keep structure, links and code, and adapt the title, `description` and search terms to how people search in that language (see `seo.md`). Do not translate literally.
2. Create the 3 files with the same slug (see "Files").
3. Run `npm run build` and confirm it finished without errors.
4. Commit and push to `master`, and only with João's approval. Deploy is automatic: Cloudflare Pages publishes on every push to `master`.

## After publishing

Republishing the post on other platforms (LinkedIn and Instagram carousel, TabNews, Dev.to, X, Bluesky, Discord) belongs to the `republish-blog-post` skill. This skill ends with the post live.

## Files

- Path: `src/content/blog/pt/<slug>.md`, `src/content/blog/en/<slug>.md` and `src/content/blog/es/<slug>.md`, always with the same slug. The slug becomes the URL (`/blog/<slug>/`, `/en/blog/<slug>/`, `/es/blog/<slug>/`) and the site links the three versions through hreflang.
- Slug in Portuguese, short, with the search words separated by hyphens and no accents. E.g.: `claude-code-harness-workflows-obsoletos`.
- Frontmatter, validated by `src/content.config.ts`:

  ```yaml
  ---
  title: 'Título do post'
  description: 'Resumo de 1 a 2 frases, usado na listagem, no Google e no preview de link.'
  pubDate: '2026-11-26T18:11:31-03:00'
  updatedDate: '2026-12-10T09:30:00-03:00'   # only when the post really changed
  tags: ['ai', 'claude-code']
  ---
  ```

  - `pubDate` carries date, hour, minute, second and time zone, the real moment of publication (the time of the commit that publishes the post), the same in all three languages. The listing sorts by it, and a date alone leaves posts from the same day tied.
  - Get the local time with offset untouched: on Windows use `powershell -NoProfile -Command "Get-Date -Format yyyy-MM-ddTHH:mm:sszzz"`; on Linux or macOS use `date +%Y-%m-%dT%H:%M:%S%:z` (Linux GNU `date`) or the cross-OS `python3 -c "from datetime import datetime; print(datetime.now().astimezone().isoformat(timespec='seconds'))"`. Never use Git Bash's `date` on Windows: it returns UTC, and appending `-03:00` puts the post 3 hours in the future, above the newest posts. This already happened twice. The build now rejects a `pubDate` in the future.

  - If the text has an apostrophe, use double quotes for the field.
  - The tags are topic ids from `src/lib/blog/topics.ts`, the same in all three languages (the site shows each language's label). The build rejects any other value. Today: `ai`, `claude-code`, `programming`, `infra-cloud`, `setup`, `workflow`, `career`, `investments`, `courses`, `opinion` and `off-topic` (Baguncinha).
  - 1 to 4 tags per post, in practice 2 or 3: the main topic and, when it fits, an axis like `opinion`. `claude-code` always goes together with `ai`. A post outside every topic gets `off-topic`.
  - A new topic only goes into `topics.ts`, with a color and a label in all three languages, when there are about three posts that justify it and it is not a synonym of an existing one.
- There are no drafts in the schema: any `.md` that reaches `master` is published. You also cannot schedule a post with a future `pubDate`, because the build rejects it.
- For internal links, use the language's relative path: `/blog/<slug>/` in EN (the site's default language), `/pt/blog/<slug>/` in PT and `/es/blog/<slug>/` in ES.
