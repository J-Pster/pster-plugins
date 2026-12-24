# Rule extraction

**When to read this.** You are enumerating the prose sources of a repository and splitting them into atomic rules, and you want the list of places rules hide plus the splitting conventions.

## Where prose hides

Agents and humans read rules from many places. List every one in the report, with the commit date, because stale sources are findings too.

| Location | Notes |
|---|---|
| `CLAUDE.md` at every level | repo root, each package folder, user-level and local variants. Nested files load when the agent works in that folder |
| `AGENTS.md` | same rules for other agents; check whether it duplicates `CLAUDE.md` |
| `.claude/rules/*.md` | path-scoped rules: look for `paths:` frontmatter, the rule applies only to those globs |
| `.cursor/rules/**`, `.cursorrules` | `.mdc` files with globs and an always-apply flag |
| Copilot instructions, PR template, `CONTRIBUTING.md` | human-facing rules that agents also read |
| `docs/**`, ADRs, design documents, runbooks | decisions written as "we always..." |
| Skills and slash commands under `.claude/` | procedures that embed rules |
| Wiki, tickets, review comments | the source of most corrections; sample the recent ones |
| The agent memory store | notes, gotchas, "rules" pages. Often contradict the files |
| Code comments saying "never", "do not", "must" | rules living next to the code they protect |
| Lint-disable comments with a reason | each one names a rule somebody fought: a rule to keep, narrow or retire |
| Hook and CI messages | text that explains why a check exists is a rule statement |

`inventory-prose.mjs` covers the file-based sources in this table. The memory store, wiki and tickets must be read by the auditor through their own tools.

## Atomizing

- **One verifiable claim per row.** "Controllers are thin and never touch the database" is two rows. "Use X, never Y" is two rows: one positive, one negative, and the negative is usually the checkable one.
- **Split every "and" and every comma-joined list** unless the items are enforced by the same single check.
- **Keep scope with the rule.** "In production code only" and "except in migrations" are part of the claim. A path-scoped rule file carries its `paths:` globs into the row.
- **Reasons are not rules.** "Because the gateway authorizer rejects it first" explains; it does not get its own row. Keep the reason in the `Rule` cell if it helps classification.
- **Conditional rules** ("when X, do Y") stay one row; name the trigger in the cell.

## Imperative markers

The script flags lines containing these words (case-insensitive, whole words, fenced code skipped). They are a heuristic, never a judgment.

- English: `never`, `always`, `must`, `must not`, `do not`, `don't`, `forbidden`, `required`, `only`, `should not`.
- Portuguese: `nunca`, `sempre`, `deve`, `não deve`, `proibido`, `obrigatório`, `somente`, `apenas`.

Rules without a marker exist ("Money is integer cents", "Imports go through the public API"). Read the headings of rule-heavy files (Conventions, Invariants, Gotchas) in full instead of trusting markers alone. For a team that writes in another language, add its markers to `MARKER_WORDS` in your copy of the script and say so in the report.

## What is not a rule

- Descriptions of the system ("The backend is a NestJS app").
- History and rationale ("We moved to X in March").
- Commands and setup steps ("Run `npm test`") unless they state an obligation ("Run `npm test` before every commit": that is a rule, with an obvious hook).
- Pure preference with no observable signature goes in as `prose-by-design`, not dropped, so the shrink pass sees it.

## Path-scoped rules

A rule inside a file with `paths:` frontmatter applies only to matching files. Record the globs in the row and check that the enforcing mechanism has the same scope (a lint rule enabled for all files over-enforces; one limited to a subfolder under-enforces). The inventory script copies the globs into a `scope` field.

## Duplicates and contradictions

The same rule often lives in three places. Keep one row, list every source in the `Source` cell, and note the copies in "Notes for the orchestrator": the shrink pass deletes the copies once the check exists. Two sources that disagree are not duplicates; each is a row and the disagreement is a wave D item for the owner.

## Language

Rule text stays in the source language in the report; add an English gloss when the audit will be read by people who do not read it. The classification and level are language-independent.

## Worked atomizing example

Source paragraph (instruction file lines 40 to 43):

```
Controllers must stay thin and never touch the database directly; business logic lives in services.
Never log request bodies, and always redact the authorization header when you log headers.
```

Atomic rows:

| Id | Rule | Source |
|---|---|---|
| B10 | Controllers contain no business logic | CLAUDE.md:40 |
| B11 | Controllers never touch the database directly | CLAUDE.md:40 |
| B12 | Business logic lives in services | CLAUDE.md:40 |
| B13 | Never log request bodies | CLAUDE.md:42 |
| B14 | Redact the authorization header whenever headers are logged | CLAUDE.md:42 |

B12 is the positive restatement of B10; keep both only if different checks enforce them. In this repo B11 is a boundary rule (controller files may not import the ORM), B10 is judgment (prose-by-design with a complexity lint as the cheap partial), and B13 and B14 are one logging-wrapper design (L1) plus a lint rule that bans direct use of the raw logger.

## Sampling the soft sources

Wikis, tickets and review comments are too large to read fully. Sample deliberately:

- Review comments: the last 100 on merged pull requests, grouped by folder; any sentence repeated three times is a rule.
- Tickets labeled bug or regression: the "root cause" lines often state a rule the code should have enforced.
- Memory pages tagged rule, gotcha or decision: read every one; these are the places where contradictions with the files hide.
- Commit messages that start with "revert" or "fix again": each names a mistake class (`codify-correction` mine mode finds these).

Record the sampling method in the report appendix ("last 100 review comments, 2 pages of gotchas") so the next audit can extend rather than repeat it.

## Checklist before leaving this step

1. Every prose source is listed with its last-changed date.
2. Every candidate line from the inventory is a row or has a dropped-reason.
3. Every row has one claim, a source line, and its scope.
4. Duplicates are merged with all sources listed; contradictions are separate rows.
5. The soft sources that were sampled and how are written down.
