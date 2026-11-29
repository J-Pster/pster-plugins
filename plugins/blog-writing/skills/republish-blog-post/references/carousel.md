# LinkedIn and Instagram carousel

The carousel is the main piece of the republication. It has to look good, but before that it has to be useful: someone who will never open the blog comes away knowing something they did not know, and someone who liked it has a concrete reason to go read the full post, save it or repost it.

One set of slides comes out as two spec files (JSON), with the same design:

- `carousel-en.json`, in English, becomes the LinkedIn PDF (`carousel-en.pdf`).
- `carousel-pt.json`, in Portuguese, becomes the Instagram PNGs (`carousel-pt/01.png` onward).

The generator is `npm run carousel -- republish/<slug>/carousel-<lang>.json`, at the root of the repository (`scripts/carousel/`). It draws with the same stack and the same design as the site's preview images (Satori + sharp, tokens from `DESIGN.md`), at 1080x1350 (4:5), and writes next to the spec the PNGs, the PDF (each page at 2x) and a `carousel-<lang>-preview.png` with all slides side by side.

## What the research says (2026-11-29)

[F] is data with a published method or an official source, [O] is the opinion of people who work with this. Almost all carousel data is observational (correlation, not cause) and comes from tool vendors, so read it as a hint.

### What makes a slide teach

- [F] **A visual that explains beats text alone, a visual that decorates gets in the way.** Words with an explanatory graphic beat words alone in 11 of 11 of Mayer's experiments (median d 1.39). The "seductive detail", the interesting but irrelevant decoration, makes learning worse (g = -0.16 across 50 studies, 2026). NN/g eyetracking: people look at images that carry information and ignore decorative ones. That is why the carousel uses no decorative illustration, no decorative icon and no stock image. It uses diagrams, comparisons, charts, code and screenshots. Sources: Mayer, Multimedia Learning; link.springer.com/article/10.1007/s10648-025-10099-z (Mar 2026); nngroup.com/articles/photos-as-web-content (revised Aug 2026).
- [F] **AI-generated images cost credibility** (score 3.53 against 4.20 out of 5, n = 161). No AI illustration. Source: doi.org/10.3390/jimaging11070227 (Jul 2025).
- [F] **Real screenshots.** In the study of 513 LinkedIn carousels, 21% of the top ones had a slide with a screenshot, against 8% of the rest. Tables and generic charts showed up more in the worst ones, so use a chart only when the number is the point of the slide. Source: postinstantly.com/guides/linkedin-carousel-examples (2026-11-23).
- [O] **The fastest-growing tech creators live on diagrams.** ByteByteGo (Alex Xu, 1M on LinkedIn, 583k on Instagram) makes one diagram per concept, white background, boxes and arrows that never cross, flow in one direction only, and grew through people forwarding the diagrams. His biggest posts are numbered reference lists. Sources: magicpost.in (2026-06-04), quidproquo.cc (2026-08-26).

### Cover and slide 2

- [F] **Cover with a statement, a face and a visual.** Across the 513 carousels, the top ones had more photos of a person (64% against 39%) and more covers with a title and an illustration (19% against 11%), and fewer title-only covers (20% against 31%). A cover phrased as a question almost never made the top (1% against 7%). Source: postinstantly (2026-11-23).
- [F] **6 to 10 words on the cover, a number helps, all caps and questions hurt.** Covers of 6 to 10 words reached 2x the creator's own average in 25.6% of cases, against 20.4% with 1 to 5 words. A number on the cover: 24.6% against 21.4%. Source: topcarousels.com/blog/instagram-carousel-study (Oct 2026).
- [F] **Instagram shows the carousel again starting from slide 2** to people who did not swipe (the "second chance", as Mosseri put it). Slide 2 is a second cover and has to work on its own, never "neste post vamos ver" (in this post we will see). Source: clicky.co.uk/blog/instagram-carousels-reach-mosseri (Nov 2026).
- [F] On LinkedIn, before someone swipes, only the first page shows, together with the document title.

### Length and completion

