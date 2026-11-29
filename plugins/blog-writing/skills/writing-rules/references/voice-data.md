# Voice data: how the skills learn João's voice

`../RULES.md` says what bad text looks like. It does not show how João writes. For that the skills use voice data that lives in the blog project, not in this plugin, because it is personal and grows with every post:

```
.claude/voice/
  profile.md       habits João confirmed, one per line, each with a real sentence when there is one
  samples/         text João wrote WITHOUT AI, one file per sample
  corrections.md   every sentence João rewrote in a draft, as a before/after pair
```

## Why not the published posts

The published posts were drafted with AI. Reading them "to pick up the rhythm" teaches the model its own habits back, so they are never a voice reference. Read them only for facts: what an earlier post said, which posts link to which, what the series covers.

The research behind this (details in `research.md`):

- Wang et al. (EMNLP Findings 2025, 400+ authors): giving the model five samples of the author raised blog attribution from about 18% to about 40%. Picking the samples by topic similarity instead of stylistic range cut that gain in half. Two to ten samples changed little.
- Same study: seeding the draft with the author's own opening was the biggest gain in reading as human (measured by a detector, not by people).
- Shan, Lee and Hao (2026): text an AI edits from a human original keeps much less of the AI's stylometric footprint than text the AI generates.
- Every.to and Byline style-guide practice: adjectives like "direct, technical" do not change model behavior. Real sentences and before/after pairs do.

## profile.md

Habits, not adjectives. Each line is something a reader could check, ideally with a real sentence of João's under it. A habit enters only when João confirmed it (in an interview, or by correcting a draft), and the date goes next to it.

## samples/

Only text João wrote without AI: a paragraph written by hand, a verbatim transcript of him explaining something, a chat message, a pre-2023 post. One file per sample, 150 to 300 words, with a short header:

```
---
lang: pt
kind: opinion | tutorial | incident | short-note | social
source: written by hand on 2026-12-03, no AI
---
```

Mix kinds. A sample that went through AI, even a light "fix the grammar", does not belong here.

How the skills use them, when the folder has samples:

1. Pick 3 to 5 samples in the language of the text, chosen for **range of kind**, never because they share the new post's topic.
2. Put them in the drafting prompt as examples to match ("match the examples more closely than the descriptions"), after the profile.
3. Never copy a phrase from a sample into the post. They show rhythm, openings, how João gives context, not content.

Files other than `README.md` are samples. When there are none, draft from the profile and `RULES.md` only, and tell João once, at the end, that the draft had no voice samples. When the project has no `.claude/voice/` at all, use `RULES.md` only, say so the same way, and do not create the folder unasked.

## corrections.md

During iteration, every sentence João rewrites, rejects or asks to change becomes a row:

```
| date | where | AI version | João's version | why (his words, or one line) |
```

The skills read the last 20 rows before drafting, as before/after examples. When the same kind of correction shows up three times, propose a catalog rule from it (see "Create a rule from a correction" in `../SKILL.md`), with João's pair as the bad and good example.

## Text João wrote himself

When João hands over sentences he wrote (in the material, in an answer, in a correction), they stay as he wrote them. Review passes may fix a typo or a lint error in them and must list every change for João. They do not rephrase them.
