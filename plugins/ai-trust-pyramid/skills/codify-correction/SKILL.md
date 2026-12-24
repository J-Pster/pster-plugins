---
name: codify-correction
description: Turn an AI agent correction or repeated git mistake into a deterministic check with frozen baseline and prose pointer.
---

# Codify a correction

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

A correction typed as prose is a request the next agent can ignore, over-apply or argue with. A check cannot be argued with. This skill runs one correction through a fixed loop and leaves behind a check that fails on the real mistake, a frozen legacy baseline, and a one-line pointer where the prose used to be. One correction per run. The check ships enabled: no flag, no toggle.

## When to use

- The user corrects an agent ("do not do X", "again you did X") and the fix would otherwise become a line in CLAUDE.md or AGENTS.md.
- An audit row says `none` or `partial` and the best enforcement is a lint rule, boundary rule, type, test or guard.
- A review comment repeats for the third time.
- Mine mode: nobody has named the mistake yet, but history shows it recurring (`scripts/correction-miner.mjs`).

Not for: judgment-only rules (keep them as short prose with the reason), schema design (a check never designs a table; schema changes go through the owner gate), or bulk legacy cleanup (that is `ratchet-burndown`).

## The loop in seven steps

1. **Pin down.** Write the rule in one sentence as the owner meant it; if two readings exist, ask. Collect the bad example from the real mistake (`file:line`) and a good example. Decide the scope: production code, specs, entities, templates, styles. Check prior art first: search the memory store, the kit rules and each lint config. If a check exists but missed this case, widen it; do not add a second check for the same thing.
2. **Pick the highest level that enforces without false positives.** In order: architecture or type (with a type probe, `references/level-selection.md`), a built-in rule of an existing linter, a custom lint rule, a boundary rule, a test (unit, contract, property), and only then prose, shortened, with the reason it cannot be a check. The ten questions are in `../trust-pyramid/references/decision-table.md`; the condensed form is in `references/level-selection.md`.
3. **Build.** The message says WHAT TO WRITE INSTEAD, because the reader is an agent that copies it literally. The rule's tests have an invalid case with the real bad example and valid cases with the good example plus near misses. Start from `templates/` (ESLint plugin, Semgrep, ast-grep, dependency-cruiser, import-linter, ArchUnit, go-arch-lint, regex ratchet, type probe). Authoring detail: `references/rule-writing-guide.md`.
4. **Freeze legacy.** Count the existing hits. About 20 or fewer: fix them in the same change. More: freeze them with the kit's update mode in the same diff that enables the rule (the guard accepts the new entries because the diff also edits a lint config). Never a disable comment, never an excluded folder to get green. Keep the kit sync and the baseline in the same commit.
5. **Prove it end to end** (`references/rule-proof.md`). Write a manifest entry and run `node ${CLAUDE_SKILL_DIR}/scripts/rule-proof.mjs --manifest .trust-pyramid/rule-proofs.json`: the clean tree passes, the bad fixture fails and the output names the rule id and the fix text, the good fixture passes, a rule that matches nothing fails, and the mutation check shows the rule's test fails when the rule body is broken. The script deletes its scratch files even when a step fails.
6. **Replace the prose.** Find every copy (root and per-repo CLAUDE.md or AGENTS.md, rules folders, design docs, skills, memory pages). Replace each with one line naming the check, or delete it when the mistake cannot occur any more. Owner-owned instruction files: show the before and after and ask first. Add or update the row in the `## Rule table`, and run `node ${CLAUDE_SKILL_DIR}/../trust-audit/scripts/rule-table-check.mjs --root .` from the target repo root where that skill is installed.
7. **Close the loop.** Prepare one commit per repository (kit first, then consumers) with the conventional message style the repo uses, and make it only when the user asked; push only when the user asks. Post a tracker comment: the rule, the check id, the legacy count, and how to see it fail. Offer once to record the rule and check id in the project's memory store; do not save silently.

## Levels at a glance

| The mistake is... | Level and carrier |
|---|---|
| a value or call that can be made unrepresentable | L1: closed union, branded type, private constructor, narrower API, plus a type probe |
| visible in one file's syntax | L2: built-in rule, custom lint rule, structural rule (Semgrep, ast-grep) |
| a forbidden import between modules | L2: boundary rule (dependency-cruiser, import-linter, go-arch-lint, ArchUnit) whose message is the fix |
| a text fragment | L2: the kit's pattern adapter, or `templates/regex-ratchet-check.mjs` |
| about behavior, not syntax | L3: contract, property, inventory or snapshot test (`pyramid-verify`) |
| about what an agent does in the shell or editor | L2: agent-guard rule (`agent-guard`) |
| judgment only | L4: shortened prose with the reason |

## Mine mode

When the user wants to find what to codify rather than naming it:

```
node ${CLAUDE_SKILL_DIR}/scripts/correction-miner.mjs --root . --since 180d [--reviews] [--json]
```

Signals: revert commits, repeated fix commits on the same file or folder, lines added to agent instruction files over time (each one is a correction somebody typed instead of enforcing), suppression and workaround markers now in the tree, and with `--reviews` repeated pull request comments (needs `gh`; reported as unavailable, never as clean, when absent). A class is listed only when it occurred at least twice. Take the top class through the loop above, one at a time. The miner ranks; it does not decide.

## Rules that never bend

- **No flags.** The check is on the day it lands. An env toggle or "warn first" tier is how a rule dies; every enforced rule is an error and warn-level output is prose.
- **Never `// disable`, never an excluded folder** as the way to get green. Suppression comments are counted as violations by the ratchet.
- **Never edit the vendored kit** in a consumer repo. Change the source, release, sync.
- **A check without a failing proof is not done.** If you cannot show it failing on the real bad example, it is not a check yet.
- **Schema changes are owner decisions.** A check may reject a bad schema pattern after the owner approved the convention; it never designs a table.
- **Agents that cannot ask the owner** (workers, headless runs) return the proposal (rule sentence, level, bad and good example, legacy count) and stop; they do not decide trade-offs.

