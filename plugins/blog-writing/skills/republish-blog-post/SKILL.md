---
name: republish-blog-post
description: Republishes a post that is already live on João's blog (joaopster.com) on other platforms, adapted to each one, never copied. Generates the LinkedIn carousel (PDF, in English) and the Instagram carousel (PNGs, in Portuguese) in the site's design, the LinkedIn post text without a link, the TabNews and Dev.to versions (and publishes to both through the API), and the short posts for X, Bluesky, Threads and Discord. Use when João asks to republish, promote, distribute or share a post, make the carousel, the LinkedIn or Instagram post, send it to TabNews or Dev.to, or make the versions for other platforms or social networks, e.g. "republica o post", "divulga o post", "faz o carrossel", "faz o post do LinkedIn", "manda pro TabNews", "manda pro Dev.to", "faz as versões pras redes sociais", "republish the post", "make the carousel", "post it to Dev.to".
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
| `linkedin.md` | LinkedIn, post text and first comment | EN |
| `carousel-pt/01.png` onward | Instagram, carousel | PT |
| `instagram.md` | Instagram, caption | PT |
| `tabnews-devto.md` | TabNews (summary) and Dev.to (full) | PT and EN |
| `short-posts.md` | X, Bluesky and Threads, and Discord | PT and EN |

The languages are João's decision: LinkedIn and Dev.to in English, Instagram, TabNews and Discord in Portuguese, the short post in both.

## Process

### 1. Check the post

1. Find the post in `src/content/blog/pt/<slug>.md` and `src/content/blog/en/<slug>.md` (the slug is the same in all three languages). Read both versions in full, with title, `description` and tags.
2. Confirm it is live: `curl -s -o /dev/null -w "%{http_code}" https://joaopster.com/blog/<slug>/` must return 200, and the same for `/en/blog/<slug>/`. If it is not, stop and tell João, because every version points to that URL.
3. Create `republish/<slug>/`.

Post URLs: `https://joaopster.com/blog/<slug>/` (PT), `https://joaopster.com/en/blog/<slug>/` (EN), `https://joaopster.com/es/blog/<slug>/` (ES). Preview image: `https://joaopster.com/og/<lang>/<slug>.png`.

### 2. Carousel (the main piece)

Follow `references/carousel.md` and write each slide with the method in `references/voice.md` (mine the post's sentences, in first person, instead of writing labels). In short: write `carousel-en.json` from the EN version and `carousel-pt.json` from the PT one, with the same slides, run `npm run carousel -- republish/<slug>/carousel-en.json` and the same for PT, open each preview with Read and fix anything ugly or cramped until the carousel looks good. Put real care here: it is the piece João most wants to get right.

### 3. `linkedin.md`

The post that goes with the carousel on LinkedIn, in English. File format:

- `## Post`: the text in a code block, plain text, no markdown, 800 to 1,300 characters (in a document post the text length barely changes reach, with a small peak between 800 and 1,000). It opens with a lived moment or the strongest fact in the post (never with a question), states the thesis, one concrete case from João and one or two of his numbers, and says what the reader will take away by swiping through the slides. It ends by saying the full post is on the blog and the link is in the first comment, plus the sentence saying the post is in three languages. **No link in the post body.**
- `## Primeiro comentário` (first comment): in a code block, one short sentence and the EN link to the post, plus the PT and ES links with the language name. João posts this comment right after publishing.
- `## Título do documento` (document title): in a code block, the title LinkedIn asks for when uploading the PDF and shows next to the cover in the feed. A statement that complements the cover rather than repeating it (the English post title usually works).

LinkedIn rules are in `references/platforms.md`: no stacked hashtags (at most three at the end, specific ones), no emoji bullets, no one-sentence paragraphs, no empty hook and no closer like "What do you think?".

### 4. `instagram.md`

The Instagram carousel caption, in Portuguese, in a code block. 600 to 1,500 characters, the same strong opening, a summary of what the slides show, and "Post completo no meu blog, link na bio" at the end (a link in an Instagram caption is not clickable). The words someone would search for on Instagram ("Claude Code", "programação", "segurança") go in the caption text, because Instagram search matches on text. At most three specific hashtags at the end (the limit is five, and Mosseri says they help search but do not increase reach). Do not ask for comments, tags or shares: that removes the post from recommendations. "Salva pra consultar depois" (save it for later) is fine.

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

Publishing to both is step 9, after João approves the texts.

### 6. `short-posts.md`

- `## X / Bluesky / Threads`: one version in Portuguese and one in English, each in a code block, plain text with the post link in its own language on the last line. Up to 280 characters counting the full link (fits X without a subscription, Bluesky's 300 and Threads' 500). Count with a script.
- `## Discord`: in Portuguese, in a code block, 500 to 1,000 characters, Discord markdown used sparingly (bold title, at most one inline code) and the PT link alone on the last line, so Discord builds the card. More detail than the short post, with one or two concrete facts from the post. Servers are listed in the blog repository's `.claude/pesquisas/distribuicao-de-posts.md` (Discord section), when present.

Write both following `references/engagement.md`.

### 7. Review every text (required)

Every text written from scratch or summarized (slides, LinkedIn, Instagram, TabNews, short posts) goes through the "Check" in `references/voice.md`, which runs the tests of the `writing-rules` skill in a loop until they pass:

```
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/cli.ts republish/<slug>/carousel-pt.json republish/<slug>/carousel-en.json republish/<slug>/*.md
node ${CLAUDE_SKILL_DIR}/../writing-rules/scripts/judge.ts republish/<slug>/carousel-pt.json --source src/content/blog/pt/<slug>.md
```

Then, if the `humanizer` plugin is installed, run `humanizer:humanizer` as a flagger: it points out problems, you fix each sentence yourself, and both tests run again. If a fix created a new error or changed a fact, it is reverted. Dev.to is the blog post, already reviewed, and does not need it.

Every number, name and quote in any version must be in the post. No version invents a new fact.

### 8. Deliver and wait for approval

1. Send with SendUserFile the `carousel-en-preview.png` and `carousel-pt-preview.png` (to view), and the PDF and the `.md` files (to download).
2. In the message, say where the folder is and ask whether he wants to change anything before publishing to TabNews and Dev.to. He iterates, and each request applies to this and to future republications. Every sentence he rewrites goes into `.claude/voice/corrections.md` as a before/after pair.

### 9. Publish to TabNews and Dev.to

With the texts approved, publish to both through the API, following `references/platforms.md` (authentication, duplicate check and commands). If the post is already published on a platform, do not publish again: show the existing URL. If the credential for one of them is missing, publish to the other and ask João to set up the missing one. Record the published URLs at the top of `tabnews-devto.md` and send both to João.
