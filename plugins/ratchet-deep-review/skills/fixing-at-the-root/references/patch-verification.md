# Patch verification

The evidence plan for one fix. A fix is not done because it looks right. It is done when the evidence below exists, was produced on a clean checkout, and a reviewer who did not write the patch agrees.

## Contents

1. The seven check kinds
2. The base/patch matrix
3. Proving a test fails on base for the stated reason
4. Do not edit the patch mid-validation
5. The fresh patch-reviewer rubric
6. Challenge your own patch
7. Outcomes: fixed, no_change, blocked
8. One root cause per patch
9. Anti-patterns

## 1. The seven check kinds

Write down which checks apply before running anything. Skip a kind only with a one-line reason in the ledger record.

| Kind | Question it answers | Passes when |
|---|---|---|
| control | Does a benign path through the same code still work? | A normal request, with valid input and the right principal, returns the same result as before. |
| exploit | Is the stated flaw really closed? | The exploit test fails on base and passes on the patch. |
| variant | Do sibling paths reach the same sink? | Each sibling found by the variant hunt either has its own test that passes, or is recorded as a separate candidate. |
| behaviour | Is legitimate output unchanged? | Snapshots, response shapes, status codes and stored data for valid input are byte-for-byte the same, except where the fix required a change and the record says so. |
| regression | Did the fix break an existing guarantee? | The tests of the touched module pass, and so do the tests of every direct caller. |
| adjacent security | Did the fix open or move a weakness next door? | The related checks (auth, tenant scope, validation, logging of secrets) still hold on the changed code. |
| the suite | Does the repo's own gate stay green? | Lint, text lint, boundary lint, related tests, then the build and the pre-push suite pass. The baseline shrank by exactly the entries the fix removed, and nothing was added. |

A check that cannot run (no fixture, no service) is not a pass. Mark it `not_run` with the reason, and the outcome cannot be `fixed` unless another check covers the same risk.

## 2. The base/patch matrix

Run every check on both revisions. Record the result in each cell.

| Check | Base (before the patch) | Patch (after) | Meaning |
|---|---|---|---|
| control | pass | pass | Expected. A control that fails on base is a broken test. |
| exploit | fail | pass | The only proof the fix works. |
| variant | fail or n/a | pass | Sibling paths closed too. |
| behaviour | pass | pass | Legitimate output unchanged. |
| regression | pass | pass | Nothing else moved. |
| adjacent security | pass | pass | No new weakness. |
| suite | pass | pass | Gate green, baseline smaller. |

Any other combination is a finding, not noise:
- exploit passes on base: the test does not reproduce the flaw. Fix the test or reclassify the candidate.
- exploit fails on both: the patch does not work, or the test fails for another reason.
- control or regression fails on patch: the patch changed accepted behaviour. Narrow it.

Create the base state with a clean checkout or a worktree at the base commit, never by reverting the patch by hand in a dirty tree. Record both commit ids.

## 3. Proving a test fails on base for the stated reason

A test that passes on both revisions proves nothing. A test that fails on base for the wrong reason proves almost as little.

1. Write the test first and run it on base before touching production code.
2. Read the failure message, not just the exit code. The failure must show the flaw: the other tenant's row came back, the unvalidated value reached the sink, the second call double-charged, the token was stored in plain storage.
3. Compare the message to the one-sentence root cause. If the test died on a missing fixture, a syntax error, a timeout, a 401 from a bad login or an import error, it is not evidence. Fix the test and run again.
4. Check the assertion is specific: it names the field, status or count that proves the flaw. "Does not throw" is not an assertion about security.
5. Apply the patch, run the same test unchanged, and see it pass. Do not loosen the test between the two runs.
6. Save the base failure output (trimmed) as the proof artifact in the ledger.

For flaws that cannot be a unit test (a race, a header served by hosting), write the smallest reproducible procedure, run it on base and on patch, and keep both transcripts.

## 4. Do not edit the patch mid-validation

Once validation starts, the patch is frozen.
- Any edit to production code or to a test restarts the whole matrix on the new revision. Partial reruns hide regressions.
- Do not fix a failing check by changing the check. If the check was wrong, say so in the record, restart, and show the corrected check failing on base.
- Keep the patch as one commit or one diff with a recorded hash. The reviewer and the ledger point at that hash.
- If the matrix fails, stop, diagnose, make one change, and begin again from the first check.

## 5. The fresh patch-reviewer rubric

A reviewer gets the diff, the one-sentence root cause, the exploit test and the matrix output. It does not get the author's reasoning about why the patch is right, so it cannot be talked into agreeing. It has read access only.