## Output of a good run

- The check (rule, test, type or guard) with its tests, enabled in every repository the scope names (a rule in one repo is still prose in the others).
- Legacy count and where it is frozen, or the commit that fixed it.
- The proof output (`PROVEN <rule>`), the manifest entry committed in `.trust-pyramid/rule-proofs.json`.
- Prose replaced, with before and after line counts.
- The tracker comment text.

## Files

| Path | Read when |
|---|---|
| `references/level-selection.md` | choosing the level; type probes; allowlist versus denylist; making the wrong import impossible to resolve |
| `references/rule-writing-guide.md` | writing the rule: anatomy, AST helpers, overrides, messages, README entry, release flow for a shared kit |
| `references/rule-proof.md` | proving the check: the proof standard and the manifest format |
| `references/false-positive-policy.md` | a rule is noisy, or before shipping one: allowlists, anchors, patch releases, narrowing later |
| `templates/` | starting points per ecosystem; each is valid after placeholder substitution |
| `scripts/rule-proof.mjs`, `scripts/correction-miner.mjs` | proof and mining; both are self-contained Node 20 files with no dependencies, exit 0 ok, 1 proof failed, 2 setup error |

## Done when

- The bad example fails the check with the rule id and the fix message, the good example passes, and the mutation check fails when the rule body is removed.
- Legacy is fixed (about 20 hits or fewer) or frozen in the same diff, with the count recorded.
- Every prose copy is replaced by a pointer or deleted, and the rule table row is current.
- One commit per repository is prepared (made only if the user asked) and the tracker comment is drafted; nothing is pushed unless the user asked.

## Worked example: "again you used `setTimeout` to wait for rendering"

1. **Pin down.** Rule: "Never wait for the UI with a timer; use the framework lifecycle hook or the injected scheduler." Bad example: `component.ts:88` calls `setTimeout(() => this.focus(), 0)`. Good example: `afterNextRender(() => this.focus())`. Scope: production source and templates, not specs (specs have their own fake-timer rule). Prior art: a search of the lint configs finds no timer rule; the memory store has a gotcha page saying "avoid setTimeout", so the prose exists and nothing enforces it.
2. **Level.** Can the timer be made unrepresentable? No: timers are legitimate in infrastructure code. Built-in rule? No. Visible in one file's syntax? Yes, including aliases (`window.setTimeout`, `globalThis['setTimeout']`): a custom lint rule at L2.
3. **Build.** Copy `templates/eslint-plugin-skeleton.mjs`, set the forbidden map to `{ setTimeout: "use the framework lifecycle hook or the injected scheduler" }`, add tests for the real example, the aliases, the `as`-wrapped call and the near miss (`scheduler.setTimeout`). Message: `Do not call setTimeout(): use the framework lifecycle hook or the injected scheduler. Replace the call; do not add a disable comment.`
4. **Legacy.** Count: 143 hits. Over 20, so freeze: enable the rule in the lint config and run the kit's update mode in the same diff; the guard accepts the new entries because a lint config changed. A new hit in any file now fails the pre-commit hook.
5. **Prove.** Manifest entry with `bad` = `setTimeout(() => {}, 1);` under the lint roots, `good` = `afterNextRender(() => {});`, `expectOutputContains` = the rule id and `injected scheduler`, `mutation` = remove the `context.report(` call and run the rule tests. `rule-proof.mjs` prints `PROVEN no-forbidden-global-call`.
6. **Prose.** The gotcha page, the web CLAUDE.md line and the design doc paragraph each become one line: "Timers: enforced by lint rule `no-forbidden-global-call`." The rule table row says `enforced`, level L2.
7. **Close.** One commit in the kit (rule, tests, README block with "NOT detected: timer stored in a variable"), one per consumer (sync plus baseline), a tracker comment ("Rule: no timers for rendering. Check: `no-forbidden-global-call`. Legacy: 143 frozen. See it fail: add `setTimeout(() => {}, 1)` under `src/`"), and one offer to save the rule to the memory store.

## What changes when the rule is not a lint rule

| Mistake | Different step |
|---|---|
| "The agent pushed without being asked" | Step 3 builds an agent-guard rule (`agent-guard` skill) with a typed grant; step 5 proves it with a deny test, a near-miss test and a grant test; there is no legacy to freeze |
| "Amounts were parsed with `parseFloat`" | Step 2 chooses L1: one strict parse function plus a lint rule banning the conversions; the probe spec shows the wrong call forms stop compiling; legacy is frozen by file |
| "Public routes were blocked at the gateway" | Step 2 chooses L3: a contract test comparing two outputs with an allowlist that only shrinks (`pyramid-verify`); step 5 breaks one side and watches the test fail |
| "A migration was hand-edited" | Step 2 combines a guard rule on the command that writes the file with a CI replay job; guarding only the file write misses the generator |
| "The design token was ignored" | A style rule plus freeze, scoped to the style files; the burn-down slices clear the legacy later |

## Handoffs

- Conversion is one rule. The plan, ordering and waves belong to the `trust-pyramid` orchestrator; many rules means many runs of this loop.
- The kit install, hooks and CI belong to `ratchet-gate`; this loop assumes the gate exists in the repo. If it does not, stop and run `ratchet-gate` first (or ship the correction as a standalone `regex-ratchet-check.mjs` and say so).
- Legacy volume beyond a one-off freeze belongs to `ratchet-burndown`.
- Hooks that stop the agent from doing something belong to `agent-guard`.
