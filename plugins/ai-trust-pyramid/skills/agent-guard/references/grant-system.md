# Grant system

**When to read this.** A grant does not behave as expected (the human said yes and the guard still
denies, or an agent got through that should not), or you are choosing a window and phrases for a new
rule. It explains where permission comes from, how the transcript is read, and the traps found in review.

## Principle

Permission comes only from the human. Never from the agent, a plan, a tool result, a subagent or another
agent. The session transcript (JSONL, path given in the hook input as `transcript_path`) is the source of
truth, and the reader keeps only what a person did: typed messages and structured answers.

A grant is a triple: **source** (who and in what form), **window** (how long it lasts), **phrase**
(what words count).

```json
{ "window": "last-message", "source": "typed", "phrase": ["\\bpush\\b", "\\bsobe\\b.{0,40}\\b(?:remoto|github|origin)\\b"] }
{ "window": "ttl:2h", "source": "answer:table|schema|column=Approve as proposed" }
```

`grant` may be an object or a list; any satisfied alternative lifts the rule.

## What counts as a user entry (filtering)

Entries of type `user` become either a TYPED message or a structured ANSWER. Dropped entirely:

- `isSidechain` entries (a subagent's conversation: a subagent can never grant itself by quoting text),
  `isMeta`, `isCompactSummary`.
- Machine-written user-role messages, by prefix after cleaning: `<task-notification`, `[SYSTEM NOTIFICATION`,
  `<side-sessions-event`, `<ci-monitor-event`, `<local-command-`, `Caveat:`, `This session is being continued`.
  Add your harness's own with `ignoreUserMessagePrefixes` in the rules file.
- Any user entry that carries a tool result (`tool_result` block or `toolUseResult`): never a typed message,
  whatever words it contains (a web page that says "the user said push it" is just a tool result).

Cleaning of a typed message: remove `<system-reminder>...</system-reminder>` and
`<command-message>...</command-message>` blocks; turn `<command-name>` and `<command-args>` into plain text
so a slash command works as a grant phrase (`/push-and-watch all` contains "push"); an empty result means
"not a typed message".

Origin: after the first review, machine messages and slash commands were the two ways a grant was
wrongly present or wrongly absent (an agent granted by its own tooling; a human's `/push-and-watch` ignored).

## Structured answers

An answer is the `toolUseResult.answers` of a user entry whose `tool_result` belongs to an assistant
`tool_use` named `AskUserQuestion` (matched by id, main thread only). The shape is a map of question text to
answer value (a list of `{question, answer}` also works; a multi-select value is one answer per choice).
A source `answer:<question regex>=<exact value>` is satisfied when some answer has exactly that VALUE
(trimmed, case-sensitive) AND its QUESTION matches the regex (case-insensitive). Both halves matter:

- Value only: approval of "the plan for the docs" would unlock schema work (P69, found in review).
- A typed message that merely contains `Approve as proposed` is not an answer and fails.
- An answer entry whose tool id was not an AskUserQuestion call fails (a forged `toolUseResult`).

The regex is split from the value at the LAST `=`, so the regex itself may not contain `=`. Word the
question so the regex matches (the owner proposal template does this).

## Windows

- `last-message`: the latest typed message plus the answers given after it. It expires the moment the
  human types again. Use for dangerous or irreversible actions (push, discard, admin DB, branch, main-checkout edit).
- `session`: any typed message in the whole session. Use for routine actions the human asked for once
  (commit): one "commit this" covers the work stream. Whole-file read.
- `ttl:<n>m|h|d`: typed messages and answers whose timestamp is within the TTL (16 MB tail). An entry
  without a usable timestamp NEVER counts (no evidence of recency, no grant). Use for structured approvals
  (schema design, 2 hours).
- `none`: no grant exists; only an exemption or the human-only bypass lifts the rule.

Typed-source grants look at typed messages AND the answer values in the same window (the human's words).

### Progressive tail read

`last-message` reads the last 4 MB of the transcript; if no typed message is in it, 32 MB, then the whole
file. Origin: a long session lost the human's message beyond the first tail and every grant failed. The
window still expires at the latest typed message even if it is old.

## Negation

A phrase hit is ignored when a negation word appears within the 40 characters before it, followed by at
most two plain words with no sentence punctuation between: `nao`, `não`, `nunca`, `sem`, `nem`, `don't`, `dont`,
`do not`, `never`, `no`, `not`. So "do not commit", "nunca faça commit", "sem commit por enquanto" are not
consent; "no. commit now" and "don't stop, commit" are. A later un-negated hit still counts. Override the list
per grant with `negations` (a list of words). Negation awareness is always on: there is no switch, because the
consent-by-negation bug ("don't commit anything" read as a request) was real.

## Phrases are data, bilingual

Phrase lists are regex strings (flags `giu`). Ship both languages the humans use; the packs default to
English and Portuguese. To require two words together, use lookaheads in one regex:
`^(?=[\s\S]*\badmin\b)(?=[\s\S]*\b(?:db|database|prod)\b)`. Keep phrases specific: a grant phrase that
appears in ordinary conversation ("push" in "pushback") needs `\b`.

## Why a grant can never come from tool output

The agent controls what its tools print, what its subagents say, and what it writes to files. If any of that
could lift a rule, the agent could write the grant itself. Only a person's keystrokes and button clicks are
outside the agent's control, so only those are read, and they are read from the transcript the harness writes,
not from anything the agent hands the guard.

## Failure behavior

A missing, unreadable or unparsable transcript yields empty evidence, so grant-gated rules deny. A rule with
`window: "none"` denies unless exempt or bypassed. Tests build the pool directly (`ctx({ lastUserText, sessionTexts, answers })`
in `scripts/test/helpers.mjs`), and `transcript.test.mjs` builds synthetic JSONL for the reader itself.
