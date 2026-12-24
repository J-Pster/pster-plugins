---
name: pyramid-verify
description: Add verification beyond lint via property-based, stateful, contract, route-inventory, and security-decorator snapshot tests.
---

# Pyramid verify

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

Lint and types judge one file at a time. Verification judges behavior and agreement between things: a ledger that
must net to zero, a webhook delivered twice, a route table and an API gateway that must list the same endpoints, a
constant copied into two repos. This skill picks the right shape for the question, gives a script for the shapes that
are pure file comparison, and a procedure for the ones that are tests.

## When to use

- A rule is about values, ordering, duplicates or state, not syntax (lint cannot see it).
- Two sources of truth must agree (routes and gateway, backend enum and client enum, code and docs table).
- A discoverable set must be registered somewhere (every webhook, every public route, every feature flag).
- Files are copied between repos and must stay byte-identical or contain the same extract.
- An agent wrote tests and you need evidence they can fail.

Not for a rule a lint rule or type can state (use `codify-correction`). Not for a judgment call.

## Choose the shape by the question

| The question | Shape | Tool or reference |
|---|---|---|
| Does this math or value logic hold for all inputs? | property test | `references/property-testing.md`, `templates/property/` |
| Does ordering, duplicate delivery or multi-step state break it? | stateful test plus negative control | `references/stateful-and-negative-control.md` |
| Must every discovered item be registered with a reason? | inventory with known-gap ceiling and canary | `scripts/inventory-check.mjs`, `templates/inventory.config.json` |
| Do two sources of truth agree? | contract with a two-sided allowlist | `scripts/contract-diff.mjs`, `templates/contract.config.json` |
| Is a security decorator or policy right on every route? | rules table plus JSONL snapshot | `scripts/snapshot-check.mjs` |
| Are files copied between repos in step? | copies manifest | `scripts/copies-check.mjs`, `templates/copies.manifest.json` |
| Do shared constants agree across platforms? | one fixture plus a byte-identical check | `references/contract-and-inventory.md` |
| Do user flows work on screen, on both platforms? | runtime verification with a feature map | `references/runtime-verification.md`, `scripts/feature-map-check.mjs` |
| Is a narrow ordering or protocol bug recurring? | formal model, only with conformance | `references/formal-verification.md` |
| Are the tests themselves any good? | mutation proof | `references/mutation-testing.md` |

The four skeletons behind this table (ratchet, inventory with ceiling, contract with allowlist, mutation proof) are
described with worked instances in `references/verification-shapes.md`. Read it first when unsure.

## Procedure for tests (property and stateful)

1. **Extract the pure logic first.** A property cannot run against a function that reads a database. Move the math or
   decision into a pure function (money split, late fee, allocation, state transition) and test that; keep the
   orchestration thin.
2. **Write an independent reference model.** A deliberately naive implementation (a loop instead of the clever
   formula) that the real code must agree with. Properties compare the two, not the code with itself.
3. **Pick properties from the catalogue**: conservation (parts sum to the whole), bounds, monotonicity, order
   independence, idempotence under duplicate delivery, reference equality. Details in `property-testing.md`.
4. **Scale run counts to the place**: `PROPERTY_RUNS = CI ? 2000 : 200`, print the seed and the failing path so any
   failure replays (`templates/property/property-runs.ts`).
5. **Add a negative control.** Remove the guard the test protects and require the property to FAIL. A control that
   passes means the test is vacuous (`stateful-and-negative-control.md`).
6. **Turn every real failure into an example test** before fixing, so it stays a regression.
7. **Fix a defect once and enforce it by a check** (a strict parser plus a lint rule), not by another test per call site.

## Procedure for file comparisons (inventory, contract, copies, snapshot, feature map)

1. Copy the matching template from `templates/` into the repo (`.trust-pyramid/inventories/`,
   `.trust-pyramid/contracts/`, `copies.manifest.json`), fill the discovery command or glob.
2. Run the script. Setup errors exit 2, policy failures exit 1; every failure prints the next action.
3. Record the REAL state: list today's gaps in the registry or allowlist with a reason, set the ceiling to the true
   count, and lower it on every fix (never raise it to make a run pass).
