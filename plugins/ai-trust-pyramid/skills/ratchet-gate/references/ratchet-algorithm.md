# Ratchet algorithm

**When to read this.** You need the exact semantics of `ratchet.mjs` modes, want to understand why the baseline stores counts and what that allows, are resolving a baseline merge conflict, or are deciding between fixing and freezing.

## The model in one paragraph

An adapter returns diagnostics `{file, rule, message, help?, line?, column?}`. They are grouped into `{file: {rule: [diag]}}`. A diagnostic with no `file` exits 2. For every file and every rule in the union of what was found and what the baseline lists, `count` is the number found and `limit` is `baseline[file][rule] ?? 0`. `count > limit` is a **regression** (fail). `count < limit` is an **improvement** (the baseline must shrink). The key is `(file, rule)` and the value is a count, never a line number, so edits that only shift lines never touch the baseline.

## Baseline file

```json
{
  "version": 1,
  "enabledRules": ["ns/rule-a", "ns/rule-b"],
  "violations": { "src/a.ts": { "ns/rule-a": 3 } },
  "frozenScopes": ["test/", "**/*.controller.ts"]
}
```

- Keys are sorted, the file ends with a newline, entries are one per line: diffs stay small and merges stay mechanical.
- `enabledRules` is the COMPLETE list the adapter enforces. If an adapter ever returned a partial list, `update` would freeze the first violation of a rule it never saw.
- Counts are always greater than 0. A rule at 0 is deleted; a file with no rules is deleted.
- `frozenScopes` records only widened scopes (see `--freeze-scope`). It is never a catch-all.

## Numeric walk-through

Baseline `{ "a.ts": { "r": 3 } }`.

| Step | Found in `a.ts` | Result |
|---|---|---|
| Start | 3 | pass, nothing to write |
| Add one violation | 4 | `4 > 3`: regression. ALL four diagnostics of `a.ts` / `r` are printed, not just the new one, because counts carry no identity. Exit 1. |
| Fix two instead | 1 | `1 < 3`: improvement. `pre-commit` auto-shrinks the baseline entry to 1 and re-stages it. In `--mode=check` the run FAILS until the shrunk baseline is committed ("fixed, run update and commit"), because leftover headroom would let two new violations of `r` in later. In `--mode=pre-push` it only warns: the working tree may hold other agents' uncommitted fixes. |
| Fix the last one | 0 | the `r` key and then the `a.ts` file entry disappear |
| Add a violation of `r` in a NEW file `b.ts` | 1 | `b.ts` has limit 0: regression. Code moved into a new file is new code to the gate. |

## Modes

| Mode | Scope | Regression | Stale (improvement not written) | Extra |
|---|---|---|---|---|
| `check` | whole repo | fail | fail | runs the config-snapshot gate; this is the CI form |
| `pre-push` | whole repo | fail | warn | snapshot loosening fails, snapshot stale warns |
| `pre-commit` | staged files only (`git diff --cached --name-status -M --diff-filter=ACMRD`) | fail | auto-shrink and re-stage the baseline if it is tracked | REFUSES a file with both staged and unstaged edits; renames carry entries to the new path (only if the new path is linted); deletions drop entries |
| `update` | whole repo | "blocked", exit 1: update can never raise a count | shrinks | freezes violations ONLY for rules not yet in `enabledRules`; then sets `enabledRules` and rewrites the snapshot, printing each `LOOSENED` entry |

Why three modes: pre-commit must be fast and only judge what this commit touched; pre-push and CI judge the whole tree. In a working tree shared by several agents, a strict stale check at push time would fail on someone else's uncommitted fix, so only CI (a clean checkout) is strict.

Every run prints `debt: <total frozen> violations across <n> rules (delta vs baseline: ...)`. A shrinking number is the only success metric for burn-down.

## `update` rules in detail

1. A rule newly present in the adapter's `enabledRules` and absent from the baseline's: its current hits are frozen. This is how a rule goes from prose to enforced in one commit.
2. A rule already enforced: improvements are written; a regression is "blocked" and exits 1. There is deliberately no flag that raises a count (an `--accept-regression` flag would be a bypass handed to the agent).
3. Rules that disappeared from the adapter list are kept out of `enabledRules`; the history guard rejects that change unless a lint config changed in the same diff (see `bypass-holes.md`).
4. The config snapshot is rewritten; each entry that became weaker is printed as `LOOSENED` so the weakening is explicit in the diff.

## `--freeze-scope=<prefix|glob>` (update only, repeatable)

Use when an already-enforced rule is widened over code it never saw (for example a rule that was untyped becomes type-aware and now also sees `test/`). It freezes `(file, rule)` pairs under the scope that the baseline never tracked, never raises a tracked pair, and records the scope in `frozenScopes`. No `*` in the value means a path prefix; with `*` it is a glob (`**/` crosses folders, a single `*` stays in one folder; globs are regex-escaped). A catch-all scope is rejected by the guard. The same commit must edit the lint config that caused the widening.

## Why counts and not fingerprints (honest holes)

- **Swap hole**: replacing one violation with another of the same rule in the same file keeps the count equal, so it is free. Mitigation: the per-file total can only go down, and review sees the diff; a fingerprint mode (hash of the normalized offending line) is a possible future extension and is NOT shipped.
- **Move hole**: moving a violation inside a file is free. Moving it to another EXISTING file raises that file's count (regression); moving it to a NEW file starts at limit 0 (regression). Renames are handled with `git diff -M`, so a pure rename keeps the entries.
- **Whole-file rewrite**: deleting a file and writing a similar one is a new file; the old entries are dropped with the deletion, the new file starts at 0.

## Merge-conflict policy

Never resolve a baseline conflict by hand-picking lines. Rebase or merge the code first, then run `update` (it only shrinks or freezes newly enabled rules), review `git diff` of the baseline, and commit. If `update` reports "blocked", someone introduced a regression in the merge: fix the code.

## Fix or freeze

Freezing is a loan. Count the hits first: with about 20 hits or fewer, fix them in the same change that enables the rule. Freeze only what cannot be fixed in that change, and keep per-rule frozen totals visible (`debt:` line, `trust-coverage` history). Origin: a production rollout froze rules with hundreds of hits and fixed the small ones, which kept the baseline honest and the first burn-down slices cheap.

## Failure output contract

Every failure ends with the agent instruction: "Fix the root cause each error names. Do not add disable comments or edit the baseline: the baseline only shrinks." The text names `fixCommand`, `updateCommand` and the baseline path from the config, so non-npm repos get correct hints. Each diagnostic prints `file:line:col`, the rule id, the message and the rule's `help` (what to write instead).
