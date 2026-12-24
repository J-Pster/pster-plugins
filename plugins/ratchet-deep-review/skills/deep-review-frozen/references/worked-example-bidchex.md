# Worked example: BidChex, December 2026

One full run of this plugin over three repos (NestJS backend, Angular frontend, Expo mobile). The numbers are real;
use them to size a run and to recognise the failure modes below before they cost a round.

## Scope and tiering

| Repo | Baseline | Before | After | Removed |
|---|---|---|---|---|
| backend | `lint-baseline.json` (oxlint) | 2081 | 1511 | 570 |
| backend | `lint-baseline.boundaries.json` (dependency-cruiser) | 318 | 284 | 34 |
| backend | `lint-baseline.text.json` | 13 | 13 | 0 (style tier) |
| frontend | `lint-baseline.json` | 262 | 71 | 191 |
| frontend | `lint-baseline.stylelint.json` | 6351 | 6351 | 0 (style tier) |
| mobile | `lint-baseline.json` | 432 | 225 | 207 |

1,002 entries left the baselines through `lint:update`, none grew. Excluded on purpose: the schema tier (backend
`bidchex/*` entity rules, about 1,300 entries; every fix is a schema change that needs the owner), the style tier
(stylelint, mobile spacing, em dashes) and import cycles (271 entries reviewed by one sweep, zero real bugs).

## Orchestration that worked

- Round 1: 24 lanes cut by rule family and module (money, authz and secrets, deep links, then type-safety slices),
  each lane = one worker, then a fresh read-only reviewer, then one follow-up when the review asked for changes
  (6 of 24 lanes needed it). Workers edited one shared worktree per repo; lanes never shared files.
- Variant sweeps in parallel with round 1: tenant scoping per entity (3 chunks), public routes, authz gaps from
  `route-inventory.mjs`, import cycles. Every finding got one or two refuting verifiers; 1 of 18 was refuted.
- Round 2: every change a lane could not make alone (a shared constant, a leaf types file, a cross-module dedupe)
  was collected from the round 1 `shared_changes` and `blocked` fields into 7 tasks, run one worker at a time per
  repo so two workers never edit the same shared file. This unblocked 106 deep-link scheme entries, moved
  TypeORM out of 8 controllers and finished the dedupe work.
- The orchestrator alone ran `lint:update`, the per-rule delta check and the full gates.

## What it found

Confirmed and fixed with a regression test first (severity medium unless noted):

- A messaging drafts folder query loaded every tenant's sent outbound emails (cross-tenant read).
- The Mailgun inbound webhook checked the HMAC but not its age and had no single-use token claim (replay).
- A public vendor ACH link could overwrite the bank account of a vendor that had already claimed its profile.
- Inbound email lookups by id and message id were not scoped to the organization.
- Task comment update and delete did not check that the comment belongs to the task in the path (IDOR).
- Two money routes lacked `@RequireStepUp(MONEY_MOVEMENT)` that their sibling routes had.
- A Checkr webhook claim was not released when the handler failed, so the redelivery was dropped.
- A legacy controller exposed an integration config without the scoped permission (deleted after checking that
  web and mobile only call the scoped routes).
- Money: batch totals coerced with `Number()` instead of the strict bigint parser; 57 frontend raw cents conversions
  moved onto one money util.

Blocked for the owner: a static-secret internal endpoint whose callers live in Lambdas and IaC, a plaintext
non-expiring notification token (schema change), entity type fixes, lint-kit rule message fixes.

## Failure modes seen, and the guard against each

1. **Ledger records batched per file.** Workers wrote one record for "x56 no-unsafe-* in this spec", often with no
   line. 15 of 329 records could not be validated (no file:line evidence) and coverage reads low even where the
   baseline emptied. Ask for one record per (file, rule) with `scope: "file-rule"` and at least one cited line.
2. **A baseline shrunk where `node_modules` is a junction.** A shrink measured in a multi-repo workspace dropped
   dependency-cruiser entries for `controller-no-typeorm` and `controller-no-cloud-sdk-or-jwt`, because the
   resolved paths no longer started with `node_modules/`. The violations were still there and `main` went red.
   Before trusting a boundaries shrink, check that `node_modules` is a real directory, and diff the shrink per rule.
3. **Architecture specs with allowlists.** Fixing `Number(cents)` made five entries of a money-rules allowlist
   stale, and the spec fails on stale exemptions. After a fix, grep the spec suite for the file name and prune.
4. **Mocks that miss the new call.** A role check moved from a name comparison to a lookup of the seeded system
   role; a spec's fake repository had no `findOne`. Run the related specs of every caller, not only the edited file.
5. **Workflow guards scan `args`.** A task list with apostrophes in the Workflow `args` broke the guard's string
   blanking and the launch was refused. Embed the task list in the script file.
6. **Snapshot and environment drift that predates the run.** A public-routes snapshot missing a dev route, a mobile
   font-scale test and 14 chunk budget caps were already red on `main`. Run the gates on the base commit first
   (a clean `git archive` copy is enough for a build) so the run does not get blamed or block on them.
7. **Behaviour changes hidden in a lint fix.** Removing a static-key fallback in a guard is correct only when the
   caller already signs with IAM; verify in the caller's repo before keeping it.
