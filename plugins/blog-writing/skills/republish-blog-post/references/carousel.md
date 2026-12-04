# LinkedIn and Instagram carousel

The carousel is the main piece of the republication. It has to look good, but before that it has to be useful: someone who will never open the blog comes away knowing something they did not know, and someone who liked it has a concrete reason to go read the full post, save it or repost it.

Each post gets two decks, published on both channels: deck N is `carousel-en[-N].json` for LinkedIn and `carousel-pt[-N].json` for Instagram, with the same slides, the PT translated from the EN (João's decision of 2026-12-02). The two decks cover different parts of the post, never the same deck twice. Four JSON specs:

- `carousel-en.json` and `carousel-en-2.json`, in English, become the LinkedIn PDFs (`carousel-en.pdf`, `carousel-en-2.pdf`).
- `carousel-pt.json` and `carousel-pt-2.json`, in Portuguese, at the default 4:5 and with at most 10 slides each (if the EN deck has more, cut a middle slide from the PT one, never the cover or the cta), become the Instagram PNGs (`carousel-pt/01.png` onward and `carousel-pt-2/01.png` onward), which Buffer publishes through the Instagram API (it refuses 3:4 and more than 10 images, see `platforms.md`).

The generator is `npm run carousel -- republish/<slug>/carousel-<lang>.json`, at the root of the repository (`scripts/carousel/`). It draws with the same stack and the same design as the site's preview images (Satori + sharp, tokens from `DESIGN.md`), at 1080x1350 (4:5) by default or 1080x1440 (3:4) when the spec says `"format": "3:4"`, and writes next to the spec the PNGs in a folder named like the spec, the PDF (each page at 2x) and a `<name>-preview.png` with all slides side by side (`<name>` is the spec file name without `.json`, so `carousel-en-2.json` gives `carousel-en-2.pdf`).

## What the research says (2026-11-29)

[F] is data with a published method or an official source, [O] is the opinion of people who work with this. Almost all carousel data is observational (correlation, not cause) and comes from tool vendors, so read it as a hint.

### What makes a slide teach

- [F] **A visual that explains beats text alone, a visual that decorates gets in the way.** Words with an explanatory graphic beat words alone in 11 of 11 of Mayer's experiments (median d 1.39). The "seductive detail", the interesting but irrelevant decoration, makes learning worse (g = -0.16 across 50 studies, 2026). NN/g eyetracking: people look at images that carry information and ignore decorative ones. That is why the carousel uses no decorative illustration, no decorative icon and no stock image. It uses diagrams, comparisons, charts, code and screenshots. Sources: Mayer, Multimedia Learning; link.springer.com/article/10.1007/s10648-025-10099-z (Mar 2026); nngroup.com/articles/photos-as-web-content (revised Aug 2026).
- [F] **AI-generated images cost credibility** (score 3.53 against 4.20 out of 5, n = 161). No AI illustration. Source: doi.org/10.3390/jimaging11070227 (Jul 2025).
- [F] **Real screenshots.** In the study of 513 LinkedIn carousels, 21% of the top ones had a slide with a screenshot, against 8% of the rest. Tables and generic charts showed up more in the worst ones, so use a chart only when the number is the point of the slide. Source: postinstantly.com/guides/linkedin-carousel-examples (2026-11-23). [O] A short label or highlight box on the key line of a real screenshot helps (van der Blom, early signal, single-image infographics).
- [F] **Third-party content needs João's take.** Since 2026-04-30, Instagram's originality rule covers photos and carousels. An account whose posts in the last 30 days are mostly other people's content loses recommendations to non-followers (reach to followers is unaffected). A border, watermark, caption or credit does not make a repost original; content "wholly created" or reflecting "your unique perspective" does. When a slide shows third-party content (someone else's post, tweet or chart), its title or caption carries João's own context or verdict, never a bare screenshot with a credit. Source: creators.instagram.com/blog/rewarding-original-creators-on-instagram.
- [O] **The fastest-growing tech creators live on diagrams.** ByteByteGo (Alex Xu, 1M on LinkedIn, 583k on Instagram) makes one diagram per concept, white background, boxes and arrows that never cross, flow in one direction only, and grew through people forwarding the diagrams. His biggest posts are numbered reference lists. Sources: magicpost.in (2026-06-04), quidproquo.cc (2026-08-26).

