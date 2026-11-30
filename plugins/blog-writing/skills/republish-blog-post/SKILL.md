---
name: republish-blog-post
description: Republishes a post that is already live on João's blog (joaopster.com) on other platforms, adapted to each one, never copied. Generates the LinkedIn carousel (PDF, in English) and the Instagram carousel (PNGs, in Portuguese) in the site's design, the LinkedIn post text (with the EN link on its last line), the TabNews and Dev.to versions, and the short posts for X, Bluesky (both in English), Threads and Discord. After João approves, it builds the site's syndication file, and committing that file is what publishes Dev.to, TabNews, Bluesky, X and LinkedIn (a GitHub Action, X and LinkedIn scheduled through Buffer). Use when João asks to republish, promote, distribute or share a post, make the carousel, the LinkedIn or Instagram post, send it to TabNews or Dev.to, or make the versions for other platforms or social networks, e.g. "republica o post", "divulga o post", "faz o carrossel", "faz o post do LinkedIn", "manda pro TabNews", "manda pro Dev.to", "faz as versões pras redes sociais", "republish the post", "make the carousel", "post it to Dev.to".
---

# Republish a blog post

This skill runs at the root of the site repository (`joaopster-dotcom`), because it uses the posts in `src/content/blog/` and the repo's carousel generator. It takes a post that is already live on joaopster.com and prepares its version for each platform. Writing the post is the job of the `write-blog-post` skill. This one only comes in after the post is published, because every version points to the blog URL.

The goal is to bring people to the blog. That is why no version is a copy: each platform gets the format that works there, and the full piece stays on the blog (the exception is Dev.to, see below).

References for this skill:

- `references/carousel.md`: script, rules and spec of the carousel, with the data behind each decision. Read it in full before building the carousel.
- `references/platforms.md`: rules, limits and API of each platform, with sources.
- `references/engagement.md`: how to write a short post with a link that earns the click without being clickbait.
- `../writing-rules/RULES.md`: what good and bad text is for João, one rule per row with a bad example, a good example and how it is tested (lint, judge or manual). It is the same table the `write-blog-post` skill uses. Follow the rules for the language of the text you are writing. **Read it in full before writing any text in this skill**, carousel included.
- `references/voice.md`: the method for writing a slide or a short post from the blog post, and the check.
- João's voice data in the project, `.claude/voice/` (`profile.md`, `samples/`, `corrections.md`), as described in `../writing-rules/references/voice-data.md`. The post gives the facts. The voice comes from this folder, never from other published posts (they were drafted with AI).

## What the skill delivers

Everything goes to `republish/<slug>/`, at the root of the repository (outside git), so João can open it in the file panel and copy it.

| File | Platform | Language |
|---|---|---|
| `carousel-en.pdf` | LinkedIn, document carousel | EN |
| `linkedin.md` | LinkedIn, post text, first comment, optional repost line and format | EN |
| `carousel-en/01.png` | LinkedIn, optional single-image post (the cover slide) | EN |
| `carousel-pt/01.png` onward | Instagram, carousel (3:4) | PT |
| `instagram.md` | Instagram, caption, alt text per slide and bio link | PT |
| `tabnews-devto.md` | TabNews (summary) and Dev.to (full) | PT and EN |
| `x.md` | X, link post and thread | EN |
| `x-article.md`, `x-article-cover.png` and `x-article-caption.md` | X Article, the full post, its 5:2 cover and its caption, published by hand | EN |
| `short-posts.md` | Bluesky, Threads and Discord | Bluesky in EN, Threads and Discord in PT |

The languages are João's decision: LinkedIn, Dev.to, X and Bluesky in English (2026-11-30: the audience he wants is American, X auto-translates posts so the same reader would see both languages, and a second post by the same author in 48 hours is discounted), Instagram, TabNews, Threads and Discord in Portuguese.

After approval (step 9), `npm run syndicate:build -- <slug>` turns these files into `syndication/<slug>.md` in the site repository and copies `carousel-en.pdf` to `public/syndication/<slug>/` (step 10). That file is the only input of the publisher, so what João approved here is exactly what goes out.

