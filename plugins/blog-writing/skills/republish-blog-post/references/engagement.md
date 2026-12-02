# Engagement in a short post with a link (X, Bluesky, Discord)

X has a dedicated flow (two link posts plus two threads) in step 6 of `SKILL.md`, and Bluesky publishes those same X texts (no Bluesky file of its own); the rules below apply to it too. This file adds platform facts on top of the method every text follows (`voice.md` and the project's `.claude/voice/feedback/` files); where they conflict, `voice.md` and the feedback win.

Research from 2026-11-26, updated 2026-11-29. Goal set by João: spark curiosity so the reader clicks the link, without being pushy or clickbait.

## What the data says

- **A curiosity gap works if it is paid off quickly.** The text says something happened or that an answer exists, without giving it all away, but it cannot be so vague that the reader does not know what it is about, and the promise has to be kept in the post. A gap that closes on something trivial teaches the reader not to click again. Sources: Buffer, "Good Hooks" (Aug 2025), https://buffer.com/resources/good-hooks/ and ViralLoop, analysis of 19 posts with a curiosity opening (Sep 2026), https://getviralloop.com/blog/hook-curiosity-gap
  Concreteness works on a curve (Sci Rep 2025, 8,977 Upworthy tests): vague first lines lose clicks, and a short post that already gives away the full fix also loses them. Name the tool and the number, and leave the fix for the post.
- **Opening with a lived moment does better than opening with a question.** On LinkedIn, posts that open by telling a situation had +31% engagement against a strong-statement opening, and a question opening had -6%. Posts with personal experience had +41%, and posts with something concrete (a number, a tool name, a place) had +19%. Comparison within the same author, 754 to 1,031 authors. Source: Ligo Social, 2026 findings, https://ligosocial.com/research/data/linkedin-2026-all-findings.csv
- **Naming the tool in the first line** was associated with +28% likes across 7,455 AI posts on X (observational, only posts that already had high engagement). Source: Promptslove, study of 21,864 posts (Sep 2026), https://promptslove.com/blog/studied-viral-x-tweets-research/
  A pooled hook lift can be a writer effect: in Promptslove's later Threads study (12,045 posts, 2026-10-06), the question-opener penalty shrank from 0.45 pooled to 0.95 within writer (CI 0.42 to 1.70). Treat single-study hook lifts as hints.
- **On X a link costs some engagement, and the link stays anyway.** A link in the post went with -23% engagement within creator (Postel, 297,373 English posts from 4,439 creators, Jan to Oct 2026, 95% CI -28% to -20%, correlational, creators skewed to tech and AI). Keep the link, because the goal is the click. Buffer's 0% median applies only to link posts from non-Premium accounts in Aug 2024 to Aug 2025 data (https://buffer.com/resources/links-on-x/).
- **X ranks only posts younger than 48 hours**, and each extra post by the same author is decayed in a viewer's feed (official xai-org/x-algorithm README, 2026-10-26). Judge an X post by its link clicks in the first 48 hours. If one account posts both PT and EN, space them hours apart (an inference from the README, not a measured effect).
- **On Bluesky the link card does not lose to an image.** At the median of 14 accounts, an image did 1.03 times the link card, in other words a tie. Source: RecurPost, 45,026 Bluesky posts (Sep 2026), https://blog.recurpost.com/two-beliefs-about-posts-measured/
- **If the goal is blog visits, what counts is clicks, not likes.** A post with fewer likes and more clicks is the better result. Source: Promptslove, same study.

## How to write

1. When the post has a figure, write it as a digit ("3 bugs", "1 em cada 10"), never spelled out or vague ("vários", "a maioria"); see `carousel.md`. The first sentence says what happened to João or what he set out to do, and when he answers someone else's claim, where he saw it ("Vi no LinkedIn que..."), never an inflated "a frase que tá em todo lugar" ("Li um artigo...", "Fui conferir...", "Desinstalei..." (I read an article..., I went to check..., I uninstalled...)), with the name of the tool or company in it. No question at the opening. On X only, open with the post's most surprising true number plus the tool name, and put João's first-person moment in the next sentence (Postel: number-led opening +17%, I/we opening -4%, question -8%). On Bluesky, Discord and LinkedIn, keep the lived-moment opening. Why the tool name matters: LinkedIn retrieves feed posts with an LLM that embeds the full post text plus the author's headline and industry and matches them to members' profiles and engagement (LinkedIn Engineering, 2026-03-12), and Instagram scores "how informative a post is" with an LLM (Meta, 2026-06-29). So the text states the concrete subject in field terms ("Claude Code", "code review"), never only a vague teaser.
2. Then one or two concrete, true facts from the post, preferably the most surprising one the reader does not know (a number, a detail that goes against common sense).
3. Leave an open question in the reader's head without asking a rhetorical question, and end on João's conclusion (`voice.md`, "End on João's point"). Never list what the post contains ("No post tem X, Y e Z"): the judge reads it as an agenda and João rejected it on Discord (2026-12-01).
4. Everything the text promises has to be in the post. Check against the post's `.md` before delivering.
5. Link on the last line of the post itself, on every network that gets one. Do not use the first-reply option: Nikita Bier (2026-07-28) said "you do not need to put the links in replies anymore", and the official xai-org/x-algorithm README ranks on predicted link clicks.
6. Forbidden: "você não vai acreditar", "ninguém fala sobre isso", "o segredo que...", "fio 🧵" (you won't believe it, nobody talks about this, the secret that..., thread), ALL CAPS, emoji bullets, stacked hashtags, asking for likes or shares, invented numbers, fake urgency.
7. The rules in `../../writing-rules/RULES.md` (for the language of the text) and the method in `voice.md` apply.

## Discord

- Limit of 2,000 characters per message without Nitro (from memory, not checked on 2026-11-26). The skill uses about 800 to 1,200, in short paragraphs.
- Discord renders markdown: `**bold**`, `# title`, `## subtitle`, `- list`, `> quote`, `` `code` `` and `-# small text`. Use it sparingly, at most one bold title and one inline code when there is a command or a file.
- A bare link produces a card with the post's image and title. To remove the card, wrap the link in `< >`. For blog posts, keep the card, which shows the preview image.
- Post only in each server's promotion channel, and read the rules first.
