---
name: write-blog-post
description: Write, rewrite, SEO-optimize, translate (PT/EN/ES), and publish Astro blog posts for joaopster.com.
disable-model-invocation: true
---

# Write a Post for Joao's Blog

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill's folder. On harnesses that do not expand it, resolve paths relative to this `SKILL.md` (for example `~/.agents/skills/write-blog-post`).

Runs at the root of `joaopster-dotcom` (Astro), where posts live in `src/content/blog/`. The blog is personal and technical (applied AI, backend, infra, projects). Write so a dev who does not know the topic leaves understanding while an experienced dev does not waste time. Real experience from Joao is the blog's biggest SEO asset.

## References (Read Before Drafting)

| Reference | When to Read |
|---|---|
| `../writing-rules/RULES.md` | Always before drafting; single catalog of good/bad text rules tested by lint and judge |
| `references/structure.md` | Before Step 2 and Step 5; title, opening, sections, closing, and diagnostic checklist |
| `references/depth.md` | Before Step 2.1 and Step 6; research pass with verifier and per-section evidence rule |
| `references/seo.md` | Before Step 2, Step 6, and Step 8; Google-aligned SEO rules and site defaults |
| `references/interview-and-voice.md` | Before Step 3 and Step 5; per-post interview menu, voice hierarchy, and PT rhythm rules |
| `references/review-and-publishing.md` | Before Step 6, Step 7, and Step 8; mandatory review loop, PT/EN/ES approval gates, and file schema |
| `../writing-rules/references/voice-data.md` | How to use project `.claude/voice/` (`profile.md`, `samples/`, `feedback/`) |

During review, also use `../writing-rules/references/research.md` and `../writing-rules/scripts/measure_voice.py`.

## Process

### 1. Gather and Check the Material
- **Fix transcripts:** real past errors include "All My Cloud Code" -> `oh-my-claudecode`, "/ptw" -> `/btw`, "Cloud" -> Claude, "secao" -> "sessao". Confirm uncertain names against the source or ask.
- **Read sources:** open referenced repos, docs, tools, or earlier posts to extract verified numbers, dates, commands, and links.
- **Never invent facts:** unconfirmed commands, numbers, dates, quotes, or features stay out. Opinions are Joao's: organize them, do not invent new ones.

### 2. Define Thesis, Type, Reader, and Search
Before drafting, establish:
- **Thesis in one sentence** (every section serves it).
- **Post type:** opinion, practical guide, project report, curated list, or analysis (see `references/structure.md`).
- **Reader:** default is a dev who uses AI daily without following every release.
- **Search intent:** what someone types into Google or an AI in each language (drives title, slug, opening, headings; see `references/seo.md`).

### 2.1 Research for Depth (Mandatory)
Run the external research pass from `references/depth.md` before the interview: find studies, official docs, and engineering posts with numbers for each claim, have a separate agent re-open and verify every number/quote, and collect Joao's own repo numbers. Bring verified findings into the interview.

### 3. Interview Joao Before Writing (Mandatory)
Read `references/interview-and-voice.md` and interview Joao before drafting. Decide questions per post from what is missing in the thesis/outline (never reuse a fixed list). No round limit; stop when every outline section has concrete detail only Joao knows. Only skip if Joao explicitly asks, and list missing details at the end.

### 4. Outline First
List each section and its point before writing. Move ideas that do not serve the thesis to an "ideas left out" list for future posts.

### 5. Write
Follow `references/structure.md`, `references/interview-and-voice.md`, and `../writing-rules/RULES.md` from the first draft:
- Never open by saying the post was written with AI.
- Build around Joao's own words and `.claude/voice/` (`profile.md`, `samples/`, `feedback/blog-post.md`), never from published posts (they were AI-drafted).
- Calibrate context for a dev unfamiliar with the topic (`calibrated-context`).
- In Portuguese, chain paragraphs with commas rather than mid-paragraph periods (`mid-paragraph-period`).

### 6. Review (Mandatory, In Order)
Read `references/review-and-publishing.md` and run every step without skipping:
1. Structure checklist (`references/structure.md`).
2. SEO (`references/seo.md`) and Depth (`references/depth.md`: 8-12 verified external sources, 1-2 per section).
3. Humanizer flagger pass 1 (if installed; flag only, never touch Joao's own sentences, verify facts unchanged).
4. `writing-rules` tests in a loop until clean (`cli.ts`, `judge.ts`, `measure_voice.py`, and manual rules in `RULES.md`).
5. Humanizer flagger pass 2 (if installed) + fact check.
6. Anti-polish check: compare `measure_voice.py` before/after; restore voice if first person or sentence-length spread dropped.
7. For translations (and post-humanizer PT edits), run `judge.ts <target> --source <source>`.

### 7. Show Joao and Iterate
Show the full post rendered in chat (never inside triple backticks) with 3-5 title options, `description`, tags, ideas left out, and unconfirmed items.
- **PT approval -> EN review -> ES translation:** Joao always reviews EN in full before creating files or translating ES.
- Log every requested change in `.claude/voice/feedback/blog-post.md` (propose a catalog rule at 3 entries of the same pattern).

### 8. Publish Only After Approval
Follow the full file schema and `pubDate` rules in `references/review-and-publishing.md`:
1. Write `src/content/blog/{pt,en,es}/<slug>.md` with the same slug, valid `topics.ts` tags, and local `pubDate` with timezone offset (never Git Bash `date` on Windows).
2. Run `npm run build` and verify zero errors.
3. Commit and push to `master` only with Joao's explicit approval (Cloudflare Pages auto-deploys).

## After Publishing

Distribution to LinkedIn, Instagram, X, Bluesky, TabNews, Dev.to, and Discord belongs to `republish-blog-post`. This skill ends with the post live.