- [F] **Completion matters on LinkedIn.** Only 9% of 6 to 10 page documents are read to the end (against 58% of 2 to 3 page ones), and an average completion below ~35% can cost up to 80% of visibility. At the same time, 6 to 10 page documents reach 27% more than those of up to 5. Source: van der Blom's Nov 2026 report, summarized at pettauer.net (2026-11-17).
- [F] **8 to 12 slides.** On LinkedIn, 8 to 10 was the most common length among the best and 2 to 4 the worst (postinstantly). On Instagram, for accounts under 10k followers, 11 to 20 slides gave a 23.5% chance of beating 2x the median, against 18% for 2 to 4 (eden.so, Aug 2026, 655k carousels). The middle ground is 8 to 12: deliver the best early and cut every slide that repeats.
- [F] **Words per slide did not change the result** (31 at the top against 34 for the rest), but one idea per slide did. [O] 15 to 40 words per slide, and if it does not fit, split the slide instead of shrinking the font.

### Saves, reposts and the last slide

- [F] **Documents are the most saved format on LinkedIn** (2.6x their share of posts) and carousels are the most saved on Instagram (median of 37 saves, against 10 for an image). Saving and clicking on a carousel weigh more than liking. That is why the second-to-last slide is a summary worth keeping. Sources: authoredup.com (2026-11-05), socialinsider.io (May 2026).
- [F] **CTA on the last slide:** asking for a repost (12% against 5%), a follow (17% against 11%) and a save (7% against 4%) showed up more among the best (postinstantly). But LinkedIn has been demoting "engagement bait" since Mar 2026, and Instagram removes from recommendations any post that asks for comments or tags. So the ask is to save, follow or repost, never "comente SIM" (comment YES) or "marque alguém" (tag someone). Sources: news.linkedin.com/2026/ImprovingTheFeed (2026-03-12), fastclips.app (Oct 2026).
- [F] **On Instagram, sends per reach is the signal that brings in the most new people** (Mosseri, Oct 2026). A slide someone sends to a colleague (a flow, a comparison, a checklist) is worth more than a pretty slide.

### Small accounts and AI-written text

- [F] **Under 5k followers, image posts do better than documents on LinkedIn.** With fewer than 1k, documents sit at 0.86x the profile median, and only pull ahead above 20k. Source: authoredup.com/blog/best-performing-content-on-linkedin (2026-11-05). The carousel is still the format, but João needs to know this when measuring.
- [F] **Posts written 100% by AI lost 25 to 35% of reach, and posts without concrete detail or lived experience lost 28%.** Posts with both gained 14%. Source: pettauer.net (2026-11-17). The carousel carries João's numbers and stories, not generic sentences.

## Script

8 to 12 slides:

1. **Cover (`cover`).** A statement of 6 to 10 words, the thesis or the strongest fact in the post, preferably with a number. Never a question, never all caps, never clickbait. The `kicker` is the post type ("My opinion", "Guia prático", "Relato"). The `subtitle` says in one sentence what the reader takes away by swiping through the slides. João's photo goes in automatically, with name and role. It is the only slide with the blue gradient.
2. **Second cover.** Slide 2 has to stand on its own, because Instagram shows it first to people who did not swipe. Use the post's central contrast in a `compare` (with concrete labels taken from the post, never "mito" and "fato" (myth and fact)) or the strongest data point in a `stat` or `bars`. No "neste post" (in this post) and no introduction.
3. **The middle: one idea per slide, and a visual whenever the content is visual.** Follow the order of the post's sections and pick the type by what the idea is:
   - process, cause and effect, how something happens: `flow`
   - before and after, or A against B, when the post has both concrete sides: `compare`
   - numbers comparable to each other: `bars`
   - a shocking number: `stat` (it is the dark slide, at most two per carousel)
   - a command or config the reader would copy: `code`
   - a real screenshot of what the post shows (terminal, dashboard, result): `image`
   - parallel items: `list`
   - an idea that needs explaining: `point`
   - a strong sentence from João himself: `quote`

   At least half of the middle should be visual (`flow`, `compare`, `bars`, `stat`, `code`, `image`). A carousel of only `point` and `list` is text on slides, and that is what looks nice but does not teach.
4. **Summary (`summary`).** The second-to-last slide gathers what to do with this in 3 to 5 checked items. It is the slide people save.
5. **Call to action (`cta`).** A title saying the full post is on the blog, and a `body` saying what extra is there (the sources, the whole story, the code), where the link is ("link in the comments" on LinkedIn, "link na bio" on Instagram) and a single ask to save or follow. The `button` is always `joaopster.com`.

Every number, name and quote on the slides comes from the post. No new fact in the carousel. A number in `stat` and `bars` needs the source the post cites, in the `source` field.

