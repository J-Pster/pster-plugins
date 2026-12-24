# Burn-down method

**When to read this.** Read it before the first burn-down, when reporting progress, or when a fix "worked" but you are
unsure it was safe.

## Why a method

A baseline is debt with a ceiling. Paying it down by hand does not scale; paying it down with a fixer and no safety net
breaks behavior. The method is: measure, pick where the yield is, run only fixes proven safe inside a transaction,
sweep the small leftovers by hand, and report numbers that cannot be gamed.

## The loop

0. **Preconditions**: the slice path, the baseline file and the config snapshot have no uncommitted edits.
1. **Measure** (`burn-report.mjs`): totals per rule, top files, the safe-fix pool, modules ranked.
2. **Choose a slice** (`slice-selection.md`): one folder, highest yield (churn only breaks ties; the owner may pull a hot module forward).
3. **Automatic pass** (`burn-down.mjs`): the transaction restores everything on any failure.
4. **Hand sweep**: rules at about 20 hits or fewer per repo, security first.
5. **Verify** cheap to expensive; full suites one at a time and alone.
6. **Update** (`ratchet --mode=update`): the baseline shrinks; a rule at zero leaves it and is zero-tolerance.
7. **Report** like-for-like, then repeat.

## Trend and the like-for-like rule

Raw totals mislead. Two common distortions:

- A rule is WIDENED (a new pattern added) or a new rule is enabled: the total jumps while the code improved.
- A rule is switched off or its scope narrowed: the total falls while nothing improved.

The honest trend is computed over the INTERSECTION of rules enabled at both points in time, with the same scope:

```
likeForLike(before, after) = sum over rules r in enabled(before) AND enabled(after) of ( count_after[r] - count_before[r] )
```

Report that number, and list separately the rules added, removed or widened between the two points with their counts.
`burn-report.mjs --json --since=<rev>` supplies the per-rule data from a past revision's baseline so the comparison is
mechanical, not remembered.

## Results as examples (illustrative numbers)

A first sweep of one backend repo, three slices:

| Slice | Rules fixed automatically | Hits before | Hits after | Hand-swept |
|---|---|---|---|---|
| modules A | unnecessary type assertion, unused imports | 412 | 96 | 21 |
| modules B | unnecessary type assertion | 230 | 140 | 8 |
| modules C | none safe | 85 | 85 | 40 |

Reading it: slice A had a high safe-fix share, so most of the win came from the transaction; slice C had no safe
rule, so only the hand sweep moved it and it was slow. The next effort goes to the slices that look like A. The totals
differ from any real repo; use the shape, not the numbers.

## Fix is not always safe

An automatic fix passes lint by construction and can still change behavior. Three lessons that shaped the transaction:

1. **Real bugs hide behind cleanups.** A lint cleanup that removes an "unnecessary" check can expose that the check
   guarded a real case. Any hit that turns out to be a real bug gets a regression test in the same change, and the
   report names it.
2. **Mechanical rewrites need tests.** A regex rewrite that turned an escape sequence for a character into the literal
   digits of its code point changed what a pattern matched, and nothing failed until a test pinned the behavior. A
   fixer that edits string or regex literals is NOT a safe fix. Rewrites get a unit test on the rewritten function.
3. **A fix can move a violation instead of removing it.** Re-lint after the fix and restore any file where ANY rule's
   count rose (step 5 of the transaction), not only the rule you targeted.

## The vetted allowlist and the total rollback

Only rules on `safeFixRules` are auto-fixed (`safe-fix-allowlist.md`). The whole transaction is wrapped: if the
typecheck gains an error, a related test fails, the re-lint finds a rise, or anything throws, the tool restores the
target directory, removes created files, and writes the baseline and config snapshot back byte for byte. There is no
flag to keep a partial result. A failed run costs a rerun, never a half-fixed tree.

Known limits (documented, not hidden): an interrupt restores only after the running child process returns; files a
test writes OUTSIDE the target path are not restored.

## Reporting

Per slice: the rules, the counts before and after, the commit, what stayed and why (`templates/slice-comment.md`). At
the end: one table per repo with like-for-like deltas, the list of rules left frozen on purpose with reasons, and any
real bugs found with their regression tests. A burn-down report that shows only a falling total is incomplete.

## When to stop

Stop a slice when the remaining hits need a design decision (not a mechanical fix), when a rule's fixer is not safe,
or when verification fails twice on the same hypothesis. Put it on the owner list with the reason; do not force it.
