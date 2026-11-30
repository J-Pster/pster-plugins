# Rules and API of each platform

Research from 2026-11-29. [F] is a fact from official docs or data with a published method, [O] is opinion or a third-party number without a public method. The full distribution research lives in the blog repository (`.claude/pesquisas/distribuicao-de-posts.md`), when present.

## LinkedIn

- **A carousel is a PDF** uploaded as a document. [F] Up to 100 MB and 300 pages, all the same size, one document per post, and the file cannot be replaced after publishing (LinkedIn's document ads guide).
- **Link in the post.** [F] For a document (PDF carousel) post, a URL typed in the text had no measurable effect on reach: -1%, from MagicPost's matched within-creator study of 865,980 posts (2026-10-29), which matched on post type and on how promotional the post was. The big cost (-35%) comes from a preview card as the only visual, and a document post never shows one. Link in the first comment vs link in the post: -2%, no difference (1,824 creators who tried both). LinkedIn analytics do not count clicks on links in comments. These figures are correlation and count impressions, not clicks. The older pooled figure (-21% for a URL in the text, MagicPost 687k posts) mixed every format.
- [F] A pinned comment is rarely seen: only 12% of people who read the post see the link pinned in the comment (van der Blom, 2026-11-09). [O] van der Blom (Nov 2026): a pinned fact reaches 19% of a post's readers, a question 18%, a bare link 12%. A fact followed by a link was not measured. One self-repost ~6 h later: up to ~25% more reach, mostly new viewers; a second self-repost hurts. If João posts anything else on LinkedIn the same day, keep it 12 h or more away (84% vs 95% reach).
- **João's decision (2026-11-29, replaces the no-link decision of the same day):** the EN post URL, with `?utm_source=linkedin`, is the last line of the post text. The first comment keeps one extra fact plus the PT and ES links, and João pins it. Reason: the reach cost that justified hiding the link does not hold for document posts (MagicPost 2026-10-29: typed URL -1%, comment vs post -2%), while only 12% of readers ever see a link in the comment. The cta slide no longer says "link in the comments".
- Plain text, LinkedIn does not render markdown in posts. Zero hashtags: the topic words go in the text. [F] In 2026 data hashtags show no measurable benefit on LinkedIn: MagicPost within creator, 1 to 3 hashtags -5% (95% CI -14% to +5%, "no measurable effect"); NBK per 1,000 followers 1.01 without vs 0.94 with. Do not claim they hurt. No emoji bullets, no one-sentence paragraphs, no "What do you think?" at the end, and no ask for a comment, a repost or a DM (see "Social media" in `../../writing-rules/RULES.md` and the CTA evidence in `carousel.md`).
- **Single image vs document.** Under 5k followers an image post beats a document (AuthoredUp, see `carousel.md`). The document stays the default; the cover slide PNG is the optional single-image post, and `linkedin.md` records which format went out.
- [F] Posting hour moves final reach by about +/-2% (MagicPost, 2026-10). A median post has 8% of its final views at 1 h, 23% at 4 h and 72% at 3 days, so judge it at day 7.

## Instagram

- [F] Carousels of up to 20 slides since Aug 2024 (The Verge, 2024-08-08). The generator stops at 15.
- [F] **3:4.** The profile grid became 3:4 in Jan 2025. The 4:5 limit applies only to the Content Publishing API. The Instagram app keeps photos from 1.91:1 to 3:4 at full resolution (Help Center; Mosseri on Threads, 2025-05-29, posts and carousels), and João publishes manually, so the PT Instagram set is rendered at 1080x1440 (3:4, `"format": "3:4"` in `carousel-pt.json`) to fill the profile grid without cropping. The EN LinkedIn PDF stays 4:5. Older source on the API limit: postutils.com/guides/instagram-carousel-size (2026-11-16).
- [F] A published carousel can be reordered (since 2026-03-23, existing media only): use it to fix a wrong order instead of deleting and reposting.
- A link in the caption is not clickable, so the caption says "link na bio", and the bio link carries `?utm_source=instagram`.
- Alt text per slide goes in when publishing (the `## Alt text` block of `instagram.md`).
- **One-time profile check:** the account is professional, "appear in search engine results" is on (indexing allowed since 2025-07-10), and the name field reads like "João Pster | IA e programação", without stuffing. [O] On Google, profiles show up more often than posts (small sample: Visilay, 24 queries, Oct 2026). [F] Meta's IG Search page (2026-06-23) matches the query against the username and the profile name.
- Manual publishing through the app. The Instagram API requires a professional account and an app on Meta, not set up.

## TabNews

- Portuguese, a summary with real content, up to 20,000 characters per publication (told by João on 2026-11-26).
- [F] The terms forbid purely commercial posts, and the moderator asks to "entregar valor antes de pedir algo" (deliver value before asking for something). [F] The FAQ forbids republishing the same content, and a poorly rated post blocks new publications. Sources: tabnews.com.br/termos-de-uso, tabnews.com.br/faq.
- **Authentication:** the `session_id` cookie, stored in the environment variable `TABNEWS_SESSION_ID` (the value only). Never print the value. The session expires in 30 days. On a 401, ask João for a new token (DevTools, Application, Cookies, `session_id`, from a private window closed without logging out).
- **Test:** `curl -s -o /dev/null -w "%{http_code}" -H "Cookie: session_id=$TABNEWS_SESSION_ID" https://www.tabnews.com.br/api/v1/user` returns 200.
- **Check for duplicates:** `curl -s "https://www.tabnews.com.br/api/v1/contents/JoaoPster?per_page=100&strategy=new"` and look for an item with a null `parent_id` and a `source_url` equal to the post's PT URL. If it exists, do not publish again: tell João and show the URL `https://www.tabnews.com.br/JoaoPster/<slug>`.
- **Publish:** build the JSON with a script (Python or Node, never by pasting the text into the shell) with `{"title", "body", "status": "published", "source_url"}` and send it with `curl -s -X POST https://www.tabnews.com.br/api/v1/contents -H "Content-Type: application/json" -H "Cookie: session_id=$TABNEWS_SESSION_ID" --data @tabnews.json`. The response includes `owner_username` and `slug`, and the URL is `https://www.tabnews.com.br/<owner_username>/<slug>`.

## Dev.to

- The blog links in the closing lines of TabNews and Dev.to carry `?utm_source=tabnews` or `?utm_source=devto`. `source_url` and `canonical_url` stay clean URLs.
- English, the full post with `canonical_url` pointing to the blog's EN URL. [F] The Forem API accepts `canonical_url` (developers.forem.com/api/v1). [F] The DEV team asks people not to post a "lead-in" with "read more here": it is not forbidden, but it gets little promotion (dev.to/francoscarpa, answer from the Senior Community Manager, 2020-11-22).
- **Authentication:** the Dev.to API key in the environment variable `DEVTO_API_KEY`, sent in the `api-key` header, together with `Accept: application/vnd.forem.api-v1+json`. Never print the value. If the variable does not exist, stop before publishing and ask João to create the key at dev.to/settings/extensions and save it as the user environment variable `DEVTO_API_KEY` (the session has to be restarted to see it). Account: @jpster.
- **Check for duplicates:** `GET https://dev.to/api/articles/me/all?per_page=1000` with the key, and look for a `canonical_url` equal to the post's EN URL. If it exists, do not publish again. To update an already published post, `PUT https://dev.to/api/articles/<id>` (the URL slug does not change after publishing).
- **Publish:** build the JSON with a script, `{"article": {"title", "body_markdown", "published": true, "description", "tags", "canonical_url", "main_image"}}`, and send it with `curl -s -X POST https://dev.to/api/articles -H "api-key: $DEVTO_API_KEY" -H "Accept: application/vnd.forem.api-v1+json" -H "Content-Type: application/json" --data @devto.json`. The response includes `url`. `tags` has at most 4, lowercase, letters and numbers only. `main_image` is `https://joaopster.com/og/en/<slug>.png`.

## X, Bluesky and Threads

- [F] Bluesky: 300 graphemes per post. [F] X: 280 characters without a subscription, each URL counts as 23. Threads: 500. Sources: postgp.com (2026-11-11), postmesh.app (2026-10-31). X and Bluesky share one 280-character text (counting the full link); Threads gets its own.
- [F] Threads sends almost no clicks (Chartbeat: under 0.1% of referrals, 2025), so the goal there is reach and followers. [F] Meta's Threads ranking uses reply and reply-to-reply activity over the last 1 and 6 hours (transparency page, 2025-03-07), so João replies to replies in the first hours.
- [F] Bluesky: never attach a slide image, because a post has one embed and an image replaces the link card that brings the click. In the official Bluesky app a URL counts as its shortened form (host + 13 path characters + "...", about 29 graphemes; social-app `url-helpers.ts` `toShortUrl`), so the shared text always fits. Optionally add 1 or 2 topic hashtags that dev feeds match (#webdev, #programming, #indietech).
- [F] X says it does not penalize links (Nikita Bier, TechCrunch, 2026-04-22; on 2026-07-28: "you do not need to put the links in replies anymore"), and the official xai-org/x-algorithm README ranks on predicted link clicks. The link goes on the last line of the post, never in a reply. X ranks only posts younger than 48 hours (README, 2026-10-26), so judge an X post by its link clicks in the first 48 hours (read the t.co referrer).
- Manual publishing. The X API is pay per use and the Bluesky one is not set up.

## Discord

- Portuguese, 500 to 1,000 characters (the limit is 2,000 without Nitro). A bare link on the last line produces the card with the post's preview image, and it carries `?utm_source=discord`. Post only in each server's promotion channel, after reading the rules.
