---
name: republish-blog-post
description: Republishes a post that is already live on João's blog (joaopster.com) on other platforms, adapted to each one, never copied. Generates, each with its own angle, two LinkedIn carousels (PDFs, in English) and two LinkedIn text posts, two Instagram carousels (PNGs, in Portuguese), two short posts and two threads for X, reused as they are on Bluesky (both in English), the TabNews and Dev.to versions and a Discord post. After João approves, it builds the site's syndication file; committing it publishes Dev.to, TabNews, Bluesky, X, LinkedIn and Instagram, spread over days. Use when João asks to republish, promote, distribute or share a post, make the carousel, the LinkedIn or Instagram post, send it to TabNews or Dev.to, or make the versions for other platforms or social networks, e.g. "republica o post", "divulga o post", "faz o carrossel", "faz o post do LinkedIn", "manda pro TabNews", "manda pro Dev.to", "faz as versões pras redes sociais", "republish the post", "make the carousel", "post it to Dev.to".
---

# Republish a blog post

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

This skill runs at the root of the site repository (`joaopster-dotcom`), because it uses the posts in `src/content/blog/` and the repo's carousel generator. It takes a post that is already live on joaopster.com and prepares its version for each platform. Writing the post is the job of the `write-blog-post` skill. This one only comes in after the post is published, because every version points to the blog URL.

The goal is to bring people to the blog. That is why no version is a copy: each platform gets the format that works there, and the full piece stays on the blog (the exception is Dev.to, see below).

