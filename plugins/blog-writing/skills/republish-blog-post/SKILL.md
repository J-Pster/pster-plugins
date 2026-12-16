---
name: republish-blog-post
description: Republish live joaopster.com posts to LinkedIn, Instagram, X, Bluesky, TabNews, Dev.to, and Discord via syndication.
disable-model-invocation: true
---

# Republish a Blog Post

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill's folder. On harnesses that do not expand it, resolve paths relative to this `SKILL.md` (for example `~/.agents/skills/republish-blog-post`).

Runs at the root of `joaopster-dotcom`, using `src/content/blog/` and the repo's carousel generator. Takes an **already live** post on `joaopster.com` and creates platform-adapted versions that drive readers back to the blog. Writing the post itself belongs to `write-blog-post`.

## Core Rule: Converge to the Blog (Joao, 2026-12-04)

Every external piece exists to pull readers to the blog post, never to close every loop on its own (except Dev.to, which carries the full post with `canonical_url`). Deliver real value (the problem, key shift, surprising number or study) and **intentionally hold back the full implementation, remaining mechanism, or deeper breakdown** so the reader finishes with an earned curiosity gap. No clickbait and no agenda lists ("in this post you will see X, Y, Z").

## References

| Reference | When to Read |
|---|---|
| `../writing-rules/RULES.md` | **In full before writing any text** (carousels included) |
| `references/carousel.md` | **In full before building any carousel** (script, rules, spec, data) |
| `references/surface-specs.md` | Before writing each surface (feedback map, exact markdown templates, char limits, X algorithm rules) |
| `references/delivery-and-syndication.md` | Before Step 8 (review), Step 9 (one-at-a-time approval + analytics block), and Step 10 (`syndicate:build`) |
| `references/voice.md` | Method for writing slides and short posts from the blog post |
| `references/platforms.md` | Platform rules, limits, and APIs with sources |
| `references/engagement.md` | Writing short link posts that earn clicks without clickbait |
| `../writing-rules/references/voice-data.md` | Using project `.claude/voice/` (`profile.md`, `samples/`, `feedback/`); never take voice from published posts |

## Deliverables (`republish/<slug>/`, Outside Git)

| File | Platform | Language |
|---|---|---|
| `carousel-en.json`, `carousel-en-2.json` + `.pdf` | LinkedIn document carousels 1 & 2 | EN |
| `linkedin.md` | LinkedIn: `## Carrossel 1/2` (post, first comment, doc title), `## Texto 1/2` | EN |
| `carousel-pt.json`, `carousel-pt-2.json` + PNG folders | Instagram carousels 1 & 2 (4:5, max 10 slides each) | PT |
| `instagram.md` | Instagram: `## Carrossel 1/2` (caption, alt text per slide) | PT |
| `tabnews-devto.md` | TabNews (PT summary) and Dev.to (EN full post) | PT / EN |
| `x.md` | X and Bluesky shared texts: `## Post EN` (x2), `## Fio EN 1/2` | EN |
| `x-article.md`, `x-article-cover.png`, `x-article-caption.md` | X Article (full post, 5:2 cover, caption; manual publish) | EN |
| `short-posts.md` | Discord (Bluesky reuses `x.md`) | PT |

`npm run carousel -- <spec>.json` generates `<name>/01.png`+, `<name>.pdf`, and `<name>-preview.png` (LinkedIn uses EN PDFs; Instagram uses PT PNGs).

**Language policy (Joao, 2026-11-30 / 2026-12-01):** LinkedIn, Dev.to, X, and Bluesky in **EN**; Instagram, TabNews, and Discord in **PT**. No Threads (stopped 2026-12-01).

## Process

### Step 1 - Verify Live Post and Plan Angles
1. Read `src/content/blog/pt/<slug>.md` and `src/content/blog/en/<slug>.md` in full (EN and ES set their own URL slug in `slug:` frontmatter).
2. Confirm HTTP 200 on both `https://joaopster.com/blog/<en-slug>/` and `https://joaopster.com/pt/blog/<pt-slug>/` via `curl`. Stop if not live.
3. Create `republish/<slug>/`.
4. **Plan distinct angles before writing:** assign a unique fact, hook, or takeaway to each piece (Carousel 1, Carousel 2, LinkedIn Text 1 & 2, X/Bluesky Post 1 & 2, X/Bluesky Thread 1 & 2). No shared hook facts and no shortened duplicates. If the post lacks enough angles, warn Joao before writing. Show the angle plan with the first delivery.

Post URLs (EN is default since 2026-11-30): `/blog/<slug>/` (EN), `/pt/blog/<slug>/` (PT), `/es/blog/<slug>/` (ES). OG image: `https://joaopster.com/og/<lang>/<slug>.png`.

### Steps 2-7 - Generate One Piece at a Time (English First)
Never generate all surfaces at once. Read `references/surface-specs.md` for each surface's exact template, feedback file, and limits. Generate, check (Step 8), and wait for Joao's approval on each piece before starting the next, in this exact order (Joao, 2026-12-04):
1. **Carousels + accompanying post text:** Carousel 1 EN + LinkedIn `## Carrossel 1` -> approval -> Carousel 1 PT + Instagram `## Carrossel 1` -> approval -> Carousel 2 EN + LinkedIn `## Carrossel 2` -> approval -> Carousel 2 PT + Instagram `## Carrossel 2`.
2. **Short posts (EN, one at a time):** LinkedIn `## Texto 1`, `## Texto 2`, X/Bluesky `## Post EN` #1, #2.
3. **Threads and X Article (EN, one at a time):** X/Bluesky `## Fio EN 1`, `## Fio EN 2`, then X Article (`npm run syndicate:x-article -- <slug>` + `x-article-caption.md`).
4. **Long and community texts (one at a time):** TabNews (PT), Discord (PT), Dev.to (EN).

### Steps 8-10 - Review, Approve, and Build Syndication
Follow `references/delivery-and-syndication.md` for full commands and checklists:
- **Step 8 (Review):** Run `writing-rules` (`cli.ts`, `judge.ts --source`) and optional `humanizer` flagger on every written/summarized piece. Zero invented facts.
- **Step 9 (Deliver & iterate):** Send only the current surface's files + inline text + analytics/timing block. Log every requested change in `.claude/voice/feedback/<surface>.md` (propose a rule at 3 occurrences).
- **Step 10 (Syndicate after approval only):** Run `npm run syndicate:build -- <slug>` and `npm run syndicate -- --dry-run <slug>`, then hand off to Joao to commit and deploy (`syndication/<slug>.md` + `public/syndication/<slug>/`). **Never publish directly to any platform from this skill** (the hourly `:17` Worker cron is the sole publisher).
