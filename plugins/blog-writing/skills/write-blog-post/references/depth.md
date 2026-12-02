# Depth

João's correction (2026-12-01): the posts read shallow, with two examples where the subject holds ten. Depth here means the post carries information the reader did not have, from three places at once: what João lived (the interview), what he measured (his own numbers), and what others measured (studies, official docs, engineering posts with data). A post with only the first reads like an opinion, a post with only the last reads like a summary.

Second correction (2026-12-02): the next version had 21 links and 2,641 words, with three to five studies per section, and João said nobody would read it. Depth is density, not length. The research pass collects many sources so the post can pick the best one per point, not so the post can carry all of them.

Every source below was opened and checked in December 2026 by a research pass with a separate verifier.

## Why

- Google's helpful-content self-assessment opens with "Does the content provide original information, reporting, research, or analysis?" and its rater attributes say "Attribution or giving credit to other sources doesn't replace the need for original effort" ([Google Search Central](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)).
- Experience became the extra E of E-E-A-T on 2022-12-15: "actual use of a product, having actually visited a place" ([Google Search Central Blog](https://developers.google.com/search/blog/2022/12/google-raters-guidelines-e-e-a-t)).
- Google's information gain patent scores a document by the information it adds "beyond information contained in documents that were previously viewed by the user" (US20200349181A1, granted 2022 as US11354342B2, [Google Patents](https://patents.google.com/patent/US20200349181A1/en)).
- In GEO (Aggarwal et al., KDD 2024, 10K queries), adding quotations raised a source's visibility in generative engine answers from 19.3 to 27.2, statistics to 25.2 and cited sources to 24.6, while keyword stuffing fell to 17.7 ([arXiv 2311.09735](https://arxiv.org/abs/2311.09735)).
- Stanford's web credibility guidelines (Fogg, 2002, over 4,500 people) put "make it easy to verify" first: cite and link sources, "Even if people don't follow these links, you've shown confidence in your material" ([Stanford](https://credibility.stanford.edu/guidelines/index.html)).
- Writers whose posts people call deep work this way: Dan Luu filmed keypress-to-screen latency with a 240 fps camera and rounded to 10 ms instead of guessing ([danluu.com](https://danluu.com/input-lag/)), Julia Evans turns confusion into specific questions and answers them with experiments ([jvns.ca](https://jvns.ca/blog/learn-how-things-work/)) and says plainly what she does not know ([jvns.ca](https://jvns.ca/blog/2017/03/20/blogging-principles/)), and Simon Willison adds something beyond the source in every post, with quotes and code linked at a commit ([simonwillison.net](https://simonwillison.net/2024/Dec/22/link-blog/)).

## Rules

1. **Research before the interview.** After defining the thesis, run an external research pass (subagents, or a workflow when João asks for one) for each claim the post will make: studies, official docs and engineering posts with numbers. Each finding comes with the number, a short verbatim quote and the URL, and a second agent re-opens every URL and marks it confirmed, corrected, refuted or unreachable. Only confirmed or corrected findings go into the post, with the corrected value.
2. **Every `##` section carries outside evidence.** At least one external fact with a number, linked to the primary source (the paper, the official doc, the company's own engineering post), next to João's own case. A section with only João's opinion, or only someone else's data, is missing half.
3. **Interpret every source.** After a cited number, one sentence of what it means for João's case or where it stops applying. A list of citations is not analysis (Google: attribution does not replace original effort).
4. **João's own numbers count as data.** Counts from his repository, measurements he ran, before and after. Say how each was measured.
5. **Name the limits of each source.** Sample size, the year, the model it tested, vendor-published figures. A 2021 study of GPT-3 says little about 2026 models unless the post says why it still holds.
6. **One counterexample or limit per post.** Where the claim fails, the study that points the other way, what the method cannot catch.
7. **No padding.** No invented statistics, no number the research did not open. Length comes only from added evidence (GEO: keyword stuffing scored below the baseline).
8. **Primary over secondary.** At most one secondary summary per post. A blog that summarizes a paper is a pointer to the paper, not the source.
9. **Density, not length.** At most two outside sources per section: the one that carries the point and, when needed, the one that limits it. A third goes to "ideas left out", however good it is.
10. **One sentence per source.** The source, the one number that carries the point and what it means for João's case. Sample size, model names, a second or third number from the same paper only stay when they change what the reader concludes (e.g. the sample is tiny, or the model is from 2023).
11. **The research is bigger than the post.** Keep the full research in the scratchpad and the "ideas left out" list. A good post here uses 8 to 12 sources out of the dozens found and lands near the length of João's other posts (about 1,500 to 2,000 words in Portuguese), so the depth pass replaces weak sentences with evidence instead of adding paragraphs.

## Check before showing João

- Count the external sources: a normal post has 8 to 12 distinct ones, every section has one or two, and none has three.
- Compare the word count with the draft before the depth pass and with João's other posts. If the post grew more than about a third, cut sources until it does not.
- For each number in the post, point at the line of the research pass that confirmed it.
- For each section, name the point it has that the top results for its search do not (information gain).
