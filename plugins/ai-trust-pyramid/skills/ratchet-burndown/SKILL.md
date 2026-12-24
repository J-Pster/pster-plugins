---
name: ratchet-burndown
description: Shrink a frozen ratchet lint baseline safely in measured slices with rollback auto-fixes and like-for-like reports.
disable-model-invocation: true
user-invocable: false
---

# Ratchet burn-down

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

The ratchet stops new violations. This skill pays down the old ones: measure, choose slices, apply only vetted
automatic fixes inside a transaction that rolls back on any failure, hand-sweep the long tail, and report progress
that is honest. It changes many files, so it runs only when the owner asks (the frontmatter forbids automatic
invocation).

## Preconditions (stop if any is false)

1. The default branch ALREADY has the gate and a kit version that includes `ratchet.mjs` with the `update` mode
   (check `.trust-pyramid/` and the vendored kit). If not, stop and tell the owner; installing the gate is
   `ratchet-gate`, not this skill. A common process failure is "committed, push pending": confirm the gate is on the
   default branch, not only in a local commit.
2. The working tree under the slice is clean (`git status --short` shows nothing in that path), and the baseline file
   and the config snapshot have no uncommitted edits either. Other people's uncommitted edits are not yours to sweep
   into a transaction; `burn-down.mjs` refuses a dirty path, baseline or snapshot.
3. The baseline can be read and the config loads (`burn-report.mjs` runs).
4. You are inside the per-task workspace the project requires for edits, if it has one.
5. For the automatic path: `burn-down.mjs` needs an adapter exporting `fix()` (eslint, oxlint) and at least one vetted
   rule in `safeFixRules`; otherwise it exits 2. Python and Go (pattern adapter, templates ship `safeFixRules: []`)
   skip the transaction and use `burn-report.mjs` plus the hand sweep.

## Measure

```sh
node ${CLAUDE_SKILL_DIR}/scripts/burn-report.mjs --config=trust-kit.config.json --top=10 --churn-days=90 [--json]
```

On a repo with the lint-kit layout (`lint-kit.config.json`, `tools/lint-kit/`) both `burn-report.mjs` and
`burn-down.mjs` delegate to the vendored `tools/lint-kit/src/burn-report.mjs` and `burn-down.mjs`, passing your
arguments through (their options apply: `--repo`, `--baseline`, `--rules`, `--config`, `--dry-run`). If the vendored
kit lacks them the command exits 2; it never runs the plugin's copy on a lint-kit repo. The transaction rolls back
`docs/trust-rules.md` together with the baseline and the snapshot.

Read-only. It prints per-rule totals, the top files, the safe-fix pool (files whose only violations are in the
allowlist), and a per-module table ranked by safe-fix yield, then frozen total, with 90-day churn from `git log` shown as a tiebreaker.
Save the output; it is the "before" of the final report. Method: `references/slice-selection.md`.

## Choose slices

- Rank modules by safe-fix yield first, then frozen total; churn (commits in 90 days) only breaks ties. The report does
  not compute a score. The owner may pull a hot module forward by judgment (code that changes often is where a new
  violation is most likely), and says so in the ledger.
- A slice is one folder or module root that one worker or one run can own completely, ideally under a few hundred
  violations.
- Build the slicing tooling (module roots in config) BEFORE slicing; never slice by hand-picked file lists.
- Do not sort by file size. Size says nothing about yield.

## Safe automated fixes

```sh
node ${CLAUDE_SKILL_DIR}/scripts/burn-down.mjs <path> --dry-run        # rehearsal in a temp copy
node ${CLAUDE_SKILL_DIR}/scripts/burn-down.mjs <path> [--rules=a,b]    # real run
```

Optional flags: `--repair-module=<file>` replaces the built-in repair pass; `--format-command="<cmd {files}>"` runs a
formatter on the touched files (the command must contain the `{files}` placeholder, otherwise the run exits 2).

The transaction (all or nothing):

