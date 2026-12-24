# Where each verification runs (and what it costs)

**When to read this.** Read it when you decide in which layer a new check belongs (pre-commit, pre-push, CI, a nightly
job), when a check is slow, or when a CI job does not seem to run for the people it should protect.

## Principle

Put each check in the cheapest layer that still runs BEFORE the change matters, and always also in CI, the layer that
cannot be skipped (P45). A local hook can be bypassed with `--no-verify`; CI cannot. A slow check in a fast layer teaches
people to bypass the layer.

## Placement table

| Check | Cost | Layer | Notes |
|---|---|---|---|
| Inventory, contract, copies, snapshot, feature map (this plugin's scripts) | under 1 s each, no build | pre-commit or pre-push, plus CI lint job | run only the ones whose inputs changed in pre-commit |
| Property tests | seconds at 200 runs | pre-push (as part of the unit suite), CI at 2000 runs | `PROPERTY_RUNS = CI ? 2000 : 200` |
| Stateful and replay tests | seconds to tens of seconds | unit suite | same run-count convention |
| Full unit suite | minutes | pre-push with a watchdog, plus CI | see below |
| Seed matrix of the unit suite | 3 x unit suite | CI only | fixed seeds plus one random seed, each a required check |
| Migration replay on an empty database | tens of seconds | CI on pull request AND on push to the default branch | same database major as production |
| Mutation testing | slow | CI, incremental, critical modules | `mutation-testing.md` |
| TLA+ models | seconds to minutes | CI job, path-filtered to `specs/` | `formal-verification.md` |
| Runtime verification with a browser | minutes | on demand, plus the post-deploy sanity job | feature-map check stays in the fast path |
| Post-deploy sanity | minutes | after deploy | blocks "done", not the merge |

## Pre-push with a watchdog

A full test suite can take minutes and a hung worker can stall a push for tens of minutes. Wrap the suite in a runner that
kills the whole process tree after a timeout (about 10 minutes) and prints where it hung. Two more rules for the hook:

- "Baseline can shrink" is a WARNING in pre-push, not an error: other agents' uncommitted fixes live in the same working
  tree (multi-agent reality, P10). CI is where the strict check lives.
- Print the failing test's name and the replay command at the end, where the agent reads it.

## Migration replay (the empty-database job)

Purpose: prove the whole migration chain builds from nothing, and that the models match the migrated schema.

1. Start the SAME database major version as production (a replay on a different major proves little).
2. Install, run the migration guard in CI mode (checks only migrations added by this change, diffed against the base sha).
3. Run the "build from scratch" command: create a scratch database, run every migration, drop it.
4. Create a fresh database, run the migrations, then run the tool's "generate and check only" mode; it must exit non-zero and
   print the SQL if the models still differ (and write no file). Drift here is what makes the next `generate` emit
   unrelated drops.

Template: `templates/migration-replay.yml`. Use the tool's real commands for Prisma, Flyway, Alembic, Rails or TypeORM; only
the commands differ.

## Triggers: pull request AND push

A job that only runs on `pull_request` does not protect a team that pushes straight to the default branch (P20). Give
every job that guards the default branch a `push` trigger on that branch, with path filters to keep it cheap, and fall
back to the previous commit (`github.event.before`) as the base sha when there is no pull request. Add a concurrency group
so a newer run cancels an older one on the same ref.

## Required checks

A check that is not required in branch protection is advice. Make these required: the unit job (a single compile error
in one spec can otherwise block the whole suite silently), each seed-matrix leg, the lint job, the migration replay where
migrations change. Add a separate type-check of spec files if the build does not compile them.

## Cross-repo checks in CI

Checks that need a sibling repo (feature-map parity, fixture `cmp`) check the sibling out with a read-only token. Make the
sibling REQUIRED with an explicit option so a missing sibling is never silently skipped (P55). Known limit, written in the
CI comment: the sibling is its default branch, so a change touching both repos passes only after the other merges; merge in
dependency order.

## Cost notes

- Verification dominates the useful token budget, but not the CI budget: keep the fast scripts in the lint job so they run
  on every push for a few seconds.
- Heavy suites flake under load (timeouts that are not real failures when a build runs beside them); run them serially and
  alone before calling a failure real (P84).
- Property run counts, mutation scope and matrix width are the three cost dials; turn them per layer, never globally.

## Documented gates must exist

Before documenting a gate in a rules file, check that it exists in the checkout (a service CLI, a mirror directory, a
script). A documented check that is not there is worse than none (P47). `trust-coverage` reports which repos actually have
which gate.
