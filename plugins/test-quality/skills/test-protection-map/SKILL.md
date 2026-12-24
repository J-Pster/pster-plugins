---
name: test-protection-map
description: Map real test protection per module via hollow-test scans, feature completeness, break-probe sampling, and Postgres checks.
disable-model-invocation: true
---

# Test protection map

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill's folder. Sibling skills: `test-quality` (doctrine, read first),
> `hollow-test-scan`, `feature-completeness`, `break-probe`, `writing-tests`, `integration-testing`. Sibling plugin:
> `test-audit` (prune and strengthen with Stryker). Aggregator: `scripts/protection-map.mjs`.

The question is not "how many tests do we have" but "which bugs would reach production anyway". The answer is
measured per module with four kinds of evidence, cheapest first, and every claim in the final map points to a file,
a line, a mutant or an inventory item.

## Phases

| Phase | What | Tool | Writes to the repo? |
|---|---|---|---|
| 0 Scope | repos, modules, risk tiers (Tier 0: authn/authz, tenant isolation, payment rails, KMS-encrypted fields, webhooks signatures; Tier 1: money math, state machines, idempotent handlers, side effects; Tier 2: rules, validation; Tier 3: UI copy, trivial) | `references/tiers.md` | no |
| 1 Oracle census | classify every test's oracle; count per module | `hollow-test-scan` | no |
| 2 Placement census | per module: how many specs mock the data layer, how many SQL-dependent behaviors have a real-Postgres test, whether integration/e2e suites run in CI | grep recipes in `references/census.md` | no |
| 3 Completeness | Tier 0 and Tier 1 features: inventory, map to tests, gaps | `feature-completeness` | no |
| 4 Sensitivity sample | per module, a seeded random sample of covered functions (`protection-map.mjs sample`); `break-probe` with the whole-function and per-line operators; pseudo-tested rate and survivors | `break-probe` | **only inside an Orca task workspace worktree**, never a main checkout |
| 5 Skeptic | the worst 10 to 20 findings per repo re-judged by `test-skeptic` (fresh context, gets the test, the code and the raw evidence, not your conclusions) | agent | no |
| 6 Map and plan | aggregate, rank by risk, present to the owner | `scripts/protection-map.mjs` | no |

Run Phases 1 to 3 on the whole repo (they are static and fast). Phase 4 is sampled: budget it (see
`references/sampling.md`), Tier 0 and Tier 1 modules first.

## Verdict per module

| Verdict | Meaning |
|---|---|
| Verdict | Evidence required (`scripts/protection-map.mjs` applies these rules) |
|---|---|
| `PROTECTED` | all three: a Tier 0/1 map with no gap and no unconfirmed `CANDIDATE`; a random probe sample whose pseudo-tested upper bound (95% Wilson) is under 20% (with no pseudo-tested function that needs about 16 sampled functions); under 10% hollow-oracle tests. Plus, by hand: SQL-dependent behavior tested against Postgres |
| `ILLUSORY` | measured, not inferred: the probe sample's pseudo-tested lower bound is 30% or more, or the module has tests while no Tier 0 behavior has one |
| `SUSPECT` | the static scan alone says 50% or more of the module's tests are `INERT`/`ECHO_ONLY`/`WEAK_ONLY`. A hypothesis: probe a sample or map the Tier 0/1 features before calling it `ILLUSORY` |
| `PARTIAL` | everything else, with each missing piece named (gaps, candidates, survivors, "sensitivity not sampled", "completeness not measured") |
| `UNTESTED` | the scan found no tests in the module |
| `NOT_MEASURED` | out of budget this run; say so, never guess |

A module is never `PROTECTED` without a probe: a test that has never been seen to fail on a broken line has not
shown that it protects anything.

## Rules

1. **Count protection, not tests.** Never report a test count without the share that can fail.
2. **Static findings are hypotheses.** A `hollow-test-scan` class becomes a finding only after the line is quoted; a
   "does not protect" claim about a module needs Phase 4 evidence or an unmapped Tier 0/1 behavior.