### Cover and slide 2

- [F] **Cover with a statement, a face and a visual.** Across the 513 carousels, the top ones had more photos of a person (64% against 39%) and more covers with a title and an illustration (19% against 11%), and fewer title-only covers (20% against 31%). A cover phrased as a question almost never made the top (1% against 7%). Source: postinstantly (2026-11-23).
- [F] **6 to 10 words on the cover, a number helps (written as a digit), all caps and questions hurt.** Covers of 6 to 10 words reached 2x the creator's own average in 25.6% of cases, against 20.4% with 1 to 5 words. A number on the cover: 24.6% against 21.4%. Source: topcarousels.com/blog/instagram-carousel-study (Oct 2026).
- [F] **Instagram shows the carousel again starting from slide 2** to people who did not swipe (the "second chance", as Mosseri put it). Slide 2 is a second cover and has to work on its own, never "neste post vamos ver" (in this post we will see). Source: clicky.co.uk/blog/instagram-carousels-reach-mosseri (Nov 2026).
- [F] On LinkedIn, before someone swipes, only the first page shows, together with the document title.

### Length and completion

- [F] **Completion matters on LinkedIn.** Only 9% of 6 to 10 page documents are read to the end (against 58% of 2 to 3 page ones), and an average completion below ~35% can cost up to 80% of visibility. At the same time, 6 to 10 page documents reach 27% more than those of up to 5. Source: van der Blom's Nov 2026 report, summarized at pettauer.net (2026-11-17).
- [F] **Completion is an official ranking input on Instagram too.** Meta's Instagram Feed ranking page (updated 2026-06-29) predicts "how likely you are to swipe through the whole carousel" from swipes to the next card, how many cards were viewed and how many cards the carousel has. It also uses how much text is overlaid on a photo for time spent. The page does not say which way card count pushes, so keep 8 to 12 slides and cut repeats. Source: transparency.meta.com/features/explaining-ranking/ig-feed.
- [F] **8 to 12 slides.** On LinkedIn, 8 to 10 was the most common length among the best and 2 to 4 the worst (postinstantly). On Instagram, for accounts under 10k followers, 11 to 20 slides gave a 23.5% chance of beating 2x the median, against 18% for 2 to 4 (eden.so, Aug 2026, 655k carousels). The middle ground is 8 to 12: deliver the best early and cut every slide that repeats. [F] MagicPost (67,765 PDF carousels, June 2026, raw medians of likes, effort-confounded): under 5k followers, 9 to 12 slides had 16 median likes vs 13 for 2 to 8. Likes only, not reach.
- [F] **Words per slide did not change the result** (31 at the top against 34 for the rest), but one idea per slide did. [O] 15 to 40 words per slide, and if it does not fit, split the slide instead of shrinking the font.

### Saves, reposts and the last slide