## Process

### 1. Check the post

1. Find the post in `src/content/blog/pt/<slug>.md` and `src/content/blog/en/<slug>.md` (the file name, the post's key, is the same in all three languages; the EN and ES versions set their own URL slug in the `slug:` frontmatter). Read both versions in full, with title, `description` and tags.
2. Confirm it is live: `curl -s -o /dev/null -w "%{http_code}" https://joaopster.com/blog/<en-slug>/` must return 200, and the same for `/pt/blog/<pt-slug>/`. If it is not, stop and tell João, because every version points to that URL.
3. Create `republish/<slug>/`.

Post URLs (English is the site's default language since 2026-11-30): `https://joaopster.com/blog/<slug>/` (EN), `https://joaopster.com/pt/blog/<slug>/` (PT), `https://joaopster.com/es/blog/<slug>/` (ES), each with its own slug. Preview image: `https://joaopster.com/og/<lang>/<slug>.png`.

### 2. Carousel (the main piece)

Follow `references/carousel.md` and write each slide with the method in `references/voice.md` (mine the post's sentences, in first person, instead of writing labels). In short: write `carousel-en.json` from the EN version and `carousel-pt.json` from the PT one, with the same slides (`carousel-pt.json` carries `"format": "3:4"` for Instagram, `carousel-en.json` keeps the default 4:5 for LinkedIn), run `npm run carousel -- republish/<slug>/carousel-en.json` and the same for PT, open each preview with Read and fix anything ugly or cramped until the carousel looks good. Put real care here: it is the piece João most wants to get right.

### 3. `linkedin.md`

The post that goes with the carousel on LinkedIn, in English. File format:

- `## Post`: the text in a code block, plain text, no markdown, about 1,200 to 1,800 characters (roughly 200 to 300 words), never under about 100 words. [F] This is engagement, not reach: in AuthoredUp (702k posts, Jul 2025 to Jun 2026), document posts of 200 to 300 words scored 1.24x the document median and those under 100 words 0.72x. Correlational, not split by follower count, and nothing is gained past 300 words (1.44x vs 1.46x). The first sentence is short: under 40 characters ideally, 80 at most (AuthoredUp, 323k posts: median engagement 2.61% under 40 characters vs 2.08% over 200, falling steadily). The whole hook (a lived moment or the strongest fact, plus the tool or number) is complete within the first ~140 characters and 3 rendered lines. Blank lines count, and a document post shows less, so aim lower (Inkpost/Growtempo: about 140 characters on mobile, 210 on desktop). Do not make that first sentence its own one-line paragraph, and never open with a question. The hook carries one detail only João could know (his number, his incident, his decision) and a clear stance (LinkedIn limits the reach of generic AI-looking posts, see `references/carousel.md`). The body states 2 to 4 of the carousel's actual claims in plain sentences, not "swipe to see": the post text is the only searchable and accessible version of a PDF document, which gets a title but no per-page alt text (Kalovio, 2026-09). Then the sentence saying the post is in three languages, with the Portuguese and Spanish versions in the first comment. **The last line is the EN post URL alone**, `https://joaopster.com/en/blog/<slug>/?utm_source=linkedin` (João's decision of 2026-11-29, evidence in `references/platforms.md`). Count the characters with a script.
- `## Primeiro comentário` (first comment): in a code block, it opens with one extra fact from the post that is not in the carousel, then the PT and ES links with the language name, each with `?utm_source=linkedin`. João posts it right after publishing and pins it (pinning came back in mid-October 2026).
- `## Repost` (optional): in a code block, one new sentence of context (a different fact, not the hook) for a single self-repost about 6 hours after publishing. Never a second one.
- `## Título do documento` (document title): in a code block, the title LinkedIn asks for when uploading the PDF and shows next to the cover in the feed. A statement that complements the cover rather than repeating it (the English post title usually works).
- `## Formato` (format): a code block with one word, `document` (the default, `carousel-en.pdf`, published automatically) or `image` (the single-image option, `carousel-en/01.png` with the same post text as caption, which João posts by hand: the build refuses it). João sets it after publishing, so a comparison after ~5 posts has data. "Single-image option" in `references/carousel.md` says when to prefer the image. João alternates formats across posts, never both for the same post.

LinkedIn rules are in `references/platforms.md`: zero hashtags (the topic words go in the text), no emoji bullets, no one-sentence paragraphs, no empty hook, no closer like "What do you think?", and no ask for a comment, a repost or a DM (at most one save or follow ask). The `writing-rules` lint checks the hashtags, the asks, the last-line URL, the first comment and the `utm_source`.

### 4. `instagram.md`

- `## Legenda` (caption): in Portuguese, in a code block, about 1,000 to 1,500 characters, 600 as the floor, with no padding: every sentence adds something the slides do not show (the story, what extra is on the blog, the sources). [F] Virev (within account, 4.49M posts, Oct 2026): carousels with 1,001+ characters got 1.20x likes vs 1.14x at 501 to 1,000 (likes only, not clicks). The first sentence holds the claim and the phrase a Brazilian reader would search ("Claude Code", "programação", "segurança"), within about 125 characters, because only that much shows before "mais" and Instagram search matches on text. Plain letters, never Unicode bold, so screen readers and search read it (a reasoned choice, not a finding; the lint rejects it). "Post completo no meu blog, link na bio" near the end (a link in an Instagram caption is not clickable). At most three specific hashtags at the end (the limit is five, and Mosseri says they help search but do not increase reach). Do not explicitly ask for comments, shares, likes or tags, and never ask for a specific word, number or emoji: Instagram does not recommend those posts to non-followers (Instagram via Social Media Today, 2024-06-05). A genuine open question is not bait. The one ask is "Salva pra consultar depois" (save it for later). Count the characters with a script.
- `## Alt text`: in a code block, one PT line per slide, numbered like the PNGs (`01: ...`), saying what the slide shows with its key claim or number. João pastes each line in the slide's advanced settings (Acessibilidade) when publishing.
- `## Bio`: the link João puts in the bio while the post is fresh, `https://joaopster.com/pt/blog/<slug>/?utm_source=instagram`.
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

Both are published by the site's GitHub Action after João approves (step 10).

### 6. `x.md`

X gets its own file because its ranker is public (`xai-org/x-algorithm`, read on 2026-11-30) and its filters change how a link post and a thread travel. Verified on 2026-11-30 against the code, the studies and X's own statements (details and sources in `references/platforms.md`). No study measures link clicks by format on X, so the split below is reasoned, and João measures it.

- `## Post EN`: **the link post, the main piece, for clicks.** Plain text in a code block, up to 280 characters with each URL counted as 23 (X's own count; count with a script). The opening says what the reader will find, with the post's most surprising true number and the tool name ([F] Nikita Bier, 2026-04-13: post the link in the body "and provide sufficient context about what the user will see before they click it"), then one sentence of João's stance. The EN blog URL, with `?utm_source=x`, alone on the last line, never in a reply ([F] Bier 2026-07-28, Musk 2026-07-29: links are not penalized; company claims). No image and no video: an uploaded image or video replaces the `summary_large_image` card, which is the click path (a UI rule, not a ranking one; the code has no media or link penalty). Before posting, João checks in the composer that the card renders. No hashtag (a default, no evidence either way). Expect less reach than a text post: [O] Buffer (18.8M posts, 2025-10-14) found a 0% median engagement for link posts from non-Premium accounts since March 2025, against about 0.28% with Premium, and Premium is the biggest reach variable in its data.
- `## Fio EN`: **the thread, for reach and follows, not clicks.** 3 to 6 posts, one code block per post, each up to 280 characters, published as its own conversation (never a reply to the link post). Post 1 stands alone (the claim plus the number) and has no link: [F] the For You feed drops replies from accounts the viewer does not follow (`OONRetweetReplyFilter`, by default), serves at most one post per conversation (`DedupConversationFilter`) and discounts in-network replies by 0.75, so post 1 is in practice the only one most people see. Each next post delivers one mechanism, number or decision from the post. The last post ends with the URL with `?utm_source=x-thread`, but do not count on clicks from it. No "🧵", no "1/6". The code has no thread boost, and [O] Ordinal (87,528 posts, 2026-05) found a higher engagement rate for threads but fewer impressions than text (27.5k vs 46.7k average). Thread or article reaching more is unsettled (creator reports disagree, 2026), so João keeps both and measures (decision of 2026-11-30).
- **Timing:** [F] X ranks only posts younger than 48 hours (`AgeFilter`), and in one feed request each extra post by the same author is multiplied by 0.625, then 0.4375, and so on. Spacing posts by hours does not avoid this. The reason for the 48-hour gaps is another: each piece gets its whole ranking window before the next one reaches the same followers, and its clicks can be told apart by `utm_source`. So day 0 is the link post, the thread goes out 48 hours later (the publisher schedules both through Buffer), and the X Article 96 hours after the link post, published by João.

The lint (`x-post-shape`) checks the 280 characters, the URL on the last line of the link post, the thread with more than one post, no link in post 1 and the URL at the end of the last post. `missing-utm` checks `?utm_source=x` on the link post.

### 6b. `x-article.md` (published 96 hours after the X link post)

The full EN post for an X Article, written by a script, never by hand: `npm run syndicate:x-article -- <slug>` at the root of the site repository. It also writes `x-article-cover.png`, the post's share image redrawn at 1500x600 (the 5:2 cover X asks for), with the same renderer, so it follows the site's design. The body is the same one Dev.to gets (relative links and images turned into absolute URLs), with the title as a `#` heading and a footer whose links carry `?utm_source=x-article`. The file is plain markdown with nothing around it (no code fence), because the X Articles editor takes formatted text, not markdown: João opens the file preview, copies the rendered text and pastes it into the editor. Neither Buffer nor the site's script can publish an X Article, so João publishes it by hand, after the link post, and checks in the editor that the headings, lists and links came through and that each image is uploaded where the post has one. It needs no review of its own (it is the blog post, already reviewed).

Every time you generate it, also write `x-article-caption.md`: the caption X asks for when publishing the article, in English, up to 256 characters (count with a script), in a code block under `## Caption` so João copies it with one click. Write it like the X link post (`references/engagement.md`): the post's strongest true number and João's stance, then what the article covers. No link and no hashtag (the article is the destination). It goes through the check of step 8 like every written text.

### 7. `short-posts.md`

- `## Bluesky`: one version in English, in a code block, plain text, with the EN post link on the last line (never in a reply). Up to 300 graphemes counting the full link. Count with a script. On Bluesky never attach a slide image: it replaces the link card, which is the click path.
- `## Threads`: a separate text in Portuguese, in a code block, up to 500 characters, that works without the click: João's opinion plus one concrete fact from the post. It may end with one specific question about the topic, never a generic "O que vocês acham?" and never a request for replies (Meta's creator page suggests "uma pergunta ou uma história pessoal"). The opening still follows rule 1 of `references/engagement.md`. One topic tag, chosen by subject (Threads counts only one). The PT link may close the text, but João attaches slide 1 (`carousel-pt/01.png`) or the OG image instead of relying on the bare link card ([O] Buffer 2026: image 4.55% vs link 2.34% median engagement, no Threads sample size).
- `## Discord`: in Portuguese, in a code block, 500 to 1,000 characters, Discord markdown used sparingly (bold title, at most one inline code) and the PT link with `?utm_source=discord` alone on the last line, so Discord builds the card. More detail than the short post, with one or two concrete facts from the post. Servers are listed in the blog repository's `.claude/pesquisas/distribuicao-de-posts.md` (Discord section), when present.

Write all three following `references/engagement.md`. The lint checks that the Bluesky texts end with the URL, the Threads shape (500 characters, one tag, no generic question) and the Discord `utm_source`.

### 8. Review every text (required)

Every text written from scratch or summarized (slides, LinkedIn, Instagram, TabNews, short posts) goes through the "Check" in `references/voice.md`, which runs the tests of the `writing-rules` skill in a loop until they pass:

```
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts republish/<slug>/carousel-pt.json republish/<slug>/carousel-en.json republish/<slug>/*.md
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts republish/<slug>/carousel-pt.json --source src/content/blog/pt/<slug>.md
```

Then, if the `humanizer` plugin is installed, run `humanizer:humanizer` as a flagger: it points out problems, you fix each sentence yourself, and both tests run again. If a fix created a new error or changed a fact, it is reverted. Dev.to is the blog post, already reviewed, and does not need it.

Every number, name and quote in any version must be in the post. No version invents a new fact.

### 9. Deliver and wait for approval (required, every time)

Nothing is built, committed or published before João says the texts and the carousels are approved. This step is a loop.

1. Send with SendUserFile the `carousel-en-preview.png` and `carousel-pt-preview.png` (to view), the PDF and the `.md` files (to download), `x-article.md` with `display: "render"`, so João sees it already formatted, `x-article-cover.png` and `x-article-caption.md`.
2. In the message, say where the folder is and ask what he wants to change. He iterates: apply each request, rerun the check of step 8 and the carousel render, and send the changed files again. Each request applies to this and to future republications. Every sentence he rewrites goes into `.claude/voice/corrections.md` as a before/after pair.
3. Remind him of the LinkedIn single-image option (`carousel-en/01.png` with the same post text, see "Single-image option" in `references/carousel.md`). The PDF document stays the default, and he records the format that went out in `linkedin.md`.
4. Add this short block to the message:
   - **Posting time:** on LinkedIn the hour moves final reach by about +/-2% (MagicPost, 2026-10), so any weekday slot while the audience is awake works. For the other networks this is a default, not data.
   - **When to judge:** never at 1 hour (a median LinkedIn post has 8% of its final views at 1 h, 23% at 4 h, 72% at 3 days). Record LinkedIn at day 7, Instagram at day 3 (saves per reach and shares per reach, not raw reach), and X within 48 hours of each piece (it stops ranking older posts): link clicks for the link post (`utm_source=x`), profile visits, follows and clicks for the thread (`utm_source=x-thread`) and the article (`utm_source=x-article`). After about 5 posts, compare them.
   - **Replies:** answer real comments with substance while they arrive over the first days, starting with Threads, then LinkedIn, then Instagram. Replying in the first hour showed no measurable gain (MagicPost). Buffer's per-network lift (Threads +42%, LinkedIn +30%, Instagram +21%, X +8%, Bluesky +5%) is a correlation, so use it only to decide where replies are worth the time.
   - **Clicks:** links João writes himself carry `?utm_source=<network>` (linkedin, instagram, x, discord, tabnews, devto). Bluesky needs none (its referrer is go.bsky.app). X's in-app browser is reported to preload pages, so on X count engaged views (time on page or scroll), not raw hits.
   - **AI-slop tip:** if LinkedIn Post analytics shows the AI-slop feedback tip (it appears only after enough member reports), log it in `.claude/voice/corrections.md`.

### 10. Build the syndication file (after approval only)

When João approves, at the root of the site repository:

1. `npm run syndicate:build -- <slug>` writes `syndication/<slug>.md` from `x.md`, `short-posts.md`, `linkedin.md` and `tabnews-devto.md`, and copies `carousel-en.pdf` to `public/syndication/<slug>/`. It copies the approved texts as they are and only takes the post URL off the last lines, because the publisher adds it back. If it fails, fix the republish file it names, never the output.
2. `npm run syndicate -- --dry-run <slug>` and show João what goes out on each platform. A LinkedIn 404 on the PDF is expected until the deploy.
3. Tell him that committing `syndication/<slug>.md` and `public/syndication/<slug>/` is what publishes: he asks for the commit, push and deploy, and the next hourly run of the GitHub Action posts Dev.to, TabNews and Bluesky, schedules the X link post, the X thread (48 hours later) and LinkedIn through Buffer, and opens an issue with the Hacker News link and the date to publish the X Article (96 hours after the link post, by hand). Instagram, Threads and Discord stay manual.

Never publish to any platform directly from this skill: the Action is the only publisher, so a post never goes out twice. The format and the flow are in the site's `syndication/README.md`.
