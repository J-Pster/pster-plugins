---
name: email-bulletin
description: Draft release bulletin emails from a verified shipped-commit inventory, linted via writing-rules, for Gmail copy.
disable-model-invocation: true
---

# Email Bulletin (`/email-bulletin`)

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/email-bulletin`).

Writes the email that answers "what went to production?" for a co-founder or partner. The reader should finish it in about a minute on a phone, know everything that changed for users, and never find out later about something that shipped and was not in it.

A bulletin fails in two ways. It forgets something (the author lists three things from memory and nine more shipped), or it announces something that is not live. Both are solved before writing, with the inventory and the coverage check below. The writing rules come after.

## What the inventory is

`scripts/bulletin.mjs` (Node 20 or later, no dependencies, read-only) has two commands:

- `collect` lists every commit inside the range of each repo, parsed as a conventional commit (ticket ids and gitmoji stripped), grouped by `type(scope)`, with `chore`, `ci`, `test`, `docs`, `style`, `build` and `refactor` marked internal.
- `check` compares that inventory with `plan.json` (the bulletin topics and what is left out) and exits 3 while a shipped commit is in neither, or while a selector matches nothing. The bulletin is complete when shipped minus topics minus left out is empty.

Selectors are `<repo>:<what>`, with `*` for every repo: a sha prefix (`backend:8e8ca3f0`), a group (`mobile:feat(vendor)`), a whole type (`backend:security`) or `internal` (`*:internal`). The `internal` selector only ever matches internal commits, so a feature can never be swept out with the chores.

## Core Rules (Mandatory)

1. **Only what is live.** Take both ends of each range from deploy evidence, never from the branch tip or from memory: the commit of the previous successful deploy and the commit of the current one (pipeline execution, hosting job, store build or over-the-air update, release tag). A repo with no deploy in the period stays out. Work that is merged and not released (a mobile version waiting for a store build) goes in the bulletin only as "not out yet", if at all.
2. **Group by what the reader sees, never by repo or by commit.** One topic joins the backend, web and mobile commits of the same change. 3 to 7 topics, ordered by what matters most to this reader.
3. **Compress bulk work with its real number.** Fifty commits of one program become one topic with the count from `check` ("53 security fixes across auth, payments and vendors"), never "a lot" and never a rounded guess.
4. **A topic that already had its own email gets one sentence** that points to it. The bulletin does not repeat it.
5. **Say what was tested and how.** When the author tested part of the release hands-on and the rest only passed the automated suites, the bulletin says which is which. When something is broken or pending in production and the reader should know, it gets its own last topic (`**Still open**`). No such topic when there is nothing to report.
6. **Plain normal Gmail font.** Each topic is a bold line in the body font size (`**Vendor on mobile**`) followed by one short paragraph. Never oversized headings (`## `), divider lines (`---`), callout boxes or tables. A list only for data that is truly parallel (the bugs fixed, the screens changed), never for arguments.
7. **No greeting, no CTA, no sign-off.** The first line says what went live and when, and names the biggest item. The email ends after the last topic.
8. **Zero dev or tracker noise.** No ticket ids, commit hashes, branch names, file paths, pipeline names or table names unless the user asks. Translate every commit into what changed for a person ("a vendor can now rename a bid"), and leave out what no user will ever see by placing it in `left_out`.
9. **Length.** 150 to 300 words for a normal release, about 25 to 60 words per topic.

## Voice (Mandatory)

Follow `write-like-human`, `writing-rules/RULES.md` and `write-blog-post/references/structure.md` before rendering. First person as the author (`I shipped`, `I tested`), built from the author's own words and the real numbers of the inventory. Prose in short paragraphs, sentences of mixed length, parentheses for quick context. Hard bans: no em or en dashes, no semicolons, no colon inside a sentence (only on a standalone lead-in right before a list), no "it's not X, it's Y", no abstract triads, no trailing gerund or `, which` explainer, no hype words, no count announcement ("three things shipped").

Write in the language the reader needs (English for Kermit).

## Subject Format

`[BULLETIN] <the biggest item in plain words>`, for example `[BULLETIN] Vendor app matches the web`. Never include a date, a colon or a ticket id. For a reply in an existing thread leave `"subject": ""`.

## Workflow

1. **Scope.** Confirm the reader, the deploy or period, and the repos. Ask only for what is missing.
2. **Find the ranges.** For each repo get the previous and the current deployed commit from deploy evidence (rule 1).
3. **Collect.**
   ```bash
   node ${CLAUDE_SKILL_DIR}/scripts/bulletin.mjs collect \
     --repo <repo path>@<previous deployed sha>..<current deployed sha> [--repo ...] \
     --out <scratch>/bulletin/inventory.json
   ```
   Use `--since <date>` (and `--until`) only when the repo deploys every commit and no deploy evidence exists.
4. **Plan the topics.** Read the printed groups (open a commit when its subject does not say what changed for the user) and write `<scratch>/bulletin/plan.json`:
   ```json
   {
     "items": [{ "title": "Vendor on mobile", "covers": ["mobile:feat(vendor)", "backend:fix(bids)"] }],
     "left_out": [{ "reason": "internal work (CI, tests, seeds)", "covers": ["*:internal"] }]
   }
   ```
   Run `node ${CLAUDE_SKILL_DIR}/scripts/bulletin.mjs check <inventory.json> <plan.json>` until it prints `PASS`. Never silence an `UNCOVERED` line with a vague catch-all: either it belongs to a topic or it has a real reason to stay out.
5. **Show the plan before writing.** List the topic titles with their counts and everything left out, and ask the author, in plain text when the agent has no question tool, what to drop, merge or stress, which topics already had their own email, and what they tested hands-on. Their words about why something was done go into the email as they said them.
6. **Draft and lint.** Write `<scratch>/bulletin/body.txt` and a lint copy `lint.txt` (strip `**`, keep `- ` bullets), then loop until all three pass:
   ```bash
   node ~/.agents/skills/writing-rules/scripts/cli.ts <scratch>/bulletin/lint.txt
   python3 ~/.agents/skills/writing-rules/scripts/measure_voice.py <scratch>/bulletin/lint.txt
   node ~/.agents/skills/writing-rules/scripts/judge.ts <scratch>/bulletin/lint.txt
   ```
7. **Fact pass.** Read the body against the inventory one sentence at a time. Every claim maps to a shipped commit or to something the author said, every number equals the count `check` printed, and every "you can now" was confirmed in the code or the running product. Remove what does not pass.
8. **Render.** Write `<scratch>/bulletin/spec.json` (`subject`, `title`, `body_txt`, `out_dir`, optional `images`) and run:
   ```bash
   python3 ${CLAUDE_SKILL_DIR}/scripts/build-bulletin-email.py --spec <scratch>/bulletin/spec.json
   ```
9. **Deliver.** Inside Orca put the printed `::orca-visual{file="..." title="..."}` on its own line, outside any code block. Outside Orca give the clickable `file://` link to `email-draft.html`. Do not paste the body again in chat. Add one line with what could not be confirmed, if anything.

## Example shape

```text
Friday's release is live on the web, the API and the mobile app (3.1.3, no store update needed). The biggest piece is the vendor side of the app, and I sent that one separately.

**Security**

53 fixes went into the API, most of them in auth, payments and vendors. They close gaps we found in our own review, and the full test suite passed before the deploy.

**Fire test**

The board can now cancel a scheduled fire test from the Requests tab, and the building gets an automatic call about it.

**Still open**

The Dropbox export stays hidden until Dropbox approves our app. I asked them again on Friday.
```

The example shows the shape only. Every sentence of a real bulletin comes from that release's inventory and from the author.