**Converge to the blog (João's decision of 2026-12-04):** every piece outside the blog exists to pull the reader to the post, never to live on its own without a reason to click. Deliver real value (the problem, the key shift, a surprising number or study) and **intentionally hold back the full implementation, the rest of the mechanism, or the deeper breakdown** so the reader finishes the piece with an earned curiosity gap that only the blog post closes. Never close every loop in a carousel or social post (no self-contained full recipe that leaves nothing to click for), and never use clickbait or an agenda list ("in this post you will see X, Y, Z"): earn the click by stopping right where the reader wants the next piece, the numbers, or the code.

References for this skill:

- `references/carousel.md`: script, rules and spec of the carousel, with the data behind each decision. Read it in full before building the carousel.
- `references/platforms.md`: rules, limits and API of each platform, with sources.
- `references/engagement.md`: how to write a short post with a link that earns the click without being clickbait.
- `../writing-rules/RULES.md`: what good and bad text is for João, one rule per row with a bad example, a good example and how it is tested (lint, judge or manual). It is the same table the `write-blog-post` skill uses. Follow the rules for the language of the text you are writing. **Read it in full before writing any text in this skill**, carousel included.
- `references/voice.md`: the method for writing a slide or a short post from the blog post, and the check.
- João's voice data in the project, `.claude/voice/` (`profile.md`, `samples/`, `feedback/`), as described in `../writing-rules/references/voice-data.md`. Before writing each surface, read its file in `feedback/` (map in step 2; `feedback/README.md` has the index), the `geral` entries of the other files and the conflicts table of the README: João's request wins over a rule in conflict on that surface. The post gives the facts. The voice comes from this folder, never from other published posts (they were drafted with AI).

## What the skill delivers

Everything goes to `republish/<slug>/`, at the root of the repository (outside git), so João can open it in the file panel and copy it.

| File | Platform | Language |
|---|---|---|
| `carousel-en.json` and `carousel-en-2.json`, with their `.pdf` | LinkedIn, document carousels 1 and 2 | EN |
| `linkedin.md` | LinkedIn: `## Carrossel 1` and `## Carrossel 2` (post, first comment, document title each), `## Texto 1` and `## Texto 2` (text-only post, optional first comment each) | EN |
| `carousel-pt.json` + `carousel-pt/01.png` onward, `carousel-pt-2.json` + `carousel-pt-2/01.png` onward | Instagram, carousels 1 and 2 (4:5, at most 10 slides each) | PT |
| `instagram.md` | Instagram: `## Carrossel 1` and `## Carrossel 2` (caption and alt text per slide each) | PT |
| `tabnews-devto.md` | TabNews (summary) and Dev.to (full) | PT and EN |
| `x.md` | X and Bluesky, the same texts: `## Post EN` (2 short link posts), `## Fio EN 1` and `## Fio EN 2` (2 threads) | EN |
| `x-article.md`, `x-article-cover.png` and `x-article-caption.md` | X Article, the full post, its 5:2 cover and its caption, published by hand | EN |
| `short-posts.md` | Discord (PT); no Bluesky here, it reuses `x.md` | PT |

`npm run carousel -- <spec>.json` writes, next to the spec, `<name>/01.png` onward, `<name>.pdf` and `<name>-preview.png` (`<name>` is the spec's file name without `.json`). So `carousel-en.json` gives `carousel-en.pdf`, `carousel-en/` and `carousel-en-preview.png`, and `carousel-en-2.json` gives `carousel-en-2.pdf`, `carousel-en-2/` and `carousel-en-2-preview.png`; the same for `carousel-pt` and `carousel-pt-2`. LinkedIn takes only the PDFs and Instagram only the PT PNGs: the EN PNG folders are by-products, unused.

Every piece of one post has its own angle: a different fact, hook or takeaway from the post. That covers the two decks (different parts of the post, never the same deck twice), the four X pieces (Bluesky publishes the same four texts, João's decision of 2026-12-02), the four LinkedIn pieces and the two Instagram decks, which are the same two decks as LinkedIn's in the other language. The plan for this is step 1.

The languages are João's decision: LinkedIn, Dev.to, X and Bluesky in English (2026-11-30: the audience he wants is American, X auto-translates posts so the same reader would see both languages, and a second post by the same author in 48 hours is discounted), Instagram, TabNews and Discord in Portuguese. No Threads: João stopped posting there on 2026-12-01 and posts on Instagram instead.

After approval (step 9), `npm run syndicate:build -- <slug>` turns these files into `syndication/<slug>.md` in the site repository and copies `carousel-en.pdf`, `carousel-en-2.pdf` and the two Instagram PNG folders to `public/syndication/<slug>/` (step 10). The site's scheduler then spreads the pieces over days (research behind the counts and gaps: the site's `plans/syndication-scheduler/pesquisa-2026-12/`). That file is the only input of the publisher, so what João approved here is exactly what goes out.

## Process

Steps 2 to 7 describe each surface, but they are **never** written all at once: after step 1, generate, check (step 8) and deliver **one piece at a time** (always English first when a piece has two languages), waiting for João's approval on that piece before generating the next. Order of pieces (João's decision of 2026-12-04):

1. **Carousels (with their accompanying post text):** Carousel 1 EN + its LinkedIn post text, first comment and document title; after approval, Carousel 1 PT + its Instagram caption and alt text; then Carousel 2 EN + its LinkedIn post text, first comment and document title; after approval, Carousel 2 PT + its Instagram caption and alt text.
2. **Short posts (one at a time, EN):** LinkedIn Text 1, LinkedIn Text 2, X/Bluesky Post 1, X/Bluesky Post 2.
3. **Threads and X Article (one at a time, EN):** X/Bluesky Thread 1, X/Bluesky Thread 2, then X Article + cover + caption.
4. **Long and community texts (one at a time):** TabNews (PT), Discord (PT), and Dev.to (EN, identical to the blog post).

### 1. Check the post

1. Find the post in `src/content/blog/pt/<slug>.md` and `src/content/blog/en/<slug>.md` (the file name, the post's key, is the same in all three languages; the EN and ES versions set their own URL slug in the `slug:` frontmatter). Read both versions in full, with title, `description` and tags.
2. Confirm it is live: `curl -s -o /dev/null -w "%{http_code}" https://joaopster.com/blog/<en-slug>/` must return 200, and the same for `/pt/blog/<pt-slug>/`. If it is not, stop and tell João, because every version points to that URL.
3. Create `republish/<slug>/`.
4. **Plan the angles before writing anything.** List the post's distinct angles (a surprising number, the mechanism, the mistake, the decision, the step-by-step, the contrarian claim, the code or tool detail, the lesson) and assign one to each piece: carousel 1 and 2 (different parts of the post; each is one deck, LinkedIn in EN and Instagram in PT), LinkedIn text 1 and 2, X post 1 and 2, X thread 1 and 2 (Bluesky reuses all four). No two pieces share the same hook fact, and no piece is a shortened copy of another one. If the post does not have enough distinct angles, tell João which pieces would repeat before writing them. Show the list with the first delivery. Each piece still carries full, standalone value (the reader who never clicks learns something); the research agrees: LinkedIn announced in 2026-03 that it reduces repetitive posts, and on X repeating the same link too much risks mutes.

Post URLs (English is the site's default language since 2026-11-30): `https://joaopster.com/blog/<slug>/` (EN), `https://joaopster.com/pt/blog/<slug>/` (PT), `https://joaopster.com/es/blog/<slug>/` (ES), each with its own slug. Preview image: `https://joaopster.com/og/<lang>/<slug>.png`.

### 2. Carousel (the main piece)

**Feedback files, by surface** (in the project's `.claude/voice/feedback/`; read the whole file of the surface before writing it, plus the `geral` entries of the others): carousel (step 2) `carousel.md`; LinkedIn text, first comment and repost (step 3) `linkedin.md`; Instagram caption, alt text and bio (step 4) `instagram.md`; TabNews (step 5) `tabnews.md` (Dev.to is the post copy, no file of its own); X link post, thread and article caption (steps 6 and 6b) `x.md`; Discord (step 7) `short-posts.md`.

Follow `references/carousel.md` and write each slide with the method in `references/voice.md` (mine the post's facts instead of writing labels; on a slide, explain the concept instead of retelling João's episode). There are **two decks**, each published twice, as a LinkedIn PDF in English and as Instagram PNGs in Portuguese, with the same slides translated, and each with its own angle (step 1):

- Deck 1: write `carousel-en.json` (LinkedIn, English, from the EN version), then `carousel-pt.json` (Instagram, Portuguese, from the PT version) with the same slides, PT translated from EN (same order, same facts, same slide kinds). Deck 2 is the same with `carousel-en-2.json` and `carousel-pt-2.json`. The two decks cover different parts of the post (for example the problem and the thesis in 1, the practical steps or the examples in 2), each understandable alone, never "part 1 and part 2" of one script.
- Instagram takes at most 10 slides and the API refuses 3:4, so the PT decks stay at the default 4:5. If the EN deck has more than 10 slides, cut a middle slide from the PT deck, never the cover or the cta. Slide 2 should work as a second hook, because Instagram gives a carousel a "second chance" starting at slide 2.

Run `npm run carousel -- republish/<slug>/<name>.json` for each of the four specs, open each preview with Read and fix anything ugly or cramped until every carousel looks good. Put real care here: it is the piece João most wants to get right.

### 3. `linkedin.md`

Four LinkedIn pieces per post, in English, 48 hours apart: carousel, text, carousel, text. The order of the sections in the file is the order they go out. File format:

```
## Carrossel 1
### Post
### Primeiro comentário
### Título do documento

## Carrossel 2
### Post
### Primeiro comentário
### Título do documento

## Texto 1
### Post
### Primeiro comentário    (optional)

## Texto 2
### Post
### Primeiro comentário    (optional)
```

Each field is a code block. `## Carrossel 1` goes with `carousel-en.pdf` and `## Carrossel 2` with `carousel-en-2.pdf`. The build only automates document carousels, so there is no document-or-image choice any more (the old `## Formato`, `## Repost` and single `## Post` blocks are gone).

- **`### Post` of a carousel**: the text in a code block, plain text, no markdown, about 1,200 to 1,800 characters (roughly 200 to 300 words), never under about 100 words. [F] This is engagement, not reach: in AuthoredUp (702k posts, Jul 2025 to Jun 2026), document posts of 200 to 300 words scored 1.24x the document median and those under 100 words 0.72x. Correlational, not split by follower count, and nothing is gained past 300 words (1.44x vs 1.46x). The first sentence is short: under 40 characters ideally, 80 at most (AuthoredUp, 323k posts: median engagement 2.61% under 40 characters vs 2.08% over 200, falling steadily). The whole hook (a lived moment or the strongest fact, plus the tool or number) is complete within the first ~140 characters and 3 rendered lines. Blank lines count, and a document post shows less, so aim lower (Inkpost/Growtempo: about 140 characters on mobile, 210 on desktop). Do not make that first sentence its own one-line paragraph, and never open with a question. The hook carries one detail only João could know (his number, his incident, his decision) and a clear stance (LinkedIn limits the reach of generic AI-looking posts, see `references/carousel.md`). The body states 2 to 4 of that carousel's actual claims in plain sentences, not "swipe to see": the post text is the only searchable and accessible version of a PDF document, which gets a title but no per-page alt text (Kalovio, 2026-09). Then the sentence saying the post is in three languages, with the Portuguese and Spanish versions in the first comment. **The last line is the EN post URL alone**, `https://joaopster.com/blog/<slug>/?utm_source=linkedin` (João's decision of 2026-11-29, evidence in `references/platforms.md`). Count the characters with a script.
- **`### Primeiro comentário`** (first comment, required on a carousel): in a code block, it opens with one extra fact from the post that is not in that carousel, then the PT and ES links with the language name, each with `?utm_source=linkedin`. João posts it right after publishing and pins it (pinning came back in mid-October 2026).
- **`### Título do documento`** (document title, carousels only): in a code block, the title LinkedIn asks for when uploading the PDF and shows next to the cover in the feed. A statement that complements the cover rather than repeating it, and different between the two carousels.
- **`## Texto 1` and `## Texto 2`**: text-only posts, no document. `### Post`: a short text with one opinion, lesson or story of the post that neither carousel uses as its hook, about 700 to 900 characters (the LinkedIn research, `pesquisa-2026-12/linkedin.md`, suggests this as the in-between piece: a short text with a specific opinion or lesson), with the same plain-text rules and the EN post URL (`?utm_source=linkedin`) alone on the last line. Because there is no PDF, the post has to stand on its own. `### Primeiro comentário` is optional here (same format as above, with one extra fact).

A text is not a summary of a carousel: the four pieces have four different hooks.

LinkedIn rules are in `references/platforms.md`: zero hashtags (the topic words go in the text), no emoji bullets, no one-sentence paragraphs, no empty hook, no closer like "What do you think?", and no ask for a comment, a repost or a DM (at most one save or follow ask). No self-repost: the other pieces are the follow-ups. The `writing-rules` lint checks the hashtags, the asks, the last-line URL, the first comment and the `utm_source` in every `### Post` and `### Primeiro comentário`.

### 4. `instagram.md`

Two Instagram carousels per post, in Portuguese, 48 hours apart: `## Carrossel 1` goes with `carousel-pt/` and `## Carrossel 2` with `carousel-pt-2/`. Carousel N is the same deck as LinkedIn's carousel N, so its alt texts describe the translated slides of that deck. Each section has two code blocks:

```
## Carrossel 1
### Legenda
### Alt text

## Carrossel 2
### Legenda
### Alt text
```

- `### Legenda` (caption): in Portuguese, in a code block, **2 short paragraphs at most** (João's decision of 2026-12-01: "quase ninguém abre ela"). The first paragraph is his stance plus that carousel's conclusion; the second says what the slides show, in a few words with the post's keywords (tool and concept names, which Instagram search reads), then "link na bio" and the save ask. Then the hashtags. Every sentence still adds something the slides do not show. The two captions differ: different stance and different keywords. The longer-caption data (Virev, within account, 4.49M posts, Oct 2026: 1,001+ characters got 1.20x likes vs 1.14x at 501 to 1,000, likes only, not clicks) is too small a gap to outweigh his call.
- `### Alt text`: in a code block, one PT line per slide of that carousel, numbered like the PNGs (`01: ...`), saying what the slide shows with its key claim or number. They are the alt text of the slides, one per image (2 to 10).
- Bio link: while a carousel is fresh, João puts `https://joaopster.com/pt/blog/<slug>/?utm_source=instagram` in the bio by hand (not a file section any more; the old `## Bio` and `## Alt text` are gone).
- Optional, at publish time: a quiet instrumental track from the Instagram library. Reportedly it lets a carousel appear in the Reels viewer (Uppbeat, Nov 2026, not a direct Mosseri quote, no reach data).

### 5. `tabnews-devto.md` and publishing

The file has two parts, each field in its own code block so João can copy it with one click. Because the post has code blocks, fence the post with a fence longer than any inside it (for example four backticks or `~~~~`).

```
## TabNews
### Título
### Link (source_url)
### Post

## Dev.to
### Título
### Link (canonical_url)
### Tags
### Post
```

- **TabNews**, in Portuguese: a summary, but with real content. TabNews asks you to "entregar valor antes de pedir algo" (deliver value before asking for something), and a short teaser is rated poorly. Keep the opening, the thesis, the section structure and the main facts with their links, and cut long quotes, secondary detail and long lists. Do not remove a fact that changes the meaning, nor João's opinion. Up to 20,000 characters (count with a script). At the end, after `---`, one sentence saying this is a shortened version and that the full post, with all sources, is on the blog, translated into three languages, with the list of the three links. The `source_url` is the PT URL of the post.
- **Dev.to**, in English: the **full** post, identical to the EN version on the blog, with `canonical_url` pointing to the EN URL. With the canonical, Google credits the blog, and the DEV team says a "lead-in" post with "read more on my blog" gets little promotion. Convert relative internal links (`/en/blog/...`) to full URLs. At the end, after `---`, "Originally published on [joaopster.com](EN URL)", plus the three-languages sentence with the three links. Up to 4 Dev.to tags (lowercase, no spaces or hyphens), chosen by subject. Cover: the post's EN preview image (`main_image`).

Both are published by the site's hourly publisher (the Worker cron) after João approves (step 10).

### 6. `x.md`

`x.md` feeds X and Bluesky with the same texts (João, 2026-12-02): the build writes `## Bluesky EN` and one `## Bluesky Fio EN` per thread from it. So every text must fit both: X 280 characters with the URL counted as 23, and Bluesky 300 graphemes for the text without the URL line (the 280 limit already covers it). On Bluesky the URL is never in the text: the publisher puts it only in the link card, on the short post and on the last post of a thread. Never attach a slide image on Bluesky: it replaces the link card, which is the click path.

X gets its own file because its ranker is public (`xai-org/x-algorithm`, read on 2026-11-30) and its filters change how a link post and a thread travel. Verified on 2026-11-30 against the code, the studies and X's own statements (details and sources in `references/platforms.md`). No study measures link clicks by format on X, so the split below is reasoned, and João measures it.

- `## Post EN`: **two short link posts, for clicks.** One heading with **two blocks**, one code block each, each going out on its own day (the sequence is short, thread, short, thread, 24 hours apart) so the post is in For You more than once (João, 2026-12-01). They must differ (X refuses an identical post, and the publisher matches posts by text): each opens with a different true fact of the post, and neither repeats the angle of a thread. Each one is plain text in a code block, up to 280 characters with each URL counted as 23 (X's own count; count with a script). The opening says what the reader will find, with the post's most surprising true number and the tool name ([F] Nikita Bier, 2026-04-13: post the link in the body "and provide sufficient context about what the user will see before they click it"), then one sentence of João's stance. The EN blog URL, with `?utm_source=x`, alone on the last line, never in a reply ([F] Bier 2026-07-28, Musk 2026-07-29: links are not penalized; company claims). No image and no video: an uploaded image or video replaces the `summary_large_image` card, which is the click path (a UI rule, not a ranking one; the code has no media or link penalty). Before posting, João checks in the composer that the card renders. No hashtag (a default, no evidence either way). Expect less reach than a text post: [O] Buffer (18.8M posts, 2025-10-14) found a 0% median engagement for link posts from non-Premium accounts since March 2025, against about 0.28% with Premium, and Premium is the biggest reach variable in its data.
- `## Fio EN 1` and `## Fio EN 2`: **two threads, for reach and follows, not clicks.** Each heading is one thread: 3 to 6 posts, one code block per post, each up to 280 characters, published as its own conversation (never a reply to a link post), each with its own angle. Post 1 stands alone (the claim plus the number) and has no link: [F] the For You feed drops replies from accounts the viewer does not follow (`OONRetweetReplyFilter`, by default), serves at most one post per conversation (`DedupConversationFilter`) and discounts in-network replies by 0.75, so post 1 is in practice the only one most people see. Each next post delivers one mechanism, number or decision from the post. The last post ends with the URL with `?utm_source=x-thread`, but do not count on clicks from it. No "🧵", no "1/6". The code has no thread boost, and [O] Ordinal (87,528 posts, 2026-05) found a higher engagement rate for threads but fewer impressions than text (27.5k vs 46.7k average). Thread or article reaching more is unsettled (creator reports disagree, 2026), so João keeps both and measures (decision of 2026-11-30). The 2026-12 X research (`pesquisa-2026-12/x.md`) found no study comparing the reach of a short post and a thread, and advises varying the angle each time instead of repeating one message.
- **Timing:** [F] X ranks only posts younger than 48 hours (`AgeFilter`), and in one feed request each extra post by the same author is multiplied by 0.625, then 0.4375, and so on. Spacing posts by hours does not avoid this. The reason for the 24-hour gaps between the four pieces is another: each piece gets most of its ranking window before the next one reaches the same followers, and its clicks can be told apart by `utm_source`. The publisher (the site's `src/lib/syndicate/schedule.ts`) puts them on the X slots (11:00 and 14:00 on weekdays, 11:00 on weekends, São Paulo, at least 4 hours apart on the channel) and the X Article at least 96 hours after the first X piece, on its own slots, published by João by hand on the date the issue gives.

The lint (`x-post-shape`) checks the 280 characters, the URL on the last line of each link post, each thread with more than one post, no link in its post 1 and the URL at the end of its last post. `missing-utm` checks `?utm_source=x` on the link posts.

### 6b. `x-article.md` (published 96 hours after the X link post)

The full EN post for an X Article, written by a script, never by hand: `npm run syndicate:x-article -- <slug>` at the root of the site repository. It also writes `x-article-cover.png`, the post's share image redrawn at 1500x600 (the 5:2 cover X asks for), with the same renderer, so it follows the site's design. The body is the same one Dev.to gets (relative links and images turned into absolute URLs), with the title as a `#` heading and a footer whose links carry `?utm_source=x-article`. The file is plain markdown with nothing around it (no code fence), because the X Articles editor takes formatted text, not markdown: João opens the file preview, copies the rendered text and pastes it into the editor. Neither Buffer nor the site's script can publish an X Article, so João publishes it by hand, after the link post, and checks in the editor that the headings, lists and links came through and that each image is uploaded where the post has one. It needs no review of its own (it is the blog post, already reviewed).

Before delivering it, read its first paragraph: if it says the post was written with AI, move that paragraph down to where it supports an argument and tell João, since the reader leaves on that opener (João, 2026-12-01; fix the post itself too when he agrees, so every copy inherits it).

Every time you generate it, also write `x-article-caption.md`: the caption X asks for when publishing the article, in English, up to 256 characters (count with a script), in a code block under `## Caption` so João copies it with one click. Write it like the X link post (`references/engagement.md`): the post's strongest true number and João's stance, then what the article covers. No link and no hashtag (the article is the destination). It goes through the check of step 8 like every written text.

### 7. `short-posts.md` (Discord)

- `## Discord`: in Portuguese, in a code block, about 800 to 1,200 characters (Discord takes 2,000), a bold title, then short paragraphs with the same structure as the texts João approved in this republication: his stance and where he saw the claim he answers ("Vi no LinkedIn que..."), the post's examples, each tied back to that claim, and his conclusion with a concrete contrast in the last paragraph. Never one block of text, and never a list of what the post contains. At most one inline code. The PT link with `?utm_source=discord` alone on the last line, so Discord builds the card. Servers are listed in the blog repository's `.claude/pesquisas/distribuicao-de-posts.md` (Discord section), when present.

Write it with the same method as every other text in this skill: the feedback files, `references/voice.md` and the structure of the texts João already approved in this republication. `references/engagement.md` only adds what is specific to a short post with a link (link placement, link card, Discord markdown); where it conflicts with `voice.md` or a feedback entry, those win (João, 2026-12-01: the Discord post came out "fora do padrão" because this step pointed only at `engagement.md`). The lint checks the Discord `utm_source`.

### 8. Review every text (required)

Every text written from scratch or summarized (slides, LinkedIn, Instagram, TabNews, short posts) goes through the "Check" in `references/voice.md`, which runs the tests of the `writing-rules` skill in a loop until they pass:

```
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts republish/<slug>/carousel-pt.json republish/<slug>/carousel-pt-2.json republish/<slug>/carousel-en.json republish/<slug>/carousel-en-2.json republish/<slug>/*.md
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts republish/<slug>/carousel-pt.json republish/<slug>/carousel-pt-2.json --source src/content/blog/pt/<slug>.md
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts republish/<slug>/carousel-en.json republish/<slug>/carousel-en-2.json --source src/content/blog/en/<slug>.md
```

Then, if the `humanizer` plugin is installed, run `humanizer:humanizer` as a flagger: it points out problems, you fix each sentence yourself, and both tests run again. If a fix created a new error or changed a fact, it is reverted. Dev.to is the blog post, already reviewed, and does not need it.

Every number, name and quote in any version must be in the post. No version invents a new fact.

### 9. Deliver and wait for approval (required, every time)

Nothing is built, committed or published before João says the texts and the carousels are approved. This step is a loop.

**One piece at a time, English first, in this exact order** (João's decision of 2026-12-04, updating 2026-12-01):
1. Carousels, **always delivered together with the post text that accompanies them**: Carousel 1 EN + its LinkedIn `## Carrossel 1` (`### Post`, `### Primeiro comentário`, `### Título do documento`); once approved, Carousel 1 PT + its Instagram `## Carrossel 1` (`### Legenda`, `### Alt text`); then Carousel 2 EN + its LinkedIn `## Carrossel 2`; once approved, Carousel 2 PT + its Instagram `## Carrossel 2`.
2. Short posts, one at a time (EN): LinkedIn `## Texto 1`, LinkedIn `## Texto 2`, X/Bluesky `## Post EN` #1, X/Bluesky `## Post EN` #2.
3. Threads and X Article, one at a time (EN): X/Bluesky `## Fio EN 1`, X/Bluesky `## Fio EN 2`, then X Article (`x-article.md`, `x-article-cover.png`, `x-article-caption.md`).
4. Long and community texts, one at a time: TabNews (PT), Discord (PT), Dev.to (EN, identical to the blog post).

Generate only the current piece, run the check of step 8 on it, deliver it (showing the text inline as well as linking the files) and loop on João's changes until he approves it; only then generate the next piece, reading the feedback files again so it already carries every lesson of the pieces before it. Every piece, down to the Discord post, goes through the same flow (the feedback files, `references/voice.md`, the step 8 check) and starts from the structure of the texts he already approved in this republication, adapted to the platform: never a format of its own written in a hurry (João, 2026-12-01). A piece he already approved is not rewritten on its own: when a later lesson applies to it, say which change and ask.

1. For the surface under review, send only its files (using `SendUserFile` in Claude Code when available; otherwise link the file paths directly in chat): for the carousels the four `carousel-*-preview.png` (to view), the two PDFs and the `.md` files (to download), `x-article.md` with `display: "render"`, so João sees it already formatted, `x-article-cover.png` and `x-article-caption.md`.
2. In the message, say where the folder is and ask what he wants to change. He iterates: apply each request, and record it, so the next surfaces are written with it, rerun the check of step 8 and the carousel render, and send the changed files again. Each request applies to this and to future republications. Every change he asks for (text, structure or design) becomes an entry in the surface's file in `.claude/voice/feedback/` (`## date · post key · where`, with type, exact before, after, why in his words, pattern, status; format in `feedback/README.md`). If he did not say why, ask once, in one short question, before closing the round, and record the answer. Update the pattern count in the README index. At 3 entries of the same pattern, propose a rule to him (a catalog rule via `writing-rules`, or a generator or `references/carousel.md` rule for design); it becomes a rule only with his yes.
3. With the first delivery, show the angle list of step 1, so he can change an angle before four channels are written around it.
4. Add this short block to the message:
   - **Posting time:** on LinkedIn the hour moves final reach by about +/-2% (MagicPost, 2026-10), so any weekday slot while the audience is awake works. For the other networks this is a default, not data.
   - **When to judge:** never at 1 hour (a median LinkedIn post has 8% of its final views at 1 h, 23% at 4 h, 72% at 3 days). Record LinkedIn at day 7, Instagram at day 3 (saves per reach and shares per reach, not raw reach), and X within 48 hours of each piece (it stops ranking older posts): link clicks for the link post (`utm_source=x`), profile visits, follows and clicks for the thread (`utm_source=x-thread`) and the article (`utm_source=x-article`). After about 5 posts, compare them.
   - **Replies:** answer real comments with substance while they arrive over the first days, starting with LinkedIn, then Instagram. Replying in the first hour showed no measurable gain (MagicPost). Buffer's per-network lift (Threads +42%, LinkedIn +30%, Instagram +21%, X +8%, Bluesky +5%) is a correlation, so use it only to decide where replies are worth the time.
   - **Clicks:** links João writes himself carry `?utm_source=<network>` (linkedin, instagram, x, discord, tabnews, devto). Bluesky needs none (its referrer is go.bsky.app). X's in-app browser is reported to preload pages, so on X count engaged views (time on page or scroll), not raw hits.
   - **AI-slop tip:** if LinkedIn Post analytics shows the AI-slop feedback tip (it appears only after enough member reports), log it in `.claude/voice/feedback/linkedin.md` (tag `geral`).

### 10. Build the syndication file (after approval only)

When João approves, at the root of the site repository:

1. `npm run syndicate:build -- <slug>` writes `syndication/<slug>.md` from `x.md` (X and Bluesky), `short-posts.md` (Discord), `linkedin.md`, `instagram.md` and `tabnews-devto.md`, and copies `carousel-en.pdf`, `carousel-en-2.pdf` and the Instagram slides (`carousel-pt/` and `carousel-pt-2/`, as `instagram/` and `instagram-2/`) to `public/syndication/<slug>/`. It copies the approved texts as they are and only takes the post URL off the last lines, because the publisher adds it back. If it fails, fix the republish file it names, never the output.
2. `npm run syndicate -- --dry-run <slug>` and show João what goes out on each platform. A LinkedIn 404 on a PDF is expected until the deploy.
3. Tell him that committing `syndication/<slug>.md` and `public/syndication/<slug>/` is what publishes: he asks for the commit and the deploy (the Worker reads the syndication files of the deploy), and the next hourly run of the Worker cron, at :17, posts Dev.to, TabNews and Bluesky, schedules the X short posts and threads, the LinkedIn carousels and texts and the two Instagram carousels through Buffer on the calendar's slots, and posts the Bluesky short posts and threads (each thread as chained replies) on theirs, with Dev.to and TabNews, and opens an issue with the whole calendar, the slot to publish the X Article by hand and the Hacker News link. `npm run syndicate -- --dry-run <slug>` shows the calendar before the commit. Discord stays manual, and so does the Instagram bio link (see step 4), which João changes on the day each carousel goes out.

Never publish to any platform directly from this skill: the Worker cron is the only publisher, so a post never goes out twice. The format and the flow are in the site's `syndication/README.md`.
