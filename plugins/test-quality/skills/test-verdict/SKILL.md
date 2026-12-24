---
name: test-verdict
description: Assign evidence-backed test verdicts (KEEP, STRENGTHEN, REWRITE, DELETE) using mutation probes, smell rules, and rubrics.
disable-model-invocation: true
user-invocable: false
---

# Test verdict

> **Paths:** files below are relative to this skill's folder. Evidence comes from the `test-evidence` skill; the
> audit-wide process is `test-audit`.

## The question

For each test: **what production change would turn it red, and does that change matter to a user, a caller or an
auditor?** Then: **does it stay green on a behavior-preserving refactor?** A test that fails for a change that matters
and survives refactors is valuable, whatever its smells.

## Decision procedure (apply in order; the first matching step wins; ties go to the safer verb)

0. **Guards first.**
   - Red on the baseline: ESCALATE (RED_ON_BASELINE). Never edit it; it is a product-bug finding.
   - Flaky now: QUARANTINE path (the orchestrator applies it).
   - Tier 0/1 (see `test-audit/references/procedure.md`): DELETE and MERGE are blocked; only KEEP, STRENGTHEN,
     REWRITE or ESCALATE.
   - Linked to a bug fix in history: KEEP or STRENGTHEN (BUG_REGRESSION_KEEP).
   - Sole killer of a non-equivalent, non-arid mutant, or essential in the reduced cover: KEEP or STRENGTHEN.
   - Only test covering some lines or branches: KEEP or STRENGTHEN.
1. Cannot fail (or checks too little) AND a contract exists (spec, ticket, caller, security rule): STRENGTHEN or
   REWRITE from the contract.
2. Brittle (asserts internals) AND a contract exists: REWRITE to the observable outcome.
3. Mocked data layer hides the behavior under test (query shape, tenant filter, constraint, transaction):
   REWRITE AS INTEGRATION on real Postgres.
4. Cannot fail or brittle AND a **positive** statement that the subject is trivial, dead or unreachable from any public
   path: DELETE (Tier 2/3 only, per-item human yes).
5. Behavior duplicate at the same level with both tests cited and the keeper's assertion quoted: MERGE (parameterize)
   or delete the weaker replay.
6. Slow high-level test duplicating a proven lower-level test: DEMOTE (keep only the wiring the lower level cannot see).
7. Otherwise KEEP.

## Verdicts

| Verdict | Required evidence (all) | Forbidden shortcuts |
|---|---|---|
| KEEP | a red probe or a unique/essential kill; refactor probe green; stable over 5 runs and 3 seeds; Tier 0/1 has both the allow and the deny case | keeping because "it passes" or coverage is high |
| STRENGTHEN | oracle stated from spec, ticket or domain rule (quoted); a survivor or probe shows the gap; after the change it is red on the mutant and green on restore; 5 stable runs | asserting the mutated operator or literal itself; writing the expected value from current output; one new test per survivor (agents produce duplicates and over-specified tests that way) |
| REWRITE | refactor probe turned it red while behavior was unchanged, or history shows edits on pure refactors | rewriting to fit the current output; splitting only to satisfy a lint count |
| REWRITE AS INTEGRATION | reverse mutation of the SQL or filter (drop `WHERE tenant`) leaves the mocked test green; a real-DB harness exists (`dev-e2e-test`) with two tenants | deleting the mock test without the integration twin; SQLite or in-memory DBs; keeping the mock as the only tenant evidence |
| MERGE | kill vectors equal or nearly so (or manual proof of identical protection); unique assertions of the donors kept; replay gate passes | merging across levels; merging a critical test into an unlabeled one; judging by coverage equality |
| DEMOTE | lower-level test proven red on the same mutants | demoting e2e of login, role-based access, tenant switch or payment screens |
| QUARANTINE | rerun evidence (order-dependent or not), owner, ticket, expiry; still runs non-blocking | blanket retries; quarantining Tier 0/1 without an equivalent blocking test |
| DELETE | cannot fail even for the behavior it names (probe output) AND a positive no-contract statement, or exact duplicate with proven equal kills, or tests removed code, or change-detector with no user-visible contract, or obsolete snapshot; plus: not Tier 0/1, no bug-fix link, verifier agrees, per-item human yes, replay gate clean, per-file coverage unchanged | deleting because slow, to hit a target, because "no caller found", because it never failed, or in a PR with production changes; deleting the only spec of a production file without dealing with that file |
| ESCALATE | finding with a repro | weakening, deleting or "fixing" it |

## Probes (how evidence is produced)

Run probes only in the task workspace, clean tree, one change at a time, restore by recorded paths and confirm with
`git diff --exit-code`.

- **Reverse mutation**: break the production line the test claims to protect (negate a condition, return a constant,
  delete a statement, drop the tenant filter); run only that spec. Green means the test cannot fail for that behavior.
- **Refactor probe**: rename a private method, inline a helper, reorder independent calls. Red means brittle.
- **Red-green for new or rewritten tests**: passes on current code, fails with the expected message on the mutant or
  reverted fix hunk, passes after restore, then 5 runs. A security fix is checked against the pre-fix commit.
- **Bug replay before a deletion batch**: for the last bug-fix commits touching the module, revert the fix in a scratch
  copy and confirm the reduced suite still goes red.

## Severity of a finding (by what the code under test does)

| Level | Meaning |
|---|---|
| S0 | the test can pass while authn, authz, tenant isolation, a signature, crypto or the payment rail gate is broken; or a confirmed vulnerability |
| S1 | cannot-fail or missing test on money, payouts, state machines, idempotency, PII or encrypted fields; a test that pins vulnerable behavior |
| S2 | cannot-fail or brittle business-logic test; a flaky blocking test; a mocked DB hiding query bugs outside Tier 0/1 |
| S3 | logging, presentation, duplicates, smells with no escape path |

## References

- `references/smells.md`: the smell catalog with detection and severity, AI-written test failure modes.
- `references/judge-rubric.md`: the questions, the judge rules and the output JSON schema.
- `references/survivor-triage.md`: what to do with each surviving mutant, equivalent-mutant checks.
