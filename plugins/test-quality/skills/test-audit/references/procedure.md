# Audit procedure in detail

Read with `../SKILL.md`. Commands and scripts live in the `test-evidence` skill; the verdict rules in `test-verdict`;
the security matrix in `test-security-audit`.

## Roles

| Role | Does | Writes | Model |
|---|---|---|---|
| ORCHESTRATOR | ledger, risk tiers, gates, owner questions, batching | ledger | strong |
| MEASURE | runs scripts only: baseline, repeats, coverage, Stryker, git stats, static scan | `evidence/<repo>/<module>.json` | scripts, cheapest model to wrap them |
| JUDGE | reads evidence, test and code; proposes a verdict per test with cited evidence; read-only on the repo | `verdicts/<module>.json` | strong |
| VERIFY | adversarial second opinion; fresh context; sees evidence, not the judge's reasoning | `verified/<module>.json` | strong, ideally a different model class from JUDGE |
| EDIT | applies approved verdicts in the task workspace, test files only | commits, PR | cheapest that is sufficient |

## Risk tiers

Assign by path and content, then have the owner confirm the tier of the top modules.

| Tier | What | Typical BidChex signals (verify per repo) |
|---|---|---|
| 0 | authn, authz, tenant scoping, permission service, Cognito/JWT verification, webhook signatures, KMS-encrypted fields, PII exposure, payment rail gate (`cardPaymentsAvailable`, `PayDuesRail`), service-to-service IAM auth | guards, permission service, `common/security`, auth lambdas, Stripe/Twilio/QBWC/UniFi webhook handlers, encrypted-columns registry |
| 1 | money arithmetic, fees, payouts, NACHA, Stripe Connect state, state machines, idempotency of SQS and webhook handlers | billing, payments, ach, bids, payouts, fines |
| 2 | domain logic, CRUD plumbing, UI behavior | services, controllers, components, hooks |
| 3 | wiring, presentation, logging, DTO shapes | modules, mappers, styles |

## Phases

### Phase 0: freeze and set up (once per repo)

- Inputs: repo at a green commit in the main checkout (read-only) or the task workspace.
- Do: record the SHA; run the suite twice with `--randomize` (Jest) or `--sequence.shuffle` (Vitest) and once in
  default order; save the JSON results and per-test durations. Write threat-model notes: assets (PII, bank data,
  payments, UniFi PINs, mailbox credentials), actors (homeowner, board, manager, vendor, admin, lambdas, webhook
  senders), trust boundaries (API Gateway authorizer, Cognito, IAM-signed service calls, SQS, Stripe Connect).
- Ask the owner the Phase 0 decisions in `../SKILL.md`. Also ask whether tenant isolation relies on Postgres RLS or
  only on application filters; it changes which security tests are Tier 0 evidence.
- Stop: baseline red or order-dependent. A red test becomes a RED_ON_BASELINE finding (never edited); per-test coverage
  and mutation results are invalid until the baseline is deterministic.

### Phase 1: inventory (deterministic)

- List tests with every runner config the repo has and take the union: backend has `jest.config.cjs`,
  `jest.unit.config.cjs`, `jest.integration.config.cjs`, `jest.push.config.cjs` and `test/jest-e2e.json`; frontend has
  the unit runner, Cypress and Playwright configs. Reconcile with git: `inventory-reconcile.mjs`. A tracked spec that
  no runner lists is a NEVER_RUN finding.
- Count tests, not files (`.each` expands; `jest-expo/universal` multiplies by platform). Stable test id = repo +
  relative path + describe chain + title (+ index for duplicates).
- Mark skipped, todo, focused, obsolete snapshots (`snapshot.unchecked` in Jest JSON), duplicate titles, identical
  files, and the config surface that changes results: `retryTimes`, Vitest `retry`, Playwright `retries` without
  `failOnFlakyTests`, Cypress `retries`, ignore patterns, `forceExit`, `passWithNoTests`, custom `setupFiles`,
  `globalSetup`, reporters, `testRunner` overrides.
- Obsolete tests (tests of deleted or renamed symbols) form the lowest-risk first deletion batch.
- Stop: runner count and git count disagree beyond the explained set.

### Phase 2: static triage (deterministic, cheap)

- `smell-scan.mjs` on each repo, then an audit-only ESLint config (`test-evidence/references/commands.md`). Report the
  denominator ("N of M tests examined, K cannot fail by construction"). A run that examined 0 files is a failure.
- Static hits are hypotheses with file:line and rule id. They prioritize Phase 3; they never decide a verdict alone.
- Per-directory ratios matter for security: the share of e2e files overriding auth guards, of specs mocking the
  TypeORM repository without an integration twin.