## Writing the slides

- **Voice comes before format.** Write each slide with the method in `voice.md`: mine the fact from the post in first person and write it with the field's technical term, never a paraphrase or a figure of speech ("infraestrutura escalável e manutenível" (scalable, maintainable infrastructure), not "uma infra que não cai" (an infra that does not fall over)). Vague sentences, impersonal label titles, two clipped sentences with a period, and a "myth versus fact" column are what make the carousel look AI-made.
- A slide is text to glance at, not to read. The title is a statement that already delivers the idea ("1 in 10 Lovable apps was exposing user data", not "Security"), the body has at most three short sentences, a number instead of an adjective.
- `**highlight**` marks the number or phrase the reader has to take from the slide, with a background in the topic color. At most one per slide, and never the whole title.
- The PT version is not a literal translation of the EN one. Adapt it to João's spoken Portuguese, keeping the same slides and the same numbers.
- The fonts only draw Latin characters. Emoji, arrows (→), math symbols and the em dash make the generator fail on purpose, with the field and the character in the error.

## The spec

```json
{
  "lang": "en",
  "topic": "ai",
  "slides": [
    { "kind": "cover", "kicker": "My opinion", "title": "...", "subtitle": "..." },
    { "kind": "compare", "title": "...", "left": { "label": "Myth", "items": ["..."] }, "right": { "label": "Fact", "items": ["..."] } },
    { "kind": "flow", "title": "...", "steps": [{ "label": "...", "detail": "..." }], "caption": "..." },
    { "kind": "bars", "title": "...", "bars": [{ "label": "...", "value": 1645, "display": "1,645" }], "highlight": "<label of one bar>", "source": "..." },
    { "kind": "stat", "value": "66%", "label": "...", "body": "...", "source": "..." },
    { "kind": "code", "title": "...", "code": "line 1\nline 2", "caption": "..." },
    { "kind": "image", "title": "...", "src": "terminal.png", "caption": "..." },
    { "kind": "point", "title": "...", "body": "... **the key number** ..." },
    { "kind": "list", "title": "...", "items": ["...", "..."] },
    { "kind": "quote", "quote": "...", "attribution": "João Pster" },
    { "kind": "summary", "title": "...", "items": ["...", "...", "..."] },
    { "kind": "cta", "title": "...", "body": "...", "button": "joaopster.com" }
  ]
}
```

`topic` is the post's main topic (the first frontmatter tag that is not `opinion`), and its color becomes the carousel's accent. The `src` of `image` is relative to the spec: copy the screenshot into `republish/<slug>/` (from `src/assets/blog/` if the post has an image, or ask João). Limits are in visible characters (the `**` does not count) and the generator checks them before drawing. They were measured with every field at its maximum, so whatever passes validation fits on the slide. `**` only works in title, body, items and caption; in kicker, label, value, display, source, attribution and button it is rejected:

| Type | Fields and limits |
|---|---|
| `cover` | kicker 32, title 80, subtitle 150 |
| `compare` | title 70, label 20, 1 to 3 items of 50 per side |
| `flow` | title 56, 2 to 4 steps (label 36, detail 46), caption 80 |
| `bars` | title 70, 2 to 4 bars (label 34, display 10, value > 0), highlight, source 80 |
| `stat` | value 9, label 70, body 180, source 80 |
| `code` | title 70, code up to 10 lines of 38, caption 70 |
| `image` | title 70, src (.png, .jpg, .webp), caption 140 |
| `point` | title 70, body 330 |
| `list` | title 70, 2 to 5 items of 70 |
| `quote` | quote 230, attribution 60 |
| `summary` | title 70, 3 to 5 items of 55 |
| `cta` | title 70, body 170, button 28 |

The first slide is always `cover`, the last is always `cta`, and there is no other slide of either kind.

## Check before delivering

1. Run the generator for both specs and fix any validation error by rewriting the text (never by removing content that changes the meaning).
2. Open `carousel-<lang>-preview.png` with Read and check the whole set: the cover reads as a thumbnail, slide 2 works on its own, at least half of the middle is visual, the rhythm alternates, no slide is too empty or too crowded.
3. Open at full size the slides that looked cramped or had an ugly line break (a single word alone on the last line of the title) and rewrite them to break better.
4. Read the slides in sequence as someone who has not read the post: does each one teach something on its own? If one only bridges to the next, cut it.
