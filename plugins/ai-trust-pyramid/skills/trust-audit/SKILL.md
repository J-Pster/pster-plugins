---
name: trust-audit
description: Audit repo prose rules (CLAUDE.md, AGENTS.md) read-only against lint, hooks, CI, and tests to rank enforcement gaps.
---

# Trust audit

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

Answer one question with evidence: for every rule the repository writes down, what makes it true? The audit reads the prose AND the checks, classifies each rule, and hands the orchestrator a ranked list of what to enforce first. It changes nothing in the repository except its own output folder.

## When to use

- First step of the trust pyramid on any repo (mode `assess` of the `trust-pyramid` skill).
- Before shrinking CLAUDE.md or AGENTS.md: you must know which lines are already enforced.
- After a rollout, to find rules that drifted back to prose or checks that exist but are not wired.
- Not for fixing anything. Fixes belong to `ratchet-gate`, `codify-correction`, `agent-guard` and `pyramid-verify`.

## Gate layouts

`detect-enforcement.mjs` recognizes both gate layouts and names the one it found in the `gate` field (layout, kit
version, configs, baselines and the check, update and rules-doc commands): `trust-kit` (`trust-kit*.config.json`,
`tools/trust-kit/`, `trust-baseline*.json`) and `lint-kit` (the gate: `lint-kit*.json`, `tools/lint-kit/`,
`lint-baseline*.json`, commands `npm run lint` and `npm run lint:update`). Mark a rule enforced by the gate with the
repo's own command, and never suggest installing a second gate on a repo that already has one. A repo with files of
both layouts shows up as a warning: report it as an owner decision. Details: `ratchet-gate/references/layouts.md`.

## Output location

Everything goes under `.trust-pyramid/audit/`: one report per auditor (`<area>.md`), the synthesis (`REPORT.md`), the owner decisions (`owner-decisions.md`) and the raw script output (`prose.json`, `enforcement.json`). Create the folder; commit it with the plan only if the user asked for a commit, otherwise leave it uncommitted and say so.

## Procedure (nine steps)

1. **Measure first.** Run both scripts and keep the output; every later claim cites them.
   - `node ${CLAUDE_SKILL_DIR}/scripts/inventory-prose.mjs --root . --json > .trust-pyramid/audit/prose.json` lists every prose source and every candidate rule line (imperative markers in English and Portuguese). It does not judge.
   - `node ${CLAUDE_SKILL_DIR}/scripts/detect-enforcement.mjs --root . --json > .trust-pyramid/audit/enforcement.json` lists lint configs and enabled rule counts, boundary rules, baselines, git hooks (and whether each runs a check), CI jobs, agent hooks and `permissions.deny`, orphan hook files, verification tests, `.trust-pyramid/` state and the vendored kit.
2. **Enumerate every prose source.** CLAUDE.md and AGENTS.md at every level, rules folders, design docs, CONTRIBUTING, PR templates, ADRs, runbooks, wiki pages and the agent memory store. Where prose hides: `references/rule-extraction.md`.
3. **Split into atomic rules.** One verifiable claim per row, each with its `file:line`. Split every "and".
4. **Find the existing mechanism by reading it.** Open the lint config, the boundary rules, the hook, the CI workflow, the test. A name in a table is not evidence; the config line that enables the rule is.
5. **Classify** each rule: `enforced`, `partial` (state the exact gap), `none`, or `prose-by-design` (state why no check can exist). Vocabulary and edge cases: `references/classification-rubric.md`.
6. **Assign** the best pyramid level (use the ten questions in `../trust-pyramid/references/decision-table.md`), effort S/M/L and risk H/M/L.
7. **Record** what is confirmed enforced (with the mechanism name, so nobody rechecks it), contradictions and dead prose, and orphans (a hook file nothing registers, a check nothing runs).
8. **Verify surprising high-risk claims before they enter the report.** If an auditor says "secrets are committed" or "nothing protects the migration folder", check with one cheap command (`git ls-files`, a grep, running the hook). A claim that fails verification goes into a "Verified false alarm" section with the residual gap that remains. Never ship an unverified alarm.
9. **Group into waves and list owner decisions separately.** Waves and order below; decision classes in `references/classification-rubric.md`.

Full method, row schema and the multi-repo variant: `references/audit-method.md`.

## Parallel auditors

Fan out by area, read-only, at most 3 to 4 at once, one report each. Typical split: (a) backend, infra and data; (b) web and mobile and the design document; (c) process rules for AI agents plus the memory store. Each auditor prompt must say: read the prose sources AND the existing checks before judging; use the row schema; keep the shared id scheme (`B#`, `C#`, `P#` per area) so the synthesis can trace every row; return a report file, not chat; do not edit anything. Give each auditor the output of step 1 so none repeats the measuring.

## Waves

- **Wave A, agent guardrails.** Hooks and guard rules for the "never" rules (push, production data, raw infra tools, editing hooks and settings). Highest leverage: agents write the code and every shell and edit was allowed. Effort S each.
- **Wave B, security and data invariants in code.** Token storage, public-route contracts, encrypted-field leakage, tenant filters, idempotent handlers, cross-repo copy drift, risky migration DDL. Risk H. Do effort-S items first, then effort-M contract tests.
- **Wave C, product and UI consistency as ratchets.** Design tokens, spacing, iconography, parity checks. Fold into burn-down: freeze, then shrink.
- **Wave D, prose that contradicts code.** Two commit formats, a page that allows what another forbids, a "never" that many files violate, stale references to removed tools. Cheap, and it unblocks every worker that reads stale prose. Needs an owner decision on which side wins.