### Phase 3: evidence per module (expensive, parallel by module)

1. Flake: 5 repeat runs plus 3 random-order seeds. Integration specs that share Postgres need a reset or a dedicated
   database per run; cap repeats by module size. Classify order-dependent vs non-order-dependent.
2. Coverage per spec file to build the test-to-code map and find holes. Per-test coverage only inside suspect clusters.
3. Mutation: smoke run, pilot, then the module (`test-evidence/references/stryker.md`). Compute `kill-matrix.mjs`.
4. Git: `git-cochange.mjs` (co-change ratio, snapshot churn, bug-fix-linked commits).
5. CI history if it exists. No history means "not measured".
- Output per test: duration, flake outcome, covered files, kills, unique kills, essential in the reduced cover,
  covered-but-no-kill flag, smells, churn, bug-fix links, tier. Per module: survivors clustered by file and line.
- Stop: more than 5% of the module's tests flaky (fix or quarantine first), or the Stryker smoke run fails.

### Phase 4: judge

Input: evidence slice, test code, code under test, ticket or spec when known, the rubric in
`test-verdict/references/judge-rubric.md`. Output JSON per test with verdict, reason code, evidence refs. A verdict
without evidence refs is auto-demoted to KEEP. Check setup inheritance (`beforeEach`, `setupFiles`, shared app
bootstrap) before flagging missing isolation or validation. At most the 7 worst findings per file unless asked.

### Phase 5: verify

- Script recheck first: re-run the kill-set computation, grep that quoted lines exist, `git apply --check` any proposed
  diff, demote comment-only diffs.
- Then the VERIFY agent, told to steelman the test as valuable and to assume the judge is wrong. Evidence-backed
  disagreement is DISAGREE_EVIDENCE; unsupported doubt is DISAGREE_CONCERN. Both route DELETE and MERGE to ESCALATE.
- LLMs can reject a deletion; they never certify one alone.

### Phase 6: human gate

`AskUserQuestion (or ask in plain text in harnesses without it)` with ranked findings, verdicts, evidence and tiers. DELETE and MERGE need a per-item or
per-small-batch yes. Security findings go first; a fix that changes a security boundary, a shared default or the
schema is presented as root cause, options and trade-offs, never coded by a worker.

### Phase 7: edit

Approved rows only, in the task workspace, test files only (path allowlist). Per change: red-green proof for new or
rewritten tests, 5 stable runs, `smell-scan.mjs` on the rewritten files (a rewrite must not trip the scanner),
`test-diff-gate.mjs` against the base, the replay gate after deletions (`mutant-replay-diff.mjs`), per-file coverage
not lower than its baseline in Tier 0/1, then the repo checks. One PR per module and verdict class; commit locally,
push only on request.

### Phase 8: lock in

Keep the pre-audit suite runnable on a schedule for a shadow window; if it catches something the pruned suite misses,
restore the test (`git show <sha>:<path>`) and record the miss (target for Tier 0/1: zero misses). Install ratchets
(`guardrails.md`).

## Ledger

Columns: id, repo, module, tier, level (unit, integration, e2e, component, property, contract), runtime, flake status,
covers, kills, unique kills, essential, smells, oracle source, churn, bug-fix links, verdict, reason code, evidence
refs, verifier result, human decision, PR, status.

Status flow: PENDING, MEASURED, JUDGED, VERIFIED, APPROVED, EDITED, PR_OPEN, MERGED, RESTORED.

Reason codes: CANNOT_FAIL, NO_ASSERT, MOCK_ECHO, MIRROR_FORMULA, CHANGE_DETECTOR, FRAMEWORK_TEST, DUP_OF:<id>,
DEAD_CODE, OBSOLETE_SNAPSHOT, SKIP_STALE, FLAKY_OD, FLAKY_NOD, OVERMOCKED_DB, NEEDS_INTEGRATION, WEAK_ORACLE,
SECURITY_GAP, BUG_REGRESSION_KEEP, RED_ON_BASELINE, NEVER_RUN.

## Isolation and cost

- One EDIT worker per module, test-file path allowlist checked by the diff gate.
- Integration and e2e specs share one Postgres: each worker that runs them gets its own database or schema and ports
  (`svc.mjs` slots), or the results show false flakes and false Stryker kills.
- Stryker `concurrency` about half the cores per worker; CPU contention creates false Timeout kills.
- Never a whole-repo mutation run by default: smoke, pilot, then risk-ordered module waves, at most one baseline and one
  verification run per module.
- Record judge tokens per test in the pilot and extrapolate before scaling to roughly 3,400 spec files.