1. Refuse if the path, the baseline or the config snapshot has uncommitted edits. Snapshot the WHOLE target directory.
2. Lint; run the adapter `fix()` for ONLY the rules in `safeFixRules` (`--rules` can narrow that list, never widen it).
3. Repair pass (`scripts/lib/autofix-repair.mjs`, or the file given with `--repair-module=<file>`).
4. Formatter on touched files (only when `--format-command` is given).
5. Re-lint the touched files; if ANY rule's count rose in a file, restore that file.
6. `typecheckCommands`: pre-existing errors are tolerated only if the post-fix errors, ignoring line and column, are a
   subset of the originals.
7. `relatedTestCommand`, batched with `{files}`.
8. `ratchet --mode=update`, then print the per-rule delta.

ANY failure, including an unexpected exception, restores every touched file, deletes created files, and restores the
baseline and config snapshot to their original bytes. What may be a safe fix, and how to add one:
`references/safe-fix-allowlist.md`. Never run the adapter's own fix on a rule that is not on the list.

## Long-tail hand sweep

For every rule at or under about 20 hits per repo (the "fix, do not freeze" threshold of the gate):

1. Security rules first.
2. Web and mobile twins (or any two platforms with the same logic) in the SAME slice, so behavior stays aligned.
3. Fix the root cause. A disable comment is not a fix (the gate treats new disables as violations).
4. A rule hit that was a real bug gets a regression test in the same change.
5. Run `ratchet --mode=update` so the rule leaves the baseline entirely; it is now zero-tolerance.

## Orchestration

- Lanes run in parallel; each worker owns a disjoint folder (never the same file as another worker).
- Only the ORCHESTRATOR runs `update`, and only after every worker of the slice has finished. Workers never touch the
  baseline.
- Never hand-edit a baseline. Never hand-resolve a baseline merge conflict and never pick a baseline file from
  another branch: resolve the code conflict first (rebase or merge), then run `ratchet --mode=update` and review the
  baseline diff. If `update` reports "blocked", the merge introduced a regression: fix the code.
- At most 4 workers at a time. A worker that does not converge in about 20 tool calls stops and reports what it knows.
- A separate reviewer looks at each slice's diff (the author does not approve their own work).
- Keep a ledger so another agent can resume (`templates/burndown-ledger.md`). The prompt for workers is
  `templates/burndown-orchestrator-prompt.md`.

## Verification chain (cheap to expensive)

1. Typecheck the touched projects.
2. Lint, then `update`, and read the per-rule before and after.
3. Tests that touch the changed files.
4. Build.
5. Full suites, ONE at a time and ALONE (heavy suites flake when run beside a build; do not call a timeout a failure
   until it fails alone).
6. Only then commit (when the owner asks), one commit per slice.

## Report

Post one comment per slice with `templates/slice-comment.md` (rules and counts before and after, the commit, what
stayed frozen and why). At the end, one table per repo: rule, before, after, delta, like-for-like over the
INTERSECTION of rules enabled at both times (raw totals mislead when a rule is widened mid-project; see
`references/burndown-method.md`).

## Owner list: rules left frozen on purpose

End the report with a list of rules that stay in the baseline deliberately, each with a reason (too risky to
automate, needs a product decision, third-party generated code) and a suggested next step. Silent leftovers are not
allowed.

## Hard limits

- No feature flags, no "skip the check" switches, no editing the gate to finish faster.
- No bulk disable comments, no baseline edits by hand, no raising `maxEntries`.
- No commits, pushes or branch creation unless the owner asks in that message.
- Do not run a fix on a path another session is editing.

## Files in this skill

- `scripts/burn-report.mjs`, `scripts/burn-down.mjs` with tests; `scripts/lib/autofix-repair.mjs`,
  `scripts/lib/burn-report-data.mjs`, `scripts/lib/fixture-repo.mjs` (test support).
- `references/`: `burndown-method.md`, `safe-fix-allowlist.md`, `slice-selection.md`.
- `templates/`: `burndown-orchestrator-prompt.md`, `slice-comment.md`, `burndown-ledger.md`.

## Quick start

1. Check the preconditions. 2. `burn-report.mjs` and save it. 3. Pick the top slice. 4. `burn-down.mjs <path> --dry-run`,
then the real run (add `--format-command="<formatter {files}>"` if the project formats on commit). 5. Hand-sweep the long tail of that slice. 6. Verification chain. 7. Slice comment. Repeat.