The reviewer answers four questions, each with a yes or no and a `file:line` reason:

1. **Fully gone, not worked around.** Is the vulnerable behaviour removed at the point where the unsafe input or state first becomes trusted, or does the patch only block the specific payload in the test?
2. **Targeted.** Does the diff touch only what the root cause needs? Unrelated refactors, renames and formatting count against it.
3. **No new weakness.** Does the change add a bypass, a looser default, a swallowed error, a new unvalidated input, a logged secret or a widened permission?
4. **No accepted input changed beyond the exploit.** Can the reviewer name any input that was accepted before and is rejected now (or the reverse), other than the exploit class? If yes, is that change intended and recorded?

Any "no" on 1, 2 or 3, or an unexplained change on 4, sends the patch back. The reviewer may also answer `cannot_tell`, which counts as a no until evidence is added.

## 6. Challenge your own patch

Before asking for review, try to break the patch yourself.

1. List every caller of each helper the patch changed. Open each one and read how it uses the result. Tests alone are not enough.
2. For each changed condition, walk both outcomes. What runs when it is true, what runs when it is false, and what runs when the value is null, undefined, empty, a string where a number was expected, or very large?
3. Find one sibling path that still reaches the sink: another route, a bulk endpoint, a queue consumer, a cron job, a websocket handler, the mobile client, a second repository. If you find one, either fix it under the same root cause or open a separate candidate.
4. Find one ordinary input that is now rejected: a valid edge case, a legacy record, a different locale or currency, a role with fewer permissions. Add a control test for it.
5. Ask what an attacker does next. If the exploit is blocked at the first layer, can it move one layer deeper (encoding, casing, nesting, batch form)?
6. Write the answers in the record, even when the answer is "none found, checked X, Y, Z".

## 7. Outcomes

Every candidate that enters the fix stage ends in exactly one outcome.

**fixed**
- The matrix is complete and every cell is as expected.
- The exploit test fails on base for the stated reason and passes on patch.
- The fresh reviewer said yes to 1 to 3 and had no unexplained 4.
- The repo gate is green and the baseline entries tied to the root cause are gone.
- The ledger record links the diff hash, the test, the base failure output and the reviewer verdict.

**no_change**
- The current code is already safe. The record names the control that makes it safe (guard, scoped query, validation, framework behaviour) with `file:line`, and a test or trace shows the control holds.
- Or the behaviour is intended and the owner or a documented rule says so.
- No production code changes. A test that pins the safe behaviour may still be added. The baseline entry stays, with the reason and a review date.

**blocked**
- The fix needs something the agent may not do alone: a schema change (needs the owner's approval first), an infrastructure change, a shared default or protocol change, a product decision, a missing secret or environment, a dependency upgrade with wide effect.
- Or the matrix cannot be completed because a service or fixture is unavailable.
- The record states the exact blocker, who decides, what was already tried, and a ready proposal. No partial patch is left in the tree.

Never close a candidate as `fixed` because it was suppressed, moved, or renamed.

## 8. One root cause per patch

- One patch, one root cause, one sentence. If the sentence needs "and", split it.
- A second flaw found along the way becomes a new candidate with its own record and its own patch.
- Mechanical sweeps (the same safe pattern applied across many files) are one root cause only when the same helper or rule is introduced once and reused. Each call site still needs a test or a trace.
- Do not bundle a fix with cleanups. Reviewers and reverts depend on small, single-purpose diffs.

## 9. Anti-patterns

Each of these hides a flaw instead of removing it. Reject the patch if you see one.

- Blocklisting the exploit string or one payload shape instead of validating by allowlist at the boundary.
- Adding a lint suppression, a type cast, `any`, `as unknown as`, a non-null assertion, or a baseline edit to make the rule go quiet.
- Catching and swallowing the error so the failure no longer shows.
- Adding `void` or an empty catch to a floating promise without deciding who owns the failure.
- Fixing the display layer only (hiding a button, redacting in the UI) while the endpoint still returns the data.
- Client-side checks as the only control for something the server must decide.
- Comparing after fetching (fetch by id, then check owner) when the query itself should be scoped.
- Validating before decoding or normalising, so the check sees a different string than the sink does.
- Fixing one route when the same helper is used by five others.
- Widening a permission or default to make a test pass.
- Changing the test to match the new behaviour without saying why the old expectation was wrong.
- Mocking the guard, the database or the validator that the fix is about, so the test cannot fail.
- Adding a feature flag or env switch to hide the change instead of making it correct.
- Declaring `no_change` without naming the control and showing it holds.
