# Interview and Voice Guide

Read this reference before Step 3 (Interview) and Step 5 (Write) of `write-blog-post`.

## Step 3 - Interviewing Joao Before Writing

After Joao explains the subject and asks for the post, do not write the draft yet. First interview him to get what only he knows, because that is what makes a post read as written by a person and not by AI, and no style rule makes up for its absence.

There is no limit on questions or rounds. Ask as many things as you want, in as many rounds as you need, until you judge you have enough material. Each round can dig into what he answered in the previous one (a number that stayed vague, a decision with no reason, a half-told story). The questions can be answered by voice too. Stop when every section of the outline has something only Joao knows, and tell him the interview is over.

**The questions are decided per post, never taken from a fixed list (Joao, 2026-12-02).** Before the first round, read the thesis, the post type, the outline and what he already told you, and work out what is missing from this post: which claim has no proof, which section has no detail only he has, which decision has no reason, which number stayed vague. Ask only about that. A post about a tool he dropped needs the reason and the date, a tutorial needs what broke on the way, an opinion needs the case that made him think it, and a post where nothing went wrong must not be asked "what bothers you". Never run through the same set of questions as in the last post, and skip every topic of the list below that this post does not call for. The list is a menu of what can be missing, not a checklist, and each question should be one that only makes sense for this post.

What can be missing from his material:

- **The moment.** When it happened, the first time he saw it work or fail, what task he was doing.
- **His numbers.** How long it took, how much it cost, how many agents, how much RAM, how many months of use, and if there is no number, why.
- **Decisions.** When he switched tools or uninstalled something, and what made him decide.
- **What went wrong or what bothers him.** The cost, the limit, the problem nobody talks about.
- **Opinion and doubt.** What he thinks and what he cannot explain.
- **Proof for general claims.** If the post says "most", "everyone" or "always", where he gets that, and whether there is a concrete case (including from earlier blog posts).
- **Image.** Whether he has a real screenshot or diagram for the post.
- **Dead ends.** What he tried first and dropped, the alternative he rejected and why, and the order in which he found things out. The real order of discovery reads human, a clean straight line reads generated.

Use the answers in his own words whenever you can, without polishing. What he says he does not know goes into the text as doubt, it does not disappear. Only skip the interview if Joao explicitly asks to write without it, and even then say at the end which details were missing.

## Step 5 - Writing and Voice Rules

Structure summary:

- **Title** that is descriptive, with the subject and the promise, without exaggeration.
- **Opening** that says in a few sentences what the post is about, who it is for and what the reader gains. Never open by saying the post was written with AI (Joao, 2026-12-01: the reader reads "I used AI to write this" and leaves). If the post uses that as an argument, it goes further down, where it supports a point (for example, next to the part about using AI to learn instead of to do).
- **Context and terms.** Write for one reader, a dev who does not know this subject. A term central to the argument gets a short explanation in parentheses the first time it appears, and the text keeps going. A term that is not central gets none, and neither does what every dev knows (git, API, deploy). This is how Joao explains, and the judge checks it (`calibrated-context`).
- **Sections** with headings that say the content, each with concrete examples, and varied rhythm between them.
- **Limits.** When it fits, what still does not work or what Joao still does on the side. Honesty builds credibility.
- **Practical closing:** what the reader does with this.

### Voice

The goal is that nobody notices the text went through AI. People who read Dev.to, TabNews and LinkedIn use LLMs every day, and that reader recognizes the set of signals (in an ACL 2025 study, five such readers got 1 of 300 articles wrong). Write following the `writing-rules` catalog (`RULES.md`) from the start, do not leave it for the review to fix. The ones that weigh most in a post are first person, conversational grammar, fewer periods and more commas (in Portuguese no period in the middle of a paragraph: each paragraph is one long sentence chained with commas, a little loose on grammar, never a string of one-sentence paragraphs, and the lint rule `mid-paragraph-period` blocks the period), and the concrete detail only Joao has in every paragraph (date, version, how long it took, what went wrong). Without that detail, no style rule saves the text.

### Where the Voice Comes From

Never take voice from the published posts: they were drafted with AI, and reading them for rhythm teaches the model its own habits back. Read them only for facts and links. The voice comes from Joao himself, in this order:

1. **His own words.** Sentences he wrote or said in the material and the interview go into the post as he said them, fixing only transcription errors. Build the sections around them, so the model joins and orders more than it writes. Review passes may fix a typo or a lint error in them and list every change, but they do not rephrase them.
2. **`.claude/voice/profile.md`**, the habits he confirmed.
3. **`.claude/voice/samples/`**: 3 to 5 samples in the language of the post, picked for range of kind (opinion, tutorial, incident, short note), never because they share the topic. Match them more closely than any description. Never copy a phrase from them.
4. **`.claude/voice/feedback/blog-post.md`**, read whole, plus the `geral` entries of the other files in `feedback/` and the conflicts table of `feedback/README.md`: what he changed in earlier drafts, as before/after examples. His request wins over a rule in conflict on this surface.

Describe the voice to yourself in positive terms with those examples before drafting, and leave the bans to the lint and the judge. When `samples/` has no samples yet, or the project has no `.claude/voice/`, draft from what exists and `RULES.md`, and say so in the line about what you could not confirm.
