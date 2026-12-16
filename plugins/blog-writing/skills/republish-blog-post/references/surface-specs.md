# Surface Specs (Carousels, LinkedIn, Instagram, TabNews, Dev.to, X, Discord)

Read the matching section below before generating each surface in `republish-blog-post`.

## Table of Contents
- [1. Feedback File Map by Surface](#1-feedback-file-map-by-surface)
- [2. Carousels (LinkedIn PDF EN + Instagram PNG PT)](#2-carousels-linkedin-pdf-en--instagram-png-pt)
- [3. linkedin.md](#3-linkedinmd)
- [4. instagram.md](#4-instagrammd)
- [5. tabnews-devto.md](#5-tabnews-devtomd)
- [6. x.md (X and Bluesky)](#6-xmd-x-and-bluesky)
- [7. x-article.md and x-article-caption.md](#7-x-articlemd-and-x-article-captionmd)
- [8. short-posts.md (Discord)](#8-short-postsmd-discord)

## 1. Feedback File Map by Surface

Before writing any surface, read its full file in `.claude/voice/feedback/`, plus the `geral` entries of the other files and the conflicts table in `feedback/README.md` (Joao's request wins over a rule in conflict on that surface):

| Surface | Feedback File |
|---|---|
| Carousels (step 2) | `carousel.md` |
| LinkedIn text, first comment, repost (step 3) | `linkedin.md` |
| Instagram caption, alt text, bio (step 4) | `instagram.md` |
| TabNews (step 5; Dev.to is post copy, no file) | `tabnews.md` |
| X link post, thread, article caption (steps 6, 6b) | `x.md` |
| Discord (step 7) | `short-posts.md` |

## 2. Carousels (LinkedIn PDF EN + Instagram PNG PT)

Follow the carousel spec and voice method (mine the post's facts instead of writing labels; on a slide, explain the concept instead of retelling Joao's episode). There are **two decks**, each published twice, as a LinkedIn PDF in English and as Instagram PNGs in Portuguese, with the same slides translated, and each with its own angle (step 1):

- **Deck 1:** write `carousel-en.json` (LinkedIn, English, from the EN version), then `carousel-pt.json` (Instagram, Portuguese, from the PT version) with the same slides, PT translated from EN (same order, same facts, same slide kinds).
- **Deck 2:** same with `carousel-en-2.json` and `carousel-pt-2.json`. The two decks cover different parts of the post (for example the problem and the thesis in 1, the practical steps or the examples in 2), each understandable alone, never "part 1 and part 2" of one script.
- **Instagram constraints:** Instagram takes at most 10 slides and the API refuses 3:4, so the PT decks stay at the default 4:5. If the EN deck has more than 10 slides, cut a middle slide from the PT deck, never the cover or the cta. Slide 2 should work as a second hook, because Instagram gives a carousel a "second chance" starting at slide 2.
- **Build and inspect:** Run `npm run carousel -- republish/<slug>/<name>.json` for each of the four specs, open each preview with Read, and fix anything ugly or cramped until every carousel looks good.

## 3. linkedin.md

Four LinkedIn pieces per post, in English, 48 hours apart: carousel, text, carousel, text. The order of the sections in the file is the order they go out:

```text
## Carrossel 1
### Post
### Primeiro comentario
### Titulo do documento

## Carrossel 2
### Post
### Primeiro comentario
### Titulo do documento

## Texto 1
### Post
### Primeiro comentario    (optional)

## Texto 2
### Post
### Primeiro comentario    (optional)
```

Use exact Portuguese headings with accents in the generated file (`### Primeiro comentário`, `### Título do documento`). Each field is a code block. `## Carrossel 1` goes with `carousel-en.pdf` and `## Carrossel 2` with `carousel-en-2.pdf`. The build only automates document carousels (the old `## Formato`, `## Repost` and single `## Post` blocks are gone).

- **`### Post` of a carousel:** plain text in a code block, no markdown, about 1,200 to 1,800 characters (roughly 200 to 300 words), never under ~100 words. [F] Engagement, not reach: in AuthoredUp (702k posts, Jul 2025 to Jun 2026), document posts of 200 to 300 words scored 1.24x the document median and those under 100 words 0.72x (nothing gained past 300 words: 1.44x vs 1.46x). First sentence short: under 40 chars ideally, 80 at most (AuthoredUp, 323k posts: median engagement 2.61% under 40 chars vs 2.08% over 200). Complete the whole hook (lived moment or strongest fact + tool/number) within the first ~140 chars and 3 rendered lines (blank lines count; Inkpost/Growtempo: ~140 chars mobile, 210 desktop). Do not make that first sentence its own one-line paragraph, and never open with a question. Carry one detail only Joao could know and a clear stance (LinkedIn limits generic AI-looking posts). Body states 2 to 4 of that carousel's actual claims in plain sentences, not "swipe to see": the post text is the only searchable/accessible version of a PDF document (no per-page alt text, Kalovio 2026-09). Then the sentence saying the post is in three languages, with PT and ES in the first comment. **Last line is the EN post URL alone:** `https://joaopster.com/blog/<slug>/?utm_source=linkedin` (Joao, 2026-11-29). Count characters with a script.
- **`### Primeiro comentário` (required on a carousel):** in a code block, opens with one extra fact from the post not in that carousel, then the PT and ES links with language names, each with `?utm_source=linkedin`. Joao posts it right after publishing and pins it (pinning returned mid-Oct 2026).
- **`### Título do documento` (carousels only):** in a code block, the title LinkedIn shows next to the cover in the feed. Complements the cover rather than repeating it, and differs between the two carousels.
- **`## Texto 1` and `## Texto 2` (text-only posts, no document):** `### Post` is a short text (~700 to 900 chars, per `pesquisa-2026-12/linkedin.md`) with one opinion, lesson, or story neither carousel uses as its hook, same plain-text rules, and EN post URL (`?utm_source=linkedin`) alone on the last line. Must stand on its own without a PDF. `### Primeiro comentário` is optional (same format, one extra fact).
- **No overlap:** A text is not a summary of a carousel: the four pieces have four different hooks.
- **Hard rules:** zero hashtags (put topic words in prose), no emoji bullets, no one-sentence paragraphs, no empty hook, no closer like "What do you think?", no ask for comment/repost/DM (at most one save or follow ask), no self-repost. `writing-rules` lint verifies hashtags, asks, last-line URL, first comment, and `utm_source`.

## 4. instagram.md

Two Instagram carousels per post, in Portuguese, 48 hours apart: `## Carrossel 1` goes with `carousel-pt/` and `## Carrossel 2` with `carousel-pt-2/`. Carousel N is the same deck as LinkedIn's carousel N, so alt texts describe the translated slides.

```text
## Carrossel 1
### Legenda
### Alt text

## Carrossel 2
### Legenda
### Alt text
```

- **`### Legenda` (caption):** PT in a code block, **2 short paragraphs at most** (Joao, 2026-12-01: "quase ninguem abre ela"). Paragraph 1 is his stance plus that carousel's conclusion; Paragraph 2 says what the slides show in a few words with the post's search keywords (tool and concept names), then "link na bio" and the save ask. Then hashtags. Every sentence adds something slides do not show. The two captions differ in stance and keywords. (Virev 4.49M-post Oct 2026 data showed 1.20x vs 1.14x likes for 1,001+ chars, likes only, too small to outweigh Joao's call.)
- **`### Alt text`:** in a code block, one PT line per slide, numbered like the PNGs (`01: ...`), stating what the slide shows with its key claim or number (2 to 10 lines).
- **Bio link:** Joao updates `https://joaopster.com/pt/blog/<slug>/?utm_source=instagram` in the bio by hand while fresh (old `## Bio` and `## Alt text` top-level blocks are gone).
- **Optional at publish time:** a quiet instrumental track from Instagram's library (reportedly lets a carousel appear in the Reels viewer; Uppbeat Nov 2026, no reach data).

## 5. tabnews-devto.md

Two parts, each field in its own code block for one-click copy. Because the post contains code blocks, wrap the post in a longer fence (four backticks or `~~~~`):

```text
## TabNews
### Titulo
### Link (source_url)
### Post

## Dev.to
### Titulo
### Link (canonical_url)
### Tags
### Post
```

Use exact Portuguese headings with accents (`### Título`).

- **TabNews (PT):** a real-content summary (TabNews expects "entregar valor antes de pedir algo"; short teasers rate poorly). Keep the opening, thesis, section structure, main facts with links, and Joao's opinion; cut long quotes, secondary detail, and long lists. Up to 20,000 chars (count with a script). At the end, after `---`, one sentence noting this is a shortened version and the full post with all sources is on the blog in three languages, with the list of three links. `source_url` is the PT URL.
- **Dev.to (EN):** the **full** post, identical to the EN blog version, with `canonical_url` pointing to the EN URL. Convert relative internal links (`/en/blog/...`) to full URLs. At the end, after `---`, "Originally published on [joaopster.com](EN URL)" plus the three-languages sentence and three links. Up to 4 Dev.to tags (lowercase, no spaces or hyphens). Cover: EN preview image (`main_image`).
- Both are published by the site's hourly Worker cron after approval.

## 6. x.md (X and Bluesky)

`x.md` feeds X and Bluesky with the same texts (Joao, 2026-12-02): the build writes `## Bluesky EN` and one `## Bluesky Fio EN` per thread from it. Every text must fit both: X 280 chars (URL counted as 23) and Bluesky 300 graphemes without the URL line (280 covers it). On Bluesky the publisher strips the URL from text and puts it only in the link card (short post and last post of a thread). Never attach a slide image on Bluesky (it replaces the link card).

Verified against `xai-org/x-algorithm` on 2026-11-30:

- **`## Post EN` (two short link posts, for clicks):** One heading with **two code blocks**, each going out on its own day (sequence: short, thread, short, thread, 24h apart; Joao 2026-12-01). Must differ (X refuses identical posts, publisher matches by text): different true fact, never repeating a thread angle. Plain text up to 280 chars (URL = 23; count with a script). Opening says what the reader will find with the most surprising true number and tool name ([F] Nikita Bier 2026-04-13), then one sentence of Joao's stance. EN URL with `?utm_source=x` alone on the last line, never in a reply ([F] Bier 2026-07-28, Musk 2026-07-29). No image/video (replaces `summary_large_image` card). No hashtag. Expect lower reach than text posts ([O] Buffer 18.8M posts 2025-10-14: 0% median engagement for non-Premium links vs ~0.28% Premium).
- **`## Fio EN 1` and `## Fio EN 2` (two threads, for reach and follows):** Each heading is one thread: 3 to 6 posts, one code block per post, <= 280 chars each, own conversation (never a reply to a link post), own angle. Post 1 stands alone (claim + number) with **no link**: [F] For You drops OON replies (`OONRetweetReplyFilter`), serves at most one post per conversation (`DedupConversationFilter`), and discounts in-network replies by 0.75, so post 1 is what most people see. Next posts deliver one mechanism, number, or decision each. Last post ends with URL + `?utm_source=x-thread`. No thread emoji, no "1/6". ([O] Ordinal 87,528 posts 2026-05: higher engagement rate, lower average impressions 27.5k vs 46.7k; 2026-12 research advises varying angles.)
- **Timing:** [F] X ranks only posts < 48h (`AgeFilter`) and multiplies extra posts by the same author in one request by 0.625, 0.4375, etc. 24h gaps give each piece most of its ranking window and separate `utm_source` clicks. `src/lib/syndicate/schedule.ts` uses X slots (11:00 and 14:00 weekdays, 11:00 weekends, Sao Paulo, >= 4h apart) and schedules the X Article >= 96h after the first X piece.
- **Lint:** `x-post-shape` checks 280 chars, last-line URL on link posts, >1 post per thread, no link in post 1, URL at end of last post; `missing-utm` checks `?utm_source=x`.

## 7. x-article.md and x-article-caption.md

- Generated by script, never by hand: `npm run syndicate:x-article -- <slug>` at the site repo root. Also writes `x-article-cover.png` (1500x600, 5:2 cover). Body matches Dev.to (absolute links/images, `#` title, `?utm_source=x-article` footer). Plain markdown with no outer code fence (Joao copies rendered preview into X Articles editor and publishes by hand >= 96h after first X post). Needs no review of its own.
- **AI-opener check:** Before delivering, check its first paragraph: if it says the post was written with AI, move that paragraph down to where it supports an argument and tell Joao (fix the source post too when he agrees).
- **`x-article-caption.md`:** Always generate alongside `x-article.md`. English caption up to 256 chars (count with a script), in a code block under `## Caption`. Strongest true number + Joao's stance + what the article covers. No link and no hashtag (the article is the destination). Goes through Step 8 check.

## 8. short-posts.md (Discord)

- **`## Discord`:** Portuguese, in a code block, ~800 to 1,200 chars (Discord limit 2,000), bold title, then short paragraphs matching the structure of texts Joao already approved in this republication: his stance and where he saw the claim he answers ("Vi no LinkedIn que..."), the post's examples tied back to that claim, and his conclusion with a concrete contrast in the last paragraph. Never one wall of text, never a list of what the post contains. At most one inline code. PT link with `?utm_source=discord` alone on the last line so Discord renders the card.
- Server list lives in the blog repo's `.claude/pesquisas/distribuicao-de-posts.md` (Discord section) when present.
- Follow feedback files, voice rules, and approved texts from this republication first; short-post link rules apply only to link placement, card, and Discord markdown (Joao, 2026-12-01). Lint checks `utm_source=discord`.