- [F] **Documents are the most saved format on LinkedIn** (2.6x their share of posts) and carousels are the most saved on Instagram (median of 37 saves, against 10 for an image). [F] AuthoredUp (66,373 posts, same-creator comparison, about Oct/Nov 2026): a document gets about 1.6x the saves of that creator's image posts (not split by account size; see the small-account bullets below). Saving and clicking on a carousel weigh more than liking. That is why the second-to-last slide is a summary worth keeping. Sources: authoredup.com (2026-11-05), socialinsider.io (May 2026).
- [F] **CTA on the last slide.** postinstantly found asks for repost (12% vs 5%), follow (17% vs 11%) and save (7% vs 4%) more often among the top carousels. LinkedIn has since started penalizing asks. In MagicPost's same-author data (687k posts), from the week of 2026-07-27: "Comment KEYWORD" went from +9% to -52% impressions (60 of 79 creators dropped), other comment or repost requests from -2% to -19%, and "DM me" from -16% to -26%. On LinkedIn the cta slide therefore never asks for a comment, a repost or a DM. It has at most one save or follow ask, or none. Save asks were never measured, so treat them as untested, not safe. On Instagram the save ask stays: in Metricool data (24.4M posts, 2026-06-16, correlational, no method or account-size split), asking for saves went with +92% saves and asking for likes with -4.9% likes. Never "comente SIM" or "marque alguém". The lint (`platform-engagement-ask`) rejects these asks. Sources: magicpost.in/studies/linkedin-comment-bait (2026-09-30), magicpost.in/studies/linkedin-algorithm-changes, metricool.com/instagram-trends.
- [F] **On Instagram, sends per reach is the signal that brings in the most new people** (Mosseri, Oct 2026). A slide someone sends to a colleague (a flow, a comparison, a checklist) is worth more than a pretty slide. Write that slide with a named recipient in mind ("quem revisa PR", "quem lidera time pequeno"). Since April 2026, per-post Insights show share rate: compare carousels by share rate, not likes. It counts every kind of share, so it stands in for DM sends rather than measuring them. Judgment, not data: the same slide-worth-sending rule helps the LinkedIn document.

### Small accounts and AI-written text

- [F] **LinkedIn, under 5k followers, image posts beat documents.** AuthoredUp (3M+ personal-profile posts, Mar 2025 to Feb 2026, updated 2026-11-18): under 1k, image 1.10x vs document 0.86x of the band median; 1k to 5k, 1.06x vs 0.94x; parity at 5k to 20k. Its advice below 5k: "post the same content as an image and a longer caption". [O] van der Blom (40k+ carousels): carousel reach -40% and engagement -30% in 2026. MagicPost: the carousel's lead over photos shrank from +21% to +9% in mid-March 2026, but it is still a lead.
- **Single-image option (dropped, 2026-12-02).** It used to be the cover slide PNG posted by hand instead of the document, chosen in a `## Formato` block of `linkedin.md`. The site's build only automates document carousels, so the skill no longer asks for the choice: LinkedIn always gets the PDF. The AuthoredUp data above is why it was considered; a text post (`## Texto 1`, `## Texto 2` in `linkedin.md`) is now the non-document piece.
- [F] **Instagram, under 10k followers, carousels have the lowest reach per follower.** Fanpage Karma (3M+ posts, Jan to Apr 2026, medians): Reels 4.9%, images 3.5%, carousels 2.6%, and Reels reach about 3x more non-followers. The carousel stays the format for saves and depth, so judge it by saves per reach and shares per reach, not raw reach. Optional and untested: when a post deserves non-follower reach, a Reel made from the slides can go out as a Trial Reel. Trial mode exists only for Reels (Kontentino 2026-10-05); Mosseri said in Aug 2026 that trial carousels "really should" exist, with no timeline.
- [F] **LinkedIn limits the distribution of "AI slop"**, which it defines as low-effort, likely AI-generated content that may sound polished but lacks a clear point of view. Flagged posts stay visible to direct connections but are not pushed wider. LinkedIn's own early tests claim about 94% accuracy, with no false-positive rate published. Since the "Seems Like AI Slop" button launched in Aug 2026, slop views are down 40%. Sources: news.linkedin.com/2026/how-linkedin-is-tackling-ai-slop (2026-09-15), news.linkedin.com/2026/keeping-conversations-real-on-linkedin. [F] pettauer (2026-11-17): posts without concrete detail or lived experience lost 28% of reach. The cover, slide 2 and the LinkedIn post text each carry one detail only João could know (his number, his incident, his decision) and a clear stance. After publishing, if Post analytics shows the AI-slop feedback tip (it appears only after enough member reports), log it in `.claude/voice/feedback/linkedin.md` (tag `geral`).

## Script

8 to 12 slides:

1. **Cover (`cover`).** The `title` is the post's own title, as published in that language (João's decision of 2026-11-30; it overrides the 6-to-10-word guidance above when they differ). The `subtitle` is the post's `description` from the frontmatter, shortened to fit if needed, never a new sentence written from scratch (a made-up one, like a stacked résumé of numbers ending in "O que o prompt não te dá", read as AI copy to him). The `kicker` is the post type ("My opinion", "Guia prático", "Relato"); João finds it too big on the cover, with no decision yet, so check `feedback/carousel.md` before using it. João's photo goes in automatically, with name and role. It is the only slide with the blue gradient.
2. **Second cover.** Slide 2 has to stand on its own, because Instagram shows it first to people who did not swipe. Use the post's central contrast in a `compare` (with concrete labels taken from the post, never "mito" and "fato" (myth and fact); a mirrored pair reads best, like "O que a IA te dá" / "O que ela não dá", with 4 items a side rather than 3) or the strongest data point in a `stat` or `bars`. No "neste post" (in this post) and no introduction.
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
4. **Bridge to the blog (second-to-last slide, `point` or `summary`).** A carousel must converge to the blog (João's decision of 2026-12-04): do not close every loop on the slides and leave the reader with no reason to click. Deliver real value in the middle slides (the problem, the core shift, the strongest data), then use the second-to-last slide to open an earned curiosity gap that points naturally to the post (for example the next problem the post solves, the implementation or numbers left out of the deck, or the open-source code/studies on the blog), never clickbait and never an agenda list ("In the post you'll see X, Y, Z"). Use `summary` only when a saveable reference fits without giving away the whole post.
5. **Call to action (`cta`).** Only the title and the button (João's decision of 2026-11-30): "Acesse meu blog e leia o post completo" in PT, "Read the full post on my blog" in EN. No `body`: a list of what the post has (sources, CVE, the whole story) is the "texto aleatório" he cut. Where the link is and the save ask go in the caption, never on the slide; never ask to comment, repost, tag or DM. The `button` is always `joaopster.com`.

Every number, name and quote on the slides comes from the post. The carousel never shows a topic or category badge (João's decision of 2026-11-30; the generator no longer draws it). No new fact in the carousel. A number in `stat` and `bars` needs the source the post cites, in the `source` field.

## Writing the slides

João's rules for slide text (2026-11-30 and 2026-12-01; the cases behind each are in the project's `.claude/voice/feedback/carousel.md`):

- **The carousel is not the post.** A sentence that works in the post ("O Firestore é NoSQL, e nosso dado relacional quebrou nele") looks AI-made on a slide. On the slide, explain the concept to the reader (what NoSQL is, how it differs from SQL) instead of retelling João's episode.
- **Never mix a research fact and João's opinion or experience in the same slide text.** A slide with a fact (a study, a CVE, a survey) has only the fact; his experience goes on its own slide or in a caption.
- **Titles in João's spoken words** (catalog rule `natural-title`): "O que eu estudaria se estivesse começando hoje", not "Começando hoje, eu estudaria coisa de sênior desde cedo". When the slide is a data point, the title is the data point as a claim ("Quem deixa a IA escrever tem cerca de 17% menos compreensão do código"), kept exact to the source.
- **Give the number that matters, without a denominator that weakens it.** "170 apps do Lovable vazaram dados com RLS mal configurada", not "170 de 1.645 apps".
- **Give the reader a beat before the impact.** "Os dados vazados foram e-mail, telefone..." instead of "Vazou e-mail, telefone...": a bit of context first, so the reader understands before getting scared.
- **Leave the implicit implicit.** Do not add a sentence that repeats what the source line or the previous sentence already makes obvious.
- **An enumeration is only an enumeration.** In a `list` of parallel items ("dev bom faz código bom", "dev ruim faz código ruim"), every item has the same shape; an argument or a personal case does not go in the middle.

- **Voice comes before format.** Write each slide with the method in `voice.md`: mine the fact from the post (on a slide, the concept the reader learns, not João's episode; see the rules above) and write it with the field's technical term, never a paraphrase or a figure of speech ("infraestrutura escalável e manutenível" (scalable, maintainable infrastructure), not "uma infra que não cai" (an infra that does not fall over)). Vague sentences, impersonal label titles, two clipped sentences with a period, and a "myth versus fact" column are what make the carousel look AI-made.
- When the post has a figure, write it as a digit ("3 bugs", "1 em cada 10") on the cover, slide titles and the first lines of short posts, never spelled out ("três") or vague ("vários", "a maioria"). [F] Sci Rep 2026-10-31 (doi 10.1038/s41598-026-77133-0): a numeral lifted headline CTR 3.6% across 7,371 Washington Post tests and 5.2% at Upworthy, and a preregistered experiment found numerals beat both vague labels and written-out numbers.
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
    { "kind": "compare", "title": "...", "left": { "label": "Before the hook", "items": ["..."] }, "right": { "label": "After the hook", "items": ["..."] } },
    { "kind": "flow", "title": "...", "steps": [{ "label": "...", "detail": "..." }], "caption": "..." },
    { "kind": "bars", "title": "...", "bars": [{ "label": "...", "value": 1645, "display": "1,645" }], "highlight": "<label of one bar>", "source": "..." },
    { "kind": "stat", "value": "66%", "label": "...", "body": "...", "source": "..." },
    { "kind": "code", "title": "...", "code": "line 1\nline 2", "caption": "..." },
    { "kind": "image", "title": "...", "src": "terminal.png", "caption": "..." },
    { "kind": "point", "title": "...", "body": "... **the key number** ..." },
    { "kind": "list", "title": "...", "items": ["...", "..."] },
    { "kind": "quote", "quote": "...", "attribution": "João Pster" },
    { "kind": "summary", "title": "...", "items": ["...", "...", "..."] },
    { "kind": "cta", "title": "...", "button": "joaopster.com" }
  ]
}
```

`format` is `'4:5'` (the default, used by both decks) or `'3:4'` (kept for an Instagram set posted by hand in the app; the API refuses it). `topic` is the post's main topic (the first frontmatter tag that is not `opinion`), and its color becomes the carousel's accent. The `src` of `image` is relative to the spec: copy the screenshot into `republish/<slug>/` (from `src/assets/blog/` if the post has an image, or ask João). Limits are in visible characters (the `**` does not count) and the generator checks them before drawing. They were measured with every field at its maximum, so whatever passes validation fits on the slide. They are the same at 4:5 and 3:4. `**` only works in title, body, items and caption; in kicker, label, value, display, source, attribution and button it is rejected:

| Type | Fields and limits |
|---|---|
| spec (top level) | `format`: `'4:5'` (default, 1080x1350) or `'3:4'` (1080x1440); the field limits below are the same in both |
| `cover` | kicker 32, title 64, subtitle 150 |
| `compare` | title 70, label 16, 1 to 4 items of 50 per side |
| `flow` | title 56, 2 to 4 steps (label 36, detail 46), caption 80 |
| `bars` | title 70, 2 to 4 bars (label 34, display 10, value > 0), highlight, source 50 |
| `stat` | value 9, label 70, body 180, source 50 |
| `code` | title 70, code up to 10 lines of 38, caption 70 |
| `image` | title 70, src (.png, .jpg, .webp), caption 140 |
| `point` | title 70, body 330 |
| `list` | title 70, 2 to 5 items of 70 |
| `quote` | quote 230, attribution 60 |
| `summary` | title 70, 3 to 5 items of 55 |
| `cta` | title 70, body 170 (optional, and João wants it left out), button 28 |

The first slide is always `cover`, the last is always `cta`, and there is no other slide of either kind.

## Check before delivering

1. Run the generator for both specs and fix any validation error by rewriting the text (never by removing content that changes the meaning).
2. Open `carousel-<lang>-preview.png` with Read and check the whole set: the cover reads as a thumbnail, slide 2 works on its own, at least half of the middle is visual, the rhythm alternates, no slide is too empty or too crowded.
3. Open at full size the slides that looked cramped or had an ugly line break (a single word alone on the last line of the title) and rewrite them to break better.
4. Read the slides in sequence as someone who has not read the post: does each one teach something on its own? If one only bridges to the next, cut it.
5. Run the `humanizer` pass of SKILL.md step 8 (the plugin is installed on João's machine) on every slide text, not only the lint: João saw the texts as AI-written when only the lint had run ("parece que você nem rodou o Humanizer").