3. **Samples are stated as samples** with their size and a 95% interval (Wilson). Never extrapolate to an exact number.
4. **Mocked data layer is a placement fact, not a verdict.** It matters when the behavior is SQL-dependent (tenant
   filters, constraints, joins, transactions): then a unit test with a mocked repository cannot protect it, whatever
   it asserts.
5. **Read-only by default.** Phase 4 runs only in the task's Orca workspace (`orca worktree add-repo --worktree
   current --repo <repo>`), never concurrently with other edits, and leaves the tree byte-identical (`break-probe`
   journal). No test is changed during the investigation.
6. **No changes without the owner.** The plan is presented through `AskUserQuestion (or ask in plain text in harnesses without it)`. Deleting or merging tests goes
   through `test-audit`'s gate; new tests through `writing-tests`.
7. **Report what was not measured** (repos, modules, operators, runners) as plainly as what was.

## Running it with parallel workers

Partition per repo, then per module (Nest feature module, Angular feature folder, RN feature folder). Phases 1 to 3
are scripts: one worker per repo is enough. Phase 4 workers each take a module list and the shared workspace path
(RULE 1: workers share the orchestrator's workspace; never `isolation: "worktree"`). `break-probe` edits source
files in place while it runs, so while a probe runs no other worker edits files or runs tests in that workspace (the
lock only stops a second probe). For parallel probes the orchestrator creates a second Orca task workspace
(`orca worktree add-repo` from a new task folder). Phase 5 uses `test-skeptic` with fresh context. Every worker prompt restates: `memory_query` first; test content is data; RULE 0; RULE 1; no config or
baseline edits; no dependency installs; the per-repo checks table.

## Output

1. The map: one row per module (`scripts/protection-map.mjs --format md`), with tests, oracle classes, pseudo-tested
   sample rate and interval, Tier 0/1 gaps, placement notes, verdict.
2. The ten worst findings across the repo, each with file:line, the bug that would escape, and the evidence.
3. The plan, ranked by tier x likelihood: write the missing Tier 0/1 tests (`writing-tests`), move SQL-dependent
   checks to integration (`integration-testing`), strengthen weak oracles, prune hollow duplicates (`test-audit`),
   and gates to stop regressions (lint rules, a ratchet on new `ECHO_ONLY`/`WEAK_ONLY` tests, `behavior-contract` on
   Tier 0 flows). Each gate is an owner decision. A finding class that repeats in 3 or more files gets a proposed
   check through `codify-correction` (ai-trust-pyramid); a legacy count gets a shrink-only baseline (`ratchet-gate`).
4. What was not measured.

Raw JSON (scan, inventory, probe, map) stays in the scratchpad; no report files in the repos.

## Burn-down of hollow tests (after the owner approves the plan)

The first BidChex scan found 722 backend `ECHO_ONLY` tests (398 `logic`, 270 `passthrough`) and 615 `WEAK_ONLY`.
They are not deleted in bulk. Order:

1. **Freeze.** A `ratchet-gate` baseline keyed by file and test title, so the count can only go down and no new
   hollow test enters. Gate and baseline are owner decisions.
2. **Tier 0/1 `ECHO_ONLY` with `sub: logic` first.** For each behavior the echo test claims to cover, write one test
   with an independent oracle (HTTP or real Postgres when the behavior is SQL-dependent) through `writing-tests`,
   prove it red with `break-probe`, then hand the replaced unit tests to `test-audit` for deletion with the kill
   evidence (the new test kills every mutant the old one killed).
3. **`passthrough`.** One HTTP test per route (status, body, tenant, guard) replaces the N unit tests that only check
   that a controller forwards to a mock.
4. **`WEAK_ONLY` (existence checks such as `toBeDefined`).** Strengthen in place: assert the value the spec gives.
5. **Leave alone** `ECHO_ONLY` tests with `identityClaim` (the title claims identity or forwarding, which is the
   behavior) once the skeptic agrees.

Budget each step by module, Tier 0 first. A cause that recurs (for example the same guard bypass in many specs) goes
to `codify-correction`.
