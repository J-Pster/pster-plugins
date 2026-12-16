# Review, Iteration, and Publishing Spec

Read this reference before Step 6 (Review), Step 7 (Show and iterate), and Step 8 (Publish) of `write-blog-post`.

## Step 6 - Mandatory Review Order

No post goes to Joao without passing every one of these steps. Do not skip any, not in a hurry, not for a short post, not for a small edit.

1. **Structure:** run the diagnostic checklist from the structure reference (slow opening, identical sections, sentence that adds nothing, forced conclusion, title that does not match the opening).
2. **SEO:** run the checklist from the SEO reference.
   **Depth:** run the check from the depth reference (8 to 12 distinct external sources, one or two per section and never three, each in one sentence with the number that matters, each traced to a confirmed line of the research pass, and a word count near Joao's other posts, since depth is density and not length).
3. **Humanizer, as a flagger:** if the `humanizer` plugin is installed, call `humanizer:humanizer` on the whole post and ask it to point out the problems, not to rewrite. Fix each point yourself, touching only that sentence and never Joao's own sentences. Then check that no number, name, date or claim changed (compare with the previous version).
4. **Writing rules (tests, not reading):** run the `writing-rules` skill's tests in a loop until they pass. The lint also runs on its own through the plugin hook on every save.

   ```bash
   node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts" src/content/blog/pt/<slug>.md
   node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts" src/content/blog/pt/<slug>.md
   ```

   Then go through the rules with a `manual` test in `RULES.md` (rhythm and fewer periods with `python "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/measure_voice.py" <post>`, title, subheadings, nominalization, lists and, in translations, numbers and Spanish). Read each occurrence in context before changing it.
5. **Humanizer, second flag pass:** if it is installed, run it again the same way on the corrected text. Fixes tend to swap one tic for another, and this pass catches those. Same fact check after it.

Do the same on the translations before publishing, and run the judge on each translation with the Portuguese post as the source, so the `fidelity`, `localization` and `voice-survival` checks run (after a humanizer or other AI edit of the Portuguese post, run the judge the same way with Joao's previous version as the source):

```bash
node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts" src/content/blog/en/<slug>.md --source src/content/blog/pt/<slug>.md
```

**Anti-polish guard:** Be careful that the review does not "polish" the text. Reviewing with an LLM tends to cut first person and speech markers and to lengthen words, even when the request is to preserve the voice (van Nuenen, 2026). After each pass, run `measure_voice.py` and the lint again and compare with the previous version. If first person dropped, if periods overtook commas or if the spread of sentence lengths shrank, the pass made the text worse, and what it removed goes back.

## Step 7 - Show Joao and Iterate

Show the post in the chat message itself, in normal markdown so it renders formatted. Never put the post inside a triple-backtick code block: that breaks rendering, and Joao wants to see headings, tables and bold rendered.

Include these 5 items:
1. 3 to 5 title options, with the recommended one marked and why.
2. The proposed `description` and the tags.
3. The full post in PT, rendered. The frontmatter does not need to appear as YAML: title, description and tags are already in the items above.
4. The "ideas left out", if any.
5. One line with what you could not confirm.

Wait for him to review. He iterates several times, and each request of his applies to this version and the next ones.

**Joao always reviews the post in English (Joao, 2026-12-02).** After the Portuguese version is approved, translate it to EN and show the full English text in the chat, rendered, with the same items as above (title options in English, `description`, tags, post, what you could not confirm), and wait for his review before creating any file or moving to ES. Run the review steps and the judge with `--source` on the EN text first, so what he reads has already passed them. His changes to the English text go into `feedback/blog-post.md` like any other, and apply to PT and ES when they affect meaning. The ES version is only translated after the EN text is approved.

**Feedback logging:** Every change he asks for (sentence, title, structure, fact) becomes an entry in `.claude/voice/feedback/blog-post.md` (exact before, after, why in his words; format in `feedback/README.md`). If he did not say why, ask once, in one short question, before closing the round. Update the pattern count in the README index. At 3 entries of the same pattern, propose a rule to him (a catalog rule with the `writing-rules` skill); it becomes a rule only with his yes.

## Step 8 - Publish and File Schema

1. Translate to EN and ES. Keep structure, links and code, and adapt the title, `description` and search terms to how people search in that language. Do not translate literally.
2. Create the 3 files with the same slug:
   - `src/content/blog/pt/<slug>.md`
   - `src/content/blog/en/<slug>.md`
   - `src/content/blog/es/<slug>.md`
   The slug becomes the URL (`/blog/<slug>/`, `/en/blog/<slug>/`, `/es/blog/<slug>/`) and the site links the three versions through hreflang. Slug is in Portuguese, short, search words separated by hyphens, no accents (e.g. `claude-code-harness-workflows-obsoletos`).
3. Frontmatter, validated by `src/content.config.ts`:

   ```yaml
   ---
   title: 'Titulo do post'
   description: 'Resumo de 1 a 2 frases, usado na listagem, no Google e no preview de link.'
   pubDate: '2026-11-26T18:11:31-03:00'
   updatedDate: '2026-12-10T09:30:00-03:00'   # only when the post really changed
   tags: ['ai', 'claude-code']
   ---
   ```

   - `pubDate` carries date, hour, minute, second and time zone, the real moment of publication (the time of the commit that publishes the post), the same in all three languages. The listing sorts by it, and a date alone leaves posts from the same day tied.
   - Get the local time with offset untouched:
     - Windows: `powershell -NoProfile -Command "Get-Date -Format yyyy-MM-ddTHH:mm:sszzz"`
     - Linux / macOS: `date +%Y-%m-%dT%H:%M:%S%:z` (Linux GNU `date`) or cross-OS `python3 -c "from datetime import datetime; print(datetime.now().astimezone().isoformat(timespec='seconds'))"`
     - Never use Git Bash's `date` on Windows: it returns UTC, and appending `-03:00` puts the post 3 hours in the future, above the newest posts. This already happened twice. The build now rejects a `pubDate` in the future.
   - If the text has an apostrophe, use double quotes for the field.
   - The tags are topic ids from `src/lib/blog/topics.ts`, the same in all three languages (the site shows each language's label). The build rejects any other value. Current ids: `ai`, `claude-code`, `programming`, `infra-cloud`, `setup`, `workflow`, `career`, `investments`, `courses`, `opinion` and `off-topic` (Baguncinha).
   - 1 to 4 tags per post, in practice 2 or 3: the main topic and, when it fits, an axis like `opinion`. `claude-code` always goes together with `ai`. A post outside every topic gets `off-topic`.
   - A new topic only goes into `topics.ts`, with a color and a label in all three languages, when there are about three posts that justify it and it is not a synonym of an existing one.
   - There are no drafts in the schema: any `.md` that reaches `master` is published. You also cannot schedule a post with a future `pubDate`, because the build rejects it.
   - For internal links, use the language's relative path: `/blog/<slug>/` in EN (the site's default language), `/pt/blog/<slug>/` in PT and `/es/blog/<slug>/` in ES.
4. Run `npm run build` and confirm it finished without errors.
5. Commit and push to `master`, and only with Joao's approval. Deploy is automatic: Cloudflare Pages publishes on every push to `master`.
