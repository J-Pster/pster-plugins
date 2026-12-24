# Flakiness policy

A flaky test is not an oracle until it is deterministic.

## What large organizations do

- **Google**: about 1.5% of test runs flaky; almost 16% of tests have some flakiness; 84% of observed pass-to-fail
  transitions involved a flaky test. Mitigations: rerun failing tests; a "flaky" mark that reports failure only after 3
  consecutive failures ("hardly a perfect solution", it delays real breakage); a tool that **auto-quarantines** tests
  above a flakiness threshold and files a bug ("could easily mask a real race condition"); a tool that finds the change
  that altered flakiness. https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html
- **Slack (Project Cornflake)**: v1 filtered flaky *results* by history; it let genuinely failing new tests and failed
  fixes look green, so it was rolled back. v2 **suppresses execution** via an auto-PR that disables the test, links a
  Jira ticket and assigns the owning team; main-branch pass rate 19.8% to 96%, test-job failures 56.8% to 3.85%; then
  added periodic reruns in quarantine to auto re-enable.
  https://slack.engineering/handling-flaky-tests-at-scale-auto-detection-suppression/
- **GitHub**: retries a failed test three ways (same process; same process shifted in time; different host) to classify
  it as random, time-based or order-dependent; detects 90% of flaky failures; impact score; auto-opens an issue
  assigned to whoever last touched the test or code. Flaky builds 1 in 11 commits to 1 in 200 (18x).
  https://github.blog/engineering/infrastructure/reducing-flaky-builds-by-18x/
- **Spotify**: visibility alone (a per-test flakiness table) reduced flakiness 6% to 4% in two months; "Flakybot" lets
  an engineer check a PR's tests for flakiness before merge.
  https://engineering.atspotify.com/2019/11/test-flakiness-methods-for-identifying-and-dealing-with-flaky-tests
- **Fowler**: quarantine non-deterministic tests, "but fix quarantined tests quickly"; cap quarantine by count ("only
  allow 8 tests") or time ("no longer than a week"). https://martinfowler.com/articles/nonDeterminism.html
- **GitLab**: quarantine process with ownership and timelines; failing tests retried once in a separate process;
  root-cause taxonomy (state leak, dataset-specific, random input, datetime-sensitive, improper synchronization,
  unstable infrastructure). https://docs.gitlab.com/development/testing_guide/unhealthy_tests/

## Detection in Jest and Vitest

- **Vitest (plain)**: `--repeats <n>` repeats every test regardless of result; `--retry <n>` with `retry.condition`
  (RegExp) to retry only matching errors; `--sequence.shuffle` (files/tests) with `--sequence.seed`.
  https://vitest.dev/guide/cli ; https://vitest.dev/config/retry
- **BidChex frontend (Vitest through the Angular `unit-test` builder)**: none of the Vitest flags above reach Vitest.
  The builder (`@angular/build` 20.3) accepts only its own options (`include`, `exclude`, `reporters`, `setupFiles`,
  `providersFile`, `browsers`, `codeCoverage*`, `watch`, `debug`, ...) and does not read a Vitest config file. The repo
  shuffles through `VITEST_SEED` (read in `scripts/run-unit-tests.mjs` and `src/app/testing/vitest-setup.ts`), in the
  jsdom phase only; the Chromium phase keeps declaration order. Repeat by looping:
  `for i in $(seq 1 10); do npm test -- --include=<spec> || break; done`, then
  `VITEST_SEED=<n> npm test -- --include=<spec>` for 3 different seeds.
- **Jest**: `--randomize`, `--seed`, `--showSeed`, `--detectOpenHandles` (https://jestjs.io/docs/cli). No `--repeats`
  in the CLI docs: loop the CLI. `jest.retryTimes(n, { logErrorsBeforeRetry, waitBeforeRetry, retryImmediately,
  entireDescribe })`, jest-circus only (Context7, https://jestjs.io/docs/jest-object). If retries exist, set
  `logErrorsBeforeRetry: true` so the flake is visible.
- **Playwright**: `failOnFlakyTests` / `--fail-on-flaky-tests` (v1.52+) exits non-zero when any test needed a retry.
  https://playwright.dev/docs/api/class-testconfig
- BidChex today: frontend CI runs a 3-seed shuffle matrix (`11111`, `22222`, `random`; `.github/workflows/pr-checks.yml`).
  Mobile and backend CI do not shuffle.

## Policy for the plugin (and the agents that use it)

1. **New or changed test admission**: the rule in `canon.md` property 10 (10 runs with retries off, plus 3 runs with
   different shuffle seeds). Jest: loop the CLI, then `--randomize --seed <n>`; add `--detectOpenHandles` once.
   Frontend: the `VITEST_SEED` loop above. Plain Vitest: `--repeats 9 --retry 0`, then `--sequence.shuffle
   --sequence.seed <n>`. Same idea as Spotify's Flakybot (check a PR's tests for flakiness before merge).
2. **No blanket retries.** A retry added in a diff is a cheat (`RETRY_ADDED` in `test-audit`'s
   `skills/test-audit/scripts/test-diff-gate.mjs`) unless it is scoped to a named
   transient infrastructure error (Vitest `retry.condition: /ECONNREFUSED|ETIMEDOUT/`) and flaky passes are reported
   (`logErrorsBeforeRetry`, Playwright `failOnFlakyTests`). Retries never apply to unit tests.
3. **Quarantine, not suppression of results** (proposal, owner decision; not enforced today) (Slack v1 lesson): a quarantined test is moved to a non-blocking job that
   still runs every build, with **owner, ticket, reason category (GitLab taxonomy) and expiry** next to the test. Default
   expiry 14 days; cap 1% of a repo's tests or 10 tests, whichever is smaller (Fowler's count/time caps). Applied by the
   orchestrator in a dedicated commit, never by a worker (the same rule is in
   `test-audit/skills/test-audit/references/guardrails.md`).
4. **Expiry is enforced** (proposal, owner decision; no such CI check exists today): a CI check would fail when a
   quarantine entry is past its date. Expired = fix, or delete after the behavior is proven covered elsewhere (a
   `break-probe` or Stryker run showing another test kills the same mutants), never silent renewal.
5. **Tier 0/1 (auth, tenant isolation, payments, KMS fields) is never quarantined** unless an equivalent blocking test
   runs; a flaky authz test is an incident, not a chore.
6. **Fix by cause, not by symptom**: the agent must name the category (time: fake timers; randomness: seeded generator;
   order: per-test isolation/transaction rollback; async: await the condition, never `sleep`; infra: Testcontainers
   readiness). Adding timeouts or sleeps without a category is a finding (`SLEEP` in `test-audit`'s
   `skills/test-evidence/scripts/smell-scan.mjs`).
7. **A survivor or kill that changes on rerun is a flake signal**, not mutation evidence; run a shuffled pass before
   trusting a Stryker `perTest` kill matrix or a `break-probe` result.
8. **Visibility first**: a per-test flake table (runs, failures, last seen) is the cheapest intervention with measured
   effect (Spotify 6% to 4%).

---

