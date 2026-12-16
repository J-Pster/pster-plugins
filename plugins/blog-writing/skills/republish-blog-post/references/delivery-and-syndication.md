# Review, Delivery, Approval, and Syndication

Read this reference before Steps 8, 9, and 10 of `republish-blog-post`.

## Table of Contents
- [1. Step 8 - Mandatory Review Loop](#1-step-8---mandatory-review-loop)
- [2. Step 9 - Delivery and Approval Loop](#2-step-9---delivery-and-approval-loop)
- [3. Analytics and Timing Block (Include with Delivery)](#3-analytics-and-timing-block-include-with-delivery)
- [4. Step 10 - Build Syndication and Publish Flow](#4-step-10---build-syndication-and-publish-flow)

## 1. Step 8 - Mandatory Review Loop

Every text written from scratch or summarized (slides, LinkedIn, Instagram, TabNews, short posts, X caption) goes through the `writing-rules` tests in a loop until they pass:

```bash
node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts" republish/<slug>/carousel-pt.json republish/<slug>/carousel-pt-2.json republish/<slug>/carousel-en.json republish/<slug>/carousel-en-2.json republish/<slug>/*.md
node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts" republish/<slug>/carousel-pt.json republish/<slug>/carousel-pt-2.json --source src/content/blog/pt/<slug>.md
node "${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts" republish/<slug>/carousel-en.json republish/<slug>/carousel-en-2.json --source src/content/blog/en/<slug>.md
```

- If the `humanizer` plugin is installed, run `humanizer:humanizer` as a flagger: it points out problems, you fix each sentence yourself, and both tests run again. Revert any fix that creates a new error or alters a fact. Dev.to is the already-reviewed blog post and skips this.
- **Zero invented facts:** Every number, name, and quote in any version must exist in the published blog post.

## 2. Step 9 - Delivery and Approval Loop

Nothing is built, committed, or published before Joao approves the texts and carousels. This step is a strict **one-piece-at-a-time, English-first** loop (Joao, 2026-12-04):

1. **Carousels (always delivered with their accompanying post text):**
   - Carousel 1 EN + LinkedIn `## Carrossel 1` (`### Post`, `### Primeiro comentário`, `### Título do documento`)
   - Once approved: Carousel 1 PT + Instagram `## Carrossel 1` (`### Legenda`, `### Alt text`)
   - Then Carousel 2 EN + LinkedIn `## Carrossel 2`
   - Once approved: Carousel 2 PT + Instagram `## Carrossel 2`
2. **Short posts (one at a time, EN):** LinkedIn `## Texto 1`, LinkedIn `## Texto 2`, X/Bluesky `## Post EN` #1, X/Bluesky `## Post EN` #2.
3. **Threads and X Article (one at a time, EN):** X/Bluesky `## Fio EN 1`, X/Bluesky `## Fio EN 2`, then X Article (`x-article.md`, `x-article-cover.png`, `x-article-caption.md`).
4. **Long and community texts (one at a time):** TabNews (PT), Discord (PT), Dev.to (EN, identical to the blog post).

Rules for each delivery round:
- Generate **only** the current piece, run Step 8 on it, deliver it (inline text + file links), and loop until Joao approves before generating the next piece.
- Re-read the feedback files before generating the next piece so it inherits every lesson from earlier pieces. Start from the structure of texts already approved in this republication, adapted to the platform (never invent a rushed format, Joao 2026-12-01).
- Never silently rewrite an already-approved piece: if a later lesson applies to it, state the change and ask.
- **Files to send** (use `SendUserFile` in Claude Code when available, otherwise link paths directly in chat): for carousels, the `carousel-*-preview.png` (view), PDFs, and `.md` files (download); for X Article, `x-article.md` with `display: "render"`, `x-article-cover.png`, and `x-article-caption.md`.
- **Feedback logging:** Record every requested change (text, structure, or design) in the surface's file under `.claude/voice/feedback/` (`## date · post key · where`, with type, exact before, after, why in his words, pattern, status; format in `feedback/README.md`). If he did not give a reason, ask once in one short question before closing the round. Update the pattern count in `feedback/README.md`. At 3 entries of the same pattern, propose a rule (catalog rule via `writing-rules`, or generator/carousel rule for design); add it only with his yes.
- **First delivery:** Show the full angle plan from Step 1 so Joao can adjust angles before channels are written around them.

## 3. Analytics and Timing Block (Include with Delivery)

Include this concise block in the delivery message:

- **Posting time:** on LinkedIn the hour moves final reach by about +/-2% (MagicPost, 2026-10), so any weekday slot while the audience is awake works. For the other networks this is a default, not data.
- **When to judge:** never at 1 hour (a median LinkedIn post has 8% of final views at 1h, 23% at 4h, 72% at 3 days). Record LinkedIn at day 7, Instagram at day 3 (saves per reach and shares per reach, not raw reach), and X within 48 hours of each piece (it stops ranking older posts): link clicks for the link post (`utm_source=x`), profile visits, follows, and clicks for the thread (`utm_source=x-thread`) and article (`utm_source=x-article`). Compare after ~5 posts.
- **Replies:** answer real comments with substance over the first days, starting with LinkedIn, then Instagram. First-hour replies showed no measurable gain (MagicPost). Buffer's per-network lift (Threads +42%, LinkedIn +30%, Instagram +21%, X +8%, Bluesky +5%) is correlational; use it only to prioritize where replies are worth time.
- **Clicks:** self-written links carry `?utm_source=<network>` (`linkedin`, `instagram`, `x`, `discord`, `tabnews`, `devto`). Bluesky needs none (referrer is `go.bsky.app`). X's in-app browser preloads pages, so count engaged views (time on page or scroll) on X, not raw hits.
- **AI-slop tip:** if LinkedIn Post analytics shows the AI-slop feedback tip (appears only after enough member reports), log it in `.claude/voice/feedback/linkedin.md` (tag `geral`).

## 4. Step 10 - Build Syndication and Publish Flow

Run at the root of `joaopster-dotcom` **only after Joao approves**:

1. Run `npm run syndicate:build -- <slug>`:
   - Writes `syndication/<slug>.md` from `x.md` (X and Bluesky), `short-posts.md` (Discord), `linkedin.md`, `instagram.md`, and `tabnews-devto.md`.
   - Copies `carousel-en.pdf`, `carousel-en-2.pdf`, and the Instagram PNG folders (`carousel-pt/`, `carousel-pt-2/` as `instagram/`, `instagram-2/`) to `public/syndication/<slug>/`.
   - Copies approved texts verbatim, stripping only the trailing post URL line because the publisher re-attaches it. If it fails, fix the source `republish/` file it names, never the generated output.
2. Run `npm run syndicate -- --dry-run <slug>` and show Joao the full schedule and output per platform (a LinkedIn 404 on a PDF is expected before deploy).
3. Explain the deploy trigger: committing `syndication/<slug>.md` and `public/syndication/<slug>/` and deploying is what publishes. The next hourly Worker cron (at `:17`) posts Dev.to, TabNews, and Bluesky, schedules X short posts/threads, LinkedIn carousels/texts, and Instagram carousels via Buffer on calendar slots, posts Bluesky short posts/threads (chained replies), and opens an issue with the calendar, X Article manual publish slot, and Hacker News link. Discord and the Instagram bio link stay manual.
4. **Hard rule:** Never publish directly to any platform from this skill. The Worker cron is the sole publisher so no post ever goes out twice. See the site repo's `syndication/README.md`.
