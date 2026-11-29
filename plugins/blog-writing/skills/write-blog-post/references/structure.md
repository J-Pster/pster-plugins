# Post structure

Adapted from the [Online Writing](https://github.com/DonHeidi/online-writing-skills) plugin by Sebastian Heitmann, which is in turn based on the book *The Art and Business of Online Writing* by Nicolas Cole. It was adjusted for João's blog, which is technical, educational and not a content-creator blog.

## Principles

- **Pace of revelation.** Every sentence has to move the reader forward. A sentence that repeats the previous one in other words goes, or merges into the one above. This matters more than any other rule here.
- **The reader is the protagonist.** João's experience is the proof and the context, and the post is about what the reader learns from it. Test: the space that talks about João can never exceed the space that talks about what serves the reader. "Eu usei X por 6 meses e aprendi Y" (I used X for 6 months and learned Y) is good. A whole section of "look what I did", with no lesson, is not.
- **Specific beats generic.** "20 comandos, 45 agentes" (20 commands, 45 agents) beats "um monte de comandos" (a bunch of commands). João's real example beats a hypothetical one. Do not generalize what he told concretely.
- **Explain without padding.** A new term gets one or two sentences of literal explanation, and the text moves on. No generic analogies (João hates them), only his own analogy, taken from a real experience.

## Post types

The type defines the shape of the post:

| Type | When | What it needs |
|---|---|---|
| Opinion | João defends a position | The position right in the opening, concrete proof and its limits |
| Practical guide | Teaching how to do something | Prerequisites, steps in order, commands and code, how to know it worked |
| Project report | Something he built or migrated | Problem, decisions and why, what went wrong, result with numbers |
| Curated list | Tools, resources, tips | Specific items, a short paragraph per item saying why it matters |
| Analysis | Explaining a concept or a change | How it was, what changed, what it means in practice |

A post can mix types. The post about Claude Code making workflows obsolete, for example, is opinion with parts of a report.

## Title

Write the title before the post. It is a promise, and the opening and the sections have to keep that promise.

The title has to state **the subject**, **who it is for** (sometimes already implied by the subject) and **the promise**: what the reader gains or finds out.

- It can create curiosity, but without hiding the subject and without exaggerating. Google asks for titles that describe the content and are not exaggerated or shocking (see `seo.md`).
- Numbers work when they are real: "Eu migrei do Cursor para o Claude Code e economizei $400" (I migrated from Cursor to Claude Code and saved $400).
- Remove empty words.
- Generate 3 to 5 options in different formats, which can be:
  - a direct statement;
  - a result with a number;
  - a question with an answer;
  - "X que eu aprendi com Y" (X I learned from Y).

  Recommend one and say why.

## Opening

The opening quickly answers three questions: what this post is about, whether it is for me and what I gain by reading it.

Formats:

- **1/3/1 (default).** One opening sentence, three sentences that clarify and give credibility (a number, a fact, João's experience) and one sentence that closes the idea and leads into the first section. It is the most versatile format.
- **1/5/1.** The same, with more room for context. Use it when the subject needs setup before the promise makes sense. Every extra sentence has to justify itself.
- **1/3/1 + list.** The last sentence of the opening becomes the title of a list with the post's points. Use it when the post has clearly separate points.
- **Two layers (1/3/1 + 1/3/1).** First what everyone thinks or how it was, then the turn. Works well in an opinion post that contradicts something, including an earlier post by João himself.

Do not open with a dictionary definition, with "Neste post vamos ver..." (In this post we will see...) or with a generic rhetorical question.

## Body sections

- Each section has a `##` that states its content. Someone who reads only the headings has to understand the post. "O que o Claude Code faz sozinho hoje" (What Claude Code does on its own today) is good. "A virada" (The turn) says nothing.
- Use a question heading when the section answers a question the reader would have ("O que é o harness?", What is the harness?). In that case, the first one or two sentences of the section already give the answer, and the detail comes after. This helps the reader who arrived from search and helps search engines quote the passage.
- **Vary the depth.** An important point can get the long format: opening, why it matters, example or story, what the reader did not know and the point's conclusion. A supporting point can be quick, with an opening, two sentences and why it matters. If every section has the same size and format, the post gets monotonous.
- **Alternate paragraph length.** Never three long paragraphs in a row. Paragraphs of 1 to 4 sentences. A short sentence after a long one.
- Between 2 and 5 sections is usually enough. More points means less room for each.

### Visual elements

- **Table** to compare data: before and after, tool A and B, old command and new command. Each cell holds only data (name, number, yes or no, one or two words). The why and the opinion stay in the surrounding text.
- **List** only when the items are truly parallel. Explanation flows better in prose.
- **Code block** for commands, configs and folder structures. Inline code for command, file and tool names.
- **Quote (`>`)** for a sentence by someone else or a real output.
- **Bold** only on the term the reader cannot miss, at most one or two per section.
- **Image or screenshot** when showing is clearer than describing. It needs alt text (see `seo.md`).

## Closing

The closing is optional and never repeats the post. Pick one:

- **Practical summary:** checklist, steps or the recommended setup. It is the best one after a post that taught something.
- **Strong opinion:** João's position stated one last time, with a new consequence.
- **Extend the last point:** if the last section is already the strongest, add one sentence and stop.
- **Hook for the next one:** what he will test or write next, if it is true.

The invitation to comment and the link to another post go at the end, short. The blog has comments through Giscus.

## Length

Write what is needed for the reader to leave knowing enough to act. An opinion post with context usually runs 800 to 1,500 words, and a full guide can go past 2,000. Do not stretch to hit a number: Google says it has no preferred length. If it goes far beyond that, check whether it is two posts.

## Diagnostic checklist

Run it before showing the draft. For each problem you find, fix it, citing the sentence or the section:

1. **Slow opening.** Does the promise take more than 5 sentences to appear?
2. **Title and opening do not match.** Does the opening deliver what the title promises?
3. **Identical sections.** Do they all have the same format and size? Vary them.
4. **Sentence that adds nothing.** Does any sentence repeat the previous one, or only announce what comes next? Cut it.
5. **Unexplained term.** Does any term an average dev does not know appear without explanation?
6. **Claim without proof.** Is any important claim missing an example, number or link?
7. **Too much "me".** Does the space about João exceed the space about what serves the reader?
8. **Monotonous rhythm.** Are there three long sentences or paragraphs in a row?
9. **Forced conclusion.** Does the closing repeat the post instead of delivering something?
10. **Weak middle.** In a long post, are the middle sections weaker than the first and the last?