4. Wire the script into the fast lane (pre-push and the CI lint job), see `references/ci-placement.md`.
5. Prove each script can fail: break one entry on purpose, see the exit code 1, restore it.

Commands:

```sh
node ${CLAUDE_SKILL_DIR}/scripts/inventory-check.mjs --config=.trust-pyramid/inventories/webhooks.json [--json]
node ${CLAUDE_SKILL_DIR}/scripts/contract-diff.mjs   --config=.trust-pyramid/contracts/routes-vs-gateway.json [--json]
node ${CLAUDE_SKILL_DIR}/scripts/copies-check.mjs    --manifest=copies.manifest.json [--json]
node ${CLAUDE_SKILL_DIR}/scripts/snapshot-check.mjs  --snapshot=security.snapshot.jsonl --generate="node tools/dump-security.mjs" [--review]
node ${CLAUDE_SKILL_DIR}/scripts/feature-map-check.mjs --config=.trust-pyramid/feature-map.config.json [--json]
```

All scripts are zero-dependency Node (version 20 or later) and take `--help`.

## Evidence standards

A verification claim needs evidence a reader can rerun:

| Claim | Evidence that counts |
|---|---|
| "The property holds" | the seed, the run count, the reference model, and a passing negative control |
| "Every X is registered" | the discovery count, the canary found, the ceiling, the stale list empty |
| "The two sources agree" | the contract output with `unlisted` and `stale` both empty |
| "The flow works on screen" | a screenshot of the feature, console and network summary, per user type |
| "The model is verified" | the model run, the mutant run that fails, and the conformance note |
| "The tests are strong" | a mutation score on the changed files, or a mutation proof per check |

"I read the code and it looks right" is not evidence. A pass produced by a check that cannot fail is not evidence.

## Fail-loud rules

- A missing input FAILS. A discovery that finds zero items fails (a broken glob must never read as "all good").
- A canary (one item that must be discovered) and a `minCount` guard every discovery.
- Allowlists and registries are two-sided: an entry with no matching item is STALE and fails, so lists shrink with the code.
- The one explicit escape hatch (if a script has one) logs a warning and is itself covered by a test.
- Exit 2 is a tool or setup error and is never read as clean.
- An extractor with a blind spot (a second routes array, an aliased component) must fail, not skip.

## Honest-state rule

Record the real number of gaps today, set the ceiling to it, lower it on every fix. A ceiling set above the real count
hides regressions; a gap hidden as "not applicable" removes the pressure to fix it. When a decision belongs to a
person (what to protect, what to allow), write it in the spec header and leave it to them; an agent author does not
decide behavior.

## Placement

Fast scripts run in pre-push and the CI lint job. Property and stateful tests run in the unit suite with CI-scaled
counts. Seed matrix, migration replay, mutation and formal jobs run in CI only. Full table, watchdog and trigger rules:
`references/ci-placement.md`.

## Guardrails for the agent running this skill

- Verification comes from a separate pass than authoring: the agent that wrote the code does not approve its own tests.
- Never edit a ceiling, allowlist or baseline upward to make a run pass; fix the cause or stop and report.
- Do not start formal verification before the foundations (lint, types, property and stateful tests) exist.
- Verify any library option or paper identifier against the installed version or the source before citing it.
- Do not use real secrets or production data in fixtures.

## Files in this skill

- `references/`: `verification-shapes.md`, `contract-and-inventory.md`, `property-testing.md`,
  `stateful-and-negative-control.md`, `runtime-verification.md`, `formal-verification.md`, `mutation-testing.md`,
  `ci-placement.md`.
- `scripts/`: `inventory-check.mjs`, `contract-diff.mjs`, `copies-check.mjs`, `snapshot-check.mjs`,
  `feature-map-check.mjs`, each with a `.test.mjs`.
- `templates/`: configs for the scripts, property-test skeletons per language (`property/`), `migration-replay.yml`,
  `feature-map.md`, `seed-matrix.md`, `pin-test.md`, `tla-spec-runner.md`, `verify-skill.md`.

## Quick start (5 steps)

1. Name the question; pick the row in the table above.
2. Copy the template; fill discovery and the registry with TODAY's real state.
3. Run it; read the failure message; fix the data, not the ceiling.
4. Prove it fails once on purpose.
5. Wire it into the fast lane and CI.
