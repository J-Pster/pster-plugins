# Engagement in a short post with a link (X, Bluesky, Threads, Discord)

Research from 2026-11-26. Goal set by João: spark curiosity so the reader clicks the link, without being pushy or clickbait.

## What the data says

- **A curiosity gap works if it is paid off quickly.** The text says something happened or that an answer exists, without giving it all away, but it cannot be so vague that the reader does not know what it is about, and the promise has to be kept in the post. A gap that closes on something trivial teaches the reader not to click again. Sources: Buffer, "Good Hooks" (Aug 2025), https://buffer.com/resources/good-hooks/ and ViralLoop, analysis of 19 posts with a curiosity opening (Sep 2026), https://getviralloop.com/blog/hook-curiosity-gap
- **Opening with a lived moment does better than opening with a question.** On LinkedIn, posts that open by telling a situation had +31% engagement against a strong-statement opening, and a question opening had -6%. Posts with personal experience had +41%, and posts with something concrete (a number, a tool name, a place) had +19%. Comparison within the same author, 754 to 1,031 authors. Source: Ligo Social, 2026 findings, https://ligosocial.com/research/data/linkedin-2026-all-findings.csv
- **Naming the tool in the first line** was associated with +28% likes across 7,455 AI posts on X (observational, only posts that already had high engagement). Source: Promptslove, study of 21,864 posts (Sep 2026), https://promptslove.com/blog/studied-viral-x-tweets-research/
- **On X a link drags engagement down.** Posts with a link had 41% less engagement than the same account's other posts (31,957 accounts, 30 days up to 2026-11-26), and at Buffer the engagement of link posts from accounts without Premium dropped to zero after Mar 2025. It is observational, and the researchers warn it may be the kind of post and not the algorithm. Sources: PlayerSells, https://playersells.com/insights/links-and-reach and Buffer (Oct 2025), https://buffer.com/resources/links-on-x/
- **On Bluesky the link card does not lose to an image.** At the median of 14 accounts, an image did 1.03 times the link card, in other words a tie. Source: RecurPost, 45,026 Bluesky posts (Sep 2026), https://blog.recurpost.com/two-beliefs-about-posts-measured/
- **If the goal is blog visits, what counts is clicks, not likes.** A post with fewer likes and more clicks is the better result. Source: Promptslove, same study.

## How to write

1. The first sentence says what happened to João or what he set out to do ("Li um artigo...", "Fui conferir...", "Desinstalei..." (I read an article..., I went to check..., I uninstalled...)), with the name of the tool or company in it. No question at the opening.
2. Then one or two concrete, true facts from the post, preferably the most surprising one the reader does not know (a number, a detail that goes against common sense).
3. Leave an open question in the reader's head without asking a rhetorical question. Say the answer exists and where it is ("No post tem cada mecanismo com a fonte" (the post has each mechanism with its source)), without giving away the whole verdict.
4. Everything the text promises has to be in the post. Check against the post's `.md` before delivering.
5. Link at the end. On X, if João wants, the link can go in the first reply, because posts with links tend to do worse there (observational data, not an X rule).
6. Forbidden: "você não vai acreditar", "ninguém fala sobre isso", "o segredo que...", "fio 🧵" (you won't believe it, nobody talks about this, the secret that..., thread), ALL CAPS, emoji bullets, stacked hashtags, asking for likes or shares, invented numbers, fake urgency.
7. The rules in `../../writing-rules/RULES.md` (for the language of the text) and the method in `voice.md` apply.

## Discord

- Limit of 2,000 characters per message without Nitro (from memory, not checked on 2026-11-26). The skill uses 500 to 1,000.
- Discord renders markdown: `**bold**`, `# title`, `## subtitle`, `- list`, `> quote`, `` `code` `` and `-# small text`. Use it sparingly, at most one bold title and one inline code when there is a command or a file.
- A bare link produces a card with the post's image and title. To remove the card, wrap the link in `< >`. For blog posts, keep the card, which shows the preview image.
- Post only in each server's promotion channel, and read the rules first.
