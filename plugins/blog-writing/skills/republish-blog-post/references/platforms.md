# Rules and API of each platform

Research from 2026-11-29. [F] is a fact from official docs or data with a published method, [O] is opinion or a third-party number without a public method. The full distribution research lives in the blog repository (`.claude/pesquisas/distribuicao-de-posts.md`), when present.

## LinkedIn

- **A carousel is a PDF** uploaded as a document. [F] Up to 100 MB and 300 pages, all the same size, one document per post, and the file cannot be replaced after publishing (LinkedIn's document ads guide).
- **Link in the post.** [F] LinkedIn has never published a penalty for links. [F] In the MagicPost study (687k posts, comparing each post with its own author, since May 2026), a URL in the text did -21%, a preview card -19% and "link in the comments" -16%, so hiding the link in the comment barely recovers reach. [O] van der Blom puts it at -18.8% for a link in the post and says not to put it in the comment. Sources: boykli.com/blog/linkedin-external-links-in-comments (2026-10-27), forbes.com (2026-11-26).
- [F] A pinned comment is rarely seen: only 12% of people who read the post see the link pinned in the comment (van der Blom, 2026-11-09). So the link in the comment serves people who have already decided to go to the blog, and the text and the last slide need to give them that reason.
- **João's decision (2026-11-29):** the post carries no link. The text says the full post is on the blog and that the link is in the first comment, and João posts the link as a comment right after publishing. Anyone who does not want to open the comment finds the blog through the profile.
- Plain text, LinkedIn does not render markdown in posts. No stacked hashtags, no emoji bullets, no one-sentence paragraphs, no "What do you think?" at the end (see "Social media" in `../../writing-rules/RULES.md`).

## Instagram

- [F] Carousels of up to 20 slides since Aug 2024 (The Verge, 2024-08-08). The generator stops at 15.
- [F] The profile grid became 3:4 in Jan 2025, but the publishing API only accepts 4:5 to 1.91:1, and 4:5 (1080x1350) loses about 34 px on each side in the grid. That is why the carousel is 4:5 with wide margins. Source: postutils.com/guides/instagram-carousel-size (2026-11-16).
- A link in the caption is not clickable, so the caption says "link na bio".
- Manual publishing through the app. The Instagram API requires a professional account and an app on Meta, not set up.

## TabNews

- Portuguese, a summary with real content, up to 20,000 characters per publication (told by João on 2026-11-26).
- [F] The terms forbid purely commercial posts, and the moderator asks to "entregar valor antes de pedir algo" (deliver value before asking for something). [F] The FAQ forbids republishing the same content, and a poorly rated post blocks new publications. Sources: tabnews.com.br/termos-de-uso, tabnews.com.br/faq.
- **Authentication:** the `session_id` cookie, stored in the environment variable `TABNEWS_SESSION_ID` (the value only). Never print the value. The session expires in 30 days. On a 401, ask João for a new token (DevTools, Application, Cookies, `session_id`, from a private window closed without logging out).
- **Test:** `curl -s -o /dev/null -w "%{http_code}" -H "Cookie: session_id=$TABNEWS_SESSION_ID" https://www.tabnews.com.br/api/v1/user` returns 200.
- **Check for duplicates:** `curl -s "https://www.tabnews.com.br/api/v1/contents/JoaoPster?per_page=100&strategy=new"` and look for an item with a null `parent_id` and a `source_url` equal to the post's PT URL. If it exists, do not publish again: tell João and show the URL `https://www.tabnews.com.br/JoaoPster/<slug>`.
- **Publish:** build the JSON with a script (Python or Node, never by pasting the text into the shell) with `{"title", "body", "status": "published", "source_url"}` and send it with `curl -s -X POST https://www.tabnews.com.br/api/v1/contents -H "Content-Type: application/json" -H "Cookie: session_id=$TABNEWS_SESSION_ID" --data @tabnews.json`. The response includes `owner_username` and `slug`, and the URL is `https://www.tabnews.com.br/<owner_username>/<slug>`.

## Dev.to

- English, the full post with `canonical_url` pointing to the blog's EN URL. [F] The Forem API accepts `canonical_url` (developers.forem.com/api/v1). [F] The DEV team asks people not to post a "lead-in" with "read more here": it is not forbidden, but it gets little promotion (dev.to/francoscarpa, answer from the Senior Community Manager, 2020-11-22).
- **Authentication:** the Dev.to API key in the environment variable `DEVTO_API_KEY`, sent in the `api-key` header, together with `Accept: application/vnd.forem.api-v1+json`. Never print the value. If the variable does not exist, stop before publishing and ask João to create the key at dev.to/settings/extensions and save it as the user environment variable `DEVTO_API_KEY` (the session has to be restarted to see it). Account: @jpster.
- **Check for duplicates:** `GET https://dev.to/api/articles/me/all?per_page=1000` with the key, and look for a `canonical_url` equal to the post's EN URL. If it exists, do not publish again. To update an already published post, `PUT https://dev.to/api/articles/<id>` (the URL slug does not change after publishing).
- **Publish:** build the JSON with a script, `{"article": {"title", "body_markdown", "published": true, "description", "tags", "canonical_url", "main_image"}}`, and send it with `curl -s -X POST https://dev.to/api/articles -H "api-key: $DEVTO_API_KEY" -H "Accept: application/vnd.forem.api-v1+json" -H "Content-Type: application/json" --data @devto.json`. The response includes `url`. `tags` has at most 4, lowercase, letters and numbers only. `main_image` is `https://joaopster.com/og/en/<slug>.png`.

## X, Bluesky and Threads

- [F] Bluesky: 300 graphemes per post. [F] X: 280 characters without a subscription, each URL counts as 23. Threads: 500. The skill uses 280 counting the full link, and one text works for all three. Sources: postgp.com (2026-11-11), postmesh.app (2026-10-31).
- [F] X says it does not penalize links (Nikita Bier, TechCrunch, 2026-04-22), but [O] Buffer and Nieman Lab still measure less engagement on posts with links. The link goes in the post anyway, because the goal is the click.
- Manual publishing. The X API is pay per use and the Bluesky one is not set up.

## Discord

- Portuguese, 500 to 1,000 characters (the limit is 2,000 without Nitro). A bare link on the last line produces the card with the post's preview image. Post only in each server's promotion channel, after reading the rules.
