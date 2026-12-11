---
name: explain-from-base
description: Explains anything (a concept, a decision, a diff, a system, work the agent just did) starting from its foundation, so a person who does not know the base can follow it to the end. Why before how, no term used before it is defined, one concrete case from the person's own scenario, a fixed quick-reference summary and a short self-check. Use when the person says they did not understand, "explica simples", "explica pela base", "não entendi nada", "ELI5", "me ensina", "como isso funciona", "explain from scratch", "I need the foundation first", when they need to learn something before deciding, or when an earlier explanation was too dense or assumed knowledge they do not have. For a full multi-module course, use a course-creation skill instead.
---

# Explain from the base

The person accepts new knowledge only after understanding its source: why it exists and how it works.
A fact that arrives before its foundation is rejected, however correct. This skill is the order and the
writing rules that make an explanation land in one read.

Answer in the language the person is writing in.

## The four rules (not negotiable)

1. **The first thing explained is the deepest foundation the topic needs,** not the topic itself. If the
   topic is "mutation controls", the foundation is "what a test is and what it can and cannot tell you".
2. **Every step answers "why is it like this?" before "how is it done?".** Start from the problem that
   made the thing exist.
3. **Nothing is used before it was taught.** Every term is defined in the same sentence where it first
   appears, in plain words. If a step needs something from further ahead, explain it in one sentence
   right there.
4. **It ends in something concrete of theirs:** their project, their file, their decision. Never a
   generic example when a real one from the conversation exists.

Order of every explanation: **foundation (why) > mechanism (how it works) > tool or method (how it is
done) > application (what it means for them).**

## Before writing

1. **Find the gap.** What did the person not follow? Usually the earlier text assumed two or three
   concepts they never met. List those concepts; they are the real curriculum.
2. **Build the dependency chain backwards.** Start at the target idea and ask "what must be understood
   first for this to make sense?" until you reach something the person certainly knows from daily work.
   That is the starting point. Then reverse the list: that is the order of the explanation.
3. **Pick one running case** from their scenario (their login, their repo, their bug) and carry it
   through every step. One case all the way beats a new example per step.
4. **Cut what is not on the chain.** Names of tools, file paths, numbers and side findings that are not
   needed to understand the idea go to the end or out. Depth goes to what is dense; the obvious gets a line.

If the starting level is truly unclear and it changes the chain, ask ONE focused question in plain
text. Otherwise decide, say what you assumed, and go.

## Shape of the answer

1. **The question this answers**, in one line, in the person's own words.
2. **The steps of the chain**, each one a short titled block:
   - the problem or question of this step (why);
   - the idea in two to five sentences (mechanism);
   - the running case applied to it, with concrete names and numbers.
   Each step opens by linking to the one before ("since a test only proves what it checks, ...").
3. **Summary**, the part that gets reread, in this order, using only what was taught:
   - **In one sentence:** the central idea and its why.
   - **The logic in N steps:** 3 to 6 numbered steps of cause and consequence.
   - **Table**, only if things were compared or there are numbers to keep (`What | Value | Why it matters`).
   - **In practice, this means:** 3 to 5 bullets about their situation, including what to do next.
4. **Check yourself:** 2 to 4 "why" questions the person can answer in their head, with the answers
   right below, one line each. Skip for small explanations.

Length follows the chain: a short chain is a short answer. Never pad, never skip a logical step to
save space. If the chain is long (more than about seven steps), deliver the first part, say what comes
next, and continue only when the person confirms they followed it.

## Writing rules

- Straight to the point: no vague opening ("let's see..."), no moral at the end, no motivational line.
- Self-contained: everything needed to understand is on the page. Do not skip a logical step, and give
  the number, the name or the example when one exists.
- Tone of an experienced teacher talking to an intelligent adult. No slang, no emojis, no talking down.
- Short paragraphs. A table only for comparisons or numbers; reasoning stays in prose.
- Keep a consecrated technical term in its original language, with the plain explanation the first time.
  Use that same term every time afterwards; do not rotate synonyms.
- No analogy from another domain when the real mechanism can be shown directly on their case. An
  analogy is allowed only when the mechanism is truly invisible, and then the real mechanism follows it.
- No labels the person never saw (names you coined while working, internal ids, abbreviations). Say the
  longer thing the label stands for.
- Honest about limits: what is not confirmed is marked as not confirmed; what is not covered is said.

## Explaining work you just did

When the thing to explain is your own work (a change, a review, an investigation), the same chain
applies, and the facts of the work go last:

1. The problem the person had before the work, in their words.
2. The foundation ideas the solution rests on, in dependency order, each on the running case.
3. What was built, described by what it does for them, not by file names.
4. What it found, what it does not cover, and the decisions that are theirs.

Paths, commands and counts belong in step 3 or 4, never in the opening.

## Self-check before sending

1. Read only the first block: does it start at something the person already knows?
2. Search every technical term: is it defined at or before its first use?
3. Does each step say why before how, and link to the previous one?
4. Is there one running case from their scenario, in every step?
5. Does the summary contain nothing that the steps did not teach?
6. Reread for filler, repeated sentences and unexplained labels; cut or explain.
