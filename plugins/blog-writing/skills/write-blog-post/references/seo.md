# SEO for the posts

This reference uses Google Search Central's official documentation, checked in November 2026. When a recommendation comes from another source, it is marked.

- [Creating helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)
- [SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide)
- [Title links](https://developers.google.com/search/docs/appearance/title-link)
- [Snippets and meta description](https://developers.google.com/search/docs/appearance/snippet)
- [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features)

## The principle

Google prioritizes content made for people, not to manipulate ranking. SEO, for Google, is helping search engines understand content that is already good. This also holds for AI Overviews and AI Mode: Google says there is no special optimization or special schema to appear in them, and the same fundamentals apply.

For this blog, that means: what weighs most is the post being useful and showing **first-hand experience**. Google explicitly asks whether the content shows the experience of someone who actually used the product or service. João uses the tools he writes about. Make that clear in the text, with what he used, for how long, the real numbers and what went wrong.

## Post checklist

### Content

- [ ] Brings original information or analysis, not a summary of what others already said.
- [ ] Has visible first-hand experience: "eu usei" (I used), "no meu setup" (in my setup), real numbers.
- [ ] Covers the subject enough that the reader does not need to search again elsewhere.
- [ ] Important claims link to the source: official doc, repository, post.
- [ ] No factual errors that are easy to check. Check command names, versions and dates.
- [ ] No spelling mistakes.

### Title (`title`)

The frontmatter title becomes the page's `<title>`, the `og:title` and the `h1`. It is used as is, without the site name.

- [ ] Describes the content and is concise. Google cuts the title in the result based on screen width, so the subject comes first.
- [ ] Contains the term a person would search for, written naturally, only once. Repeating keywords in the title looks like spam to Google.
- [ ] Is not exaggerated or shocking.
- [ ] Is unique: no other post has a similar title.
- [ ] Is in the same language as the text. The EN title goes in English and the ES one in Spanish, otherwise Google may replace the title with other text from the page.

### Description (`description`)

Becomes the `meta description`, the `og:description` and the summary in the blog listing.

- [ ] Summarizes that specific page's post in 1 to 2 sentences. It is not a slogan or a keyword list.
- [ ] Says what the reader finds and why to read it, with a concrete detail (a number, a tool).
- [ ] Put the most important part first: Google cuts the snippet based on screen width. As a reference that is not from Google, about 150 to 160 characters usually show in full.
- [ ] Is unique per post and per language.

Google sometimes builds the snippet from a passage of the text itself instead of using the description. So the first paragraph also needs to summarize the post well.

### URL (slug)

- [ ] Has words that state the subject, separated by hyphens. Google shows parts of the URL as a breadcrumb and recommends useful words, not identifiers.
- [ ] Is short and has no accents.
- [ ] Never change the slug of a published post: it changes the URL and breaks the links that already point to it.

### Structure

- [ ] A single main heading. The layout already renders the `title` as `h1`, so the post text starts at the `##` headings. Do not use `#` in the body.
- [ ] The `##` headings describe the content and follow the hierarchy (`###` only inside `##`).
- [ ] The main term appears naturally in the first paragraph and in at least one `##`.
- [ ] Sections that answer a question start with the answer, in 1 to 2 sentences that make sense read alone. This comes from industry "GEO" guides (optimization for AI search engines), not from Google, but it is good writing anyway: the reader who arrived from search finds the answer fast.
- [ ] Tables and lists for comparisons and steps. They are easy to read and to extract.

### Links

- [ ] **Internal links:** when it makes sense, link 1 to 3 posts from the blog itself. Google discovers pages mainly through links and recommends content that is easy to find through internal links.
- [ ] **External links** to the sources: official docs, repositories, the original Reddit post.
- [ ] **Descriptive link text:** "o [post sobre migrar do Cursor](/blog/migrei-cursor-para-claude-code/)" (the post about migrating from Cursor), not "clique [aqui](...)" (click here).
- [ ] Internal link in the right language: `/blog/...` (EN), `/pt/blog/...` or `/es/blog/...`.

### Images (when there are any)

- [ ] Live in `src/assets/` and are imported, never in `public/`, per the repository convention.
- [ ] Have alt text that describes the image: `![Saída do /workflow lançando 3 subagentes](...)` (output of /workflow launching 3 subagents).
- [ ] Show something real, like a screenshot or a diagram, not decoration.

### Dates

- [ ] `pubDate` is the real publication date.
- [ ] `updatedDate` only goes in when the content really changed. The site sends that date as `dateModified` in the schema. Google cites changing the date without changing the content as a warning sign.

### What not to do

- Write to hit a word count. Google says it has no preferred length.
- Repeat the keyword to "optimize".
- Write about a topic only because it is trending, with nothing to add.
- Promise an answer that does not exist, like an unconfirmed release date.
- Add FAQ schema. The link to Google's FAQPage documentation now redirects to the updates page. Industry guides say the FAQ rich result was discontinued in 2026, but I did not confirm that in the official source. A questions section only goes in if it helps the reader, not for SEO.
- Create files "for AI" (like `llms.txt`) or special markup. Google says it is not needed.

## Translations (EN and ES)

- Translate the meaning, not word for word. Title and description have to sound natural in each language.
- Think about search in each language: in English people search "Claude Code workflow", and in Spanish it may be another term. Use the term people use in that language, without inventing search volume.
- Keep the slug the same in all three. That is how the site links the versions through hreflang.
- Internal links point to the version in the same language.

## What the site already does on its own (do not redo it in the post)

Checked in the code in November 2026:

- `<link rel="canonical">`, `hreflang` (pt-BR, en, es, x-default), Open Graph and Twitter card, in `src/components/BaseHead.astro`.
- `BlogPosting` schema with `headline`, `description`, `datePublished`, `dateModified` (from `updatedDate`), `inLanguage` and author, in `src/layouts/BlogPost.astro`. There are also `Person` and `WebSite` across the whole site.
- Automatic sitemap (`@astrojs/sitemap`) and RSS at `/rss.xml`, the latter with the PT posts only.
- `robots` with `index, follow, max-image-preview:large`.

Known gaps that depend on code changes (tell João, do not solve them inside the post):

- The frontmatter `heroImage` is not used anywhere. The share image (`og:image`) is always the site's generic image.
- The `<title>` is only the post title, without the site name.