Suggested order: A, then B effort-S, then B effort-M, then D decisions, with C folded into burn-down. The orchestrator confirms the order with the owner.

## Scripts

| Script | Use | Exit |
|---|---|---|
| `scripts/inventory-prose.mjs --root <dir> [--json] [--max-files 500]` | candidate rule lines with ids, markers, area and path scope | 0, or 2 on setup error |
| `scripts/detect-enforcement.mjs --root <dir> [--json]` | mechanisms with `file:line` evidence, by pyramid level, plus warnings | 0, or 2 |
| `scripts/rule-table-check.mjs [--file CLAUDE.md] [--root .] [--json]` | verifies the `## Rule table`: enforced rows point at real things, prose rows carry reasons, debt listed, duplicate prose and files over 200 lines warned | 0 sound, 1 dangling or incomplete, 2 setup |

The scripts are self-contained Node 20 files with no dependencies, so this skill folder can be copied alone. `rule-table-check.mjs` proves a reference EXISTS, not that it enforces; a separate pass (`codify-correction` `rule-proof.mjs`) shows the check failing.

## Deliverables

1. Per-area reports from `templates/audit-report.md`.
2. `REPORT.md` from `templates/audit-synthesis.md`: disclaimer, ids kept, verified false alarms, waves, suggested order.
3. `owner-decisions.md` from `templates/owner-decisions.md`: what only the owner can decide, each with a recommendation and a default.
4. A `## Rule table` proposal for the instruction file (`../trust-pyramid/templates/rule-table.md`), checked by `rule-table-check.mjs`.

## Honest limits

- The scripts find candidates and mechanisms; a human or a reviewer decides what counts as a rule and whether a mechanism really enforces it.
- An imperative marker is a heuristic: "only" and "must" also appear in descriptions. Expect noise; drop it in the report, do not tune the script.
- Rules written without a marker ("Money is integer cents") are found by reading, not by the script.
- Disclaimer for every report: "Not verified by the orchestrator except where noted."

## Done when

- Every candidate line from `prose.json` is either a row in the report or explicitly dropped with a one-word reason.
- Every row has a source `file:line`, a status, a level, effort and risk; every `partial` names its exact gap; every `prose-by-design` names why.
- Owner decisions are listed separately and none is made by the auditor.
- Each high-risk "none" was spot-verified, and false alarms are recorded as such.
- `rule-table-check.mjs` exits 0 on the proposed table (or the report says why there is no table yet).

## Auditor prompt skeleton

Workers start cold. Paste this, filled in, into each auditor's prompt; keep the return format fixed so the synthesis is mechanical.

```
You are auditor <PREFIX> for the area <AREA> of <REPO OR FOLDER LIST>. Read-only except for writing your own report file .trust-pyramid/audit/<area>.md: do not edit, commit or run anything else that writes.
Task: list every prose rule of your area and classify how it is enforced today.
1. Read the prose sources of your area AND the existing checks (lint and boundary configs, hooks, CI, tests, agent hooks) BEFORE judging.
   Starting measurements are in .trust-pyramid/audit/prose.json and enforcement.json; do not repeat them.
2. One row per atomic rule: # | Rule | Source (file:line) | Status (none/partial + exact gap) | Best enforcement | Effort S/M/L | Risk H/M/L.
   Ids <PREFIX>1, <PREFIX>2, ... Every row needs a real file:line.
3. After the table add: hooks and checks that exist today (what each enforces and does not), rules confirmed enforced (with mechanism),
   notes for the orchestrator (stale or dead pieces, contradictions, out-of-scope observations).
4. Do not decide owner decisions (schema, security trade-offs, product choices, destructive actions, secrets): list them.
5. For navigating TS/JS by symbol use the LSP tool (goToDefinition, findReferences, documentSymbol, workspaceSymbol) instead of Grep;
   use Read and Grep for non-code files, free text and messages. Use rtk for verbose shell output when available.
Return: the report written to .trust-pyramid/audit/<area>.md, and a reply of at most 150 words (counts and the three riskiest rows).
```

## Worked example (shape of the result)

A mid-size service repo, 1 prose source set, one auditor:

- Measuring: 6 prose sources, 112 candidate lines, 74 atomic rules; 3 lint configs (212 enabled rules), 1 boundary config (9 named rules), 2 committed hooks, 1 CI workflow, 2 agent hooks, 4 verification tests.
- Result: 31 `enforced` (each with a mechanism), 14 `partial` (each with its exact gap), 22 `none`, 7 `prose-by-design` (each with a reason).
- Orphans found: one agent hook script that no settings file registers; one committed hook directory with `core.hooksPath` unset; one CI job that runs only on pull requests while the team pushes to the default branch.
- Verified false alarm: an auditor claimed an infrastructure state file was committed; `git ls-files` showed none tracked. Residual gap recorded: nothing would stop one being committed (a guard rule, effort S).
- Waves: A holds 9 guard rules (effort S), B holds 6 contract tests and 4 lint rules, D holds 5 contradictions needing an owner decision, C holds 12 style rules folded into burn-down.

The numbers matter less than the habits: counts first, evidence per row, gaps named, alarms verified, decisions left to the owner.

## Common mistakes

- Classifying from the rule table or README instead of the config line (a name is not evidence).
- Counting a check as enforcement when no hook or job runs it (orphan).
- Writing "partial" with no gap; the row then hides work instead of naming it.
- Letting an auditor's "critical" claim into the report unverified.
- Deciding an owner question (which of two contradictory rules wins) instead of listing it.
- Auditing only the main folder and forgetting nested instruction files, path-scoped rule files and the memory store.
