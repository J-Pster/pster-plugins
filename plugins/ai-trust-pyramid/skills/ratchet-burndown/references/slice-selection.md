# Slice selection

**When to read this.** Read it when choosing where to burn down next, or when the report table surprises you.

## The ranking

`burn-report.mjs` prints a per-module table. Rank modules by:

1. **Safe-fix yield** (descending): the number of violations in files whose ONLY violations are allowlisted rules. This
   is what `burn-down.mjs` can remove with no human time.
2. **Frozen total** (descending): all violations still in the baseline for the module.
3. **90-day churn** as the last tiebreaker: commits touching the module in the last 90 days (`--churn-days`). It is
   shown in the table but does not reorder rows with different yield or total.

The tool computes no score. Read the table; the owner may pull a hot module forward by judgment and records why in the
ledger.

## Module roots

A "module" is a folder prefix listed in the config (for example `src/billing`, `src/auth`, `app/screens`). Build the
list BEFORE slicing and commit it with the config so slices are reproducible and two workers never overlap. A file under
no root lands in an "other" row that is reported but not sliced until someone gives it a root.

## Why a hot module may be pulled forward

- Hot code is where the next violation is most likely to be written; a clean file stops the baseline from being a
  magnet for copy-paste.
- Hot code has the freshest tests and the people who remember it, so a surprising fix is caught sooner.
- A dead module with a large total is the worst place to spend a slice: nothing improves for anyone.

## Slice size

Aim for one owner (one worker or one run) and a few hundred violations. Too small wastes the verification chain; too big
makes the diff unreviewable and the rollback expensive. When in doubt, split by subfolder.

## Anti-patterns

- **Sorting by file size or by lines of code.** Size says nothing about yield or churn.
- **Picking the rule with the biggest total.** A big total in a rule with no safe fixer is a hand job; start where the
  automation pays.
- **Hand-picked file lists.** They drift and cannot be re-run; use module roots.
- **Mixing a widened rule into a slice.** A rule that changed definition makes before and after incomparable; finish
  the slice under the old definition or report the widening separately (like-for-like rule).
- **Slicing across two sessions' dirty files.** `burn-down.mjs` refuses a dirty path for a reason.

## After the slice

Re-run `burn-report.mjs`, compare with the saved "before", and pick the next slice from the new table; the order often
changes because one cleaned module can expose another as the new top.
