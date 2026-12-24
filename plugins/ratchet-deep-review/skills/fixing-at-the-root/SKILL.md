---
name: fixing-at-the-root
description: Fixes confirmed frozen-baseline bugs at their invariant with failing-first regression tests and ratchet shrink.
disable-model-invocation: true
user-invocable: false
---

# Fixing at the root

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from.

A frozen entry is removed by fixing what it points at, never by making the linter quiet. This skill turns a
triaged finding into one patch per root cause, each proven by a test that failed before and passes after, and lets
the baseline shrink only as a consequence.

## Standing rules

1. Edit only inside the per-task workspace or worktree the project requires for edits; never in a main checkout.
2. No database schema change (table, column, type, index, constraint, enum, migration) without the owner's explicit
   approval of that exact design in the current conversation. A fix that needs one ends as `blocked` with a proposal.
3. Never hand-edit a baseline, loosen a lint config, add a disable comment, or use `--no-verify`. The baseline
   shrinks only through the kit's update mode (`ratchet --mode=update` or the repo's `lint:update` script), run by
   the orchestrator after every worker of the slice has finished.
4. No commits, pushes or branches unless the owner asks for them in that message.
5. Symptom suppression is not a fix: try/catch wrapping, `as any` or `as T` on unvalidated data, an empty catch,
   `void` on a rejecting promise, widened types, a local null check that hides a missing tenant filter.

## Steps

1. **Re-check the current state.** If the code is already safe (another change fixed it), the outcome is
   `no_change`; update the ledger record.
2. **State the invariant and find the narrowest shared enforcement point:** a guard, a tenant-scoped repository
   helper, a money value module, a safe-redirect helper, an ingress validator. Fix the invariant, then walk aliases,
   bulk paths, sibling callers and every copy of the sensitive state.
3. **Regression test first.** Write it, run it on the unfixed code, and read the failure: it must fail for the
   stated reason. A test that passes before and after proves nothing. Patterns per family:
   `references/fix-patterns.md` (two-tenant test with a canary row expecting 404, property test for money, XSS or
   storage assertion for clients, malformed-payload 400 for ingress validation).
4. **Smallest repository-native fix** that makes the test pass, following the family's pattern.
5. **Challenge the patch** (`references/patch-verification.md`): every caller of each changed helper, both outcomes
   of each changed condition, one sibling path that might still reach the sink, one ordinary input that might now be
   rejected. Do not edit the patch while validating it.
6. **Fresh `patch-reviewer`** agent (from this plugin) gets the finding and the diff, not your rationale.
7. **Run the repo gates after each block** (lint, related tests, typecheck); before calling the slice done, build
   and the repo's push suite, one heavy suite at a time.
8. **Shrink and record.** Run the update mode; read the per-rule delta (only the rules you fixed may drop; anything
   that rose is a regression to fix). Update the ledger record with `fix.state`, the test path and the changed
   files:
   ```sh
   node ${CLAUDE_SKILL_DIR}/../triaging-frozen-entries/scripts/ledger.mjs append --ledger=.ratchet-review/ledger.jsonl --record=<updated record>
   ```

## Outcomes

`fixed` (test failed on base, passes on patch, gates green), `no_change` (already safe; cite why), `blocked` (needs
a schema change, a product decision or a compatibility call; write the proposal and the question). One root cause
per patch; siblings get their own.

## Files

- `references/fix-patterns.md`: per family the fix, the regression test and the pitfall; the never-accepted list.
- `references/patch-verification.md`: the seven check kinds, the base and patch matrix, reviewer rubric, outcomes.
