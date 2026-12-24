---
name: break-probe
description: Mutate source lines in place to prove tests fail on assertions, verify fail-to-pass fixes, and catch change detectors.
disable-model-invocation: true
---

# break-probe

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill's folder. Doctrine and vocabulary ("missed bug", "false alarm",
> the sixteen properties): sibling skill `test-quality` (`../test-quality/references/canon.md`).
>
> **The script, `P`.** Define it once, then run `node $P ...`:
> from this skill `P=${CLAUDE_SKILL_DIR}/scripts/break-probe.mjs`; from a sibling skill of this plugin
> (`writing-tests`, `test-protection-map`, ...) `P=${CLAUDE_SKILL_DIR}/../break-probe/scripts/break-probe.mjs`.

Reading a test cannot tell whether it fails when the code breaks. Breaking the code can. `scripts/break-probe.mjs`
(zero dependencies, Node >= 20) edits the source **in place**, runs the selected tests and restores the file
byte-identically. It answers three questions:

| Command | Question | Passes when |
|---|---|---|
| `probe` | Does this test fail, on an assertion, when these lines break? | no `SURVIVED` mutant (exit 0) |
| `fail-to-pass` | Does this new test fail on the code before the change? | red on an assertion before, green after |
| `refactor` | Does this test stay green when the structure changes and the behavior does not? | no `CHANGE_DETECTOR` |

## Where it may run (read first)

- **Only in the task's Orca workspace worktree** (RULE 1), never in a main checkout. The script refuses (exit 2), with
  no override, any root or mutated file whose nearest `.git` is a **directory**: that is a main checkout, a worktree
  has a `.git` file. `BREAK_PROBE_DENY_SEGMENTS` can only add refusals and exists for the plugin's own tests: never
  set it.
- **Never while anything else edits or watches that worktree**: another agent, an editor, `tsc --watch`, a dev server
  with hot reload (check `svc.mjs status` for the workspace). They would read the mutants. One probe per worktree
  root (lock, exit 4 when held).
- **Unit configs by default.** A config whose name matches `integration` or `e2e` (`jest.integration.config.cjs`,
  `test/jest-e2e.json`, or a `--cmd` naming one) writes to a real database, so the script refuses it (exit 4) unless
  `BREAK_PROBE_DB_OK=1` is set **and** the effective `DB_NAME` (the process env, else `<root>/.env`) is set and is not
  the main `bidchex`. A workspace database is `bidchex_ws_<name>` (`svc.mjs` workspace slot). Run such a probe with
  `--max 6` and `--timeout`. Never against the main checkout's database. The runner gets `CI=1` and no AWS
  credentials.
- Safety without git: the journal is written before every write, files are restored in `finally` and on signals,
  each restore is verified by hash, and every mutant carries `/* break-probe-mutant */` as its last line. After a
  crash run `recover`. A file edited by someone else mid-probe keeps that edit; the probe undoes only its own
  snippet and stops (exit 4).

## Procedure

1. `memory_query` first. Name the test (spec file, optionally `--name <regex>`) and the code it claims to cover.
2. Probe one target, never a whole module by default (a large service has thousands of candidate mutants):

```bash
node $P probe --root . --test src/x/x.service.spec.ts --file src/x/x.service.ts --function chargeLateFee --json /tmp/bp.json
node $P probe ... --function LateFeeService.charge   # Class.member: a direct class member only
node $P probe ... --lines 120-148          # lines you changed or reviewed
node $P probe ... --covered-by src/x/x.service.spec.ts   # what this spec executes (jest, node-test)
node $P probe --root . --test <spec> --diff origin/main  # changed lines of every changed source file
```

   `--function name` matches any function by its own name, nested ones included: a local arrow inside a method is
   that arrow, never the enclosing method. `Class.member` matches only a direct member of that class.
3. Read the table (below). Triage every `SURVIVED` row (below). Fix RELEVANT ones by strengthening the test, one
   survivor at a time, then probe again.
4. For a bug fix or a new feature, prove the test is fail-to-pass: `node $P fail-to-pass --root . --test <spec>
   --name '<the new test>' --base <commit or tree before the change>`.
5. For every test you wrote or strengthened, run `node $P refactor --root . --test <spec> --file <source>`. A
   `CHANGE_DETECTOR` row voids the kills of that test until it asserts behavior instead of structure.
6. Report with evidence: the command, the table, the triage label of each survivor. Never a score alone.

## Reading the result

| Verdict | Meaning | Counts as |
|---|---|---|
| `KILLED` | a selected test failed on an **assertion** | protection |
| `KILLED_RUNTIME` | the tests failed only because the code crashed (an uncaught `TypeError`, a domain error nobody expected) | credited, flagged; **not** credited with `--strict` |
| `KILLED_SNAPSHOT` | the only failing oracle was a snapshot mismatch (`toMatchSnapshot`, `toMatchInlineSnapshot`, node:test `t.assert.snapshot`, Vitest) | **never** credited (rule A10); counts like a survivor |
| `KILLED_WRONG_REASON` | the suite did not run (compile error, missing module), no report, or nothing selected ran | nothing |
| `TIMEOUT` | the run hung (usually an infinite loop the mutant made) | nothing |
| `SURVIVED` | no selected test failed: a **missed bug** unless triage shows it equivalent | a finding |
| `NO_COVERAGE` | the selected tests never execute that code (coverage gate, jest and node-test) | listed, not run |
| `INVALID` | the mutant does not type-check in any form, so the compiler already guards that line | listed, not run, uses no budget |

`pseudoTested` lists functions whose whole body can be replaced by a default value with every test green. Without a
coverage gate (Vitest, ng, cmd) a `SURVIVED` row may be code the test never runs: the table says so. When every
mutant of an explicit target (`--function`, `--lines`) is `NO_COVERAGE`, the summary says `targetNotCovered: true`
("no selected test executes the target") and the exit is 1: a test that never runs its target proves nothing.
Exit codes: `0` no survivors, `1` survivors, `KILLED_SNAPSHOT`, `targetNotCovered` (or `KILLED_RUNTIME` with
`--strict`), `2` setup or usage error, `3` baseline red, `4` lock held or safety stop. The `--json` file is written
on every exit, with `exitCode` and `error` on 2, 3 and 4. Details: `references/verdicts-and-runners.md`.

## Survivor triage (rule A3)

Label every survivor before writing anything:

| Label | The survivor shows | Action |
|---|---|---|
| `RELEVANT` | a behavior no test checks (boundary, tenant key, refusal, state change, side effect) | strengthen or add a test that kills it for the right reason |
| `EQUIVALENT` | the mutant cannot change any observable behavior | **propose** only; a separate reviewer with fresh context decides (rule A4) |
| `SUPERFLUOUS` | the code does nothing useful (a redundant check, a dead default) | propose a production simplification in a separate change, no test |
| `UNREACHABLE` | the branch cannot run given the types or the callers | propose deleting it or documenting the invariant, no test |
| `ARID` | logging, metrics, tracing | propose the pattern for the repo file `.test-quality/break-probe.json` (`{"arid": ["<regex>"]}`, merged with the defaults); the owner edits that file, never you; never a test for log text unless the log is a contract (audit trail) |

## Rules against gaming the probe

- **A1. Survivors, not scores.** Never chase a percentage. Work the list of triaged, relevant survivors on the
  changed lines, one at a time, until none is unexplained.
- **A2. A kill counts only if** the test fails with an assertion on the mutant, passes on the original, and stays
  green on every refactor `refactor` applies. A test that pins private names, key order or log text is a change
  detector: it fails on harmless edits and its kills are void.
- **A4. You never rule your own survivor equivalent.** Write the argument; a reviewer who did not write the test
  decides. "Unsure" means not equivalent.
- **A5. No structural assertions** to kill a mutant: no `(x as any).private`, no `x['#private']`, no call counts on
  a collaborator unless the call is the contract (an email sent, an SQS message, a Stripe charge), no exact key
  order, no full error text when the contract is the error type or code.
- **A10. Snapshots never prove a kill.** A test whose only oracle is a snapshot does not count; the probe reports
  such a kill as `KILLED_SNAPSHOT` and never credits it.
- **A11. Fail-to-pass for every fix and feature.** A test that passes on the code before the change is unrelated to
  it. Red must be an assertion, not a missing export or a crash.
- **A13. Stop instead of forcing.** After three failed attempts on the same survivor, or when the spec contradicts
  the code, stop and report `STOP: <reason>`. Never edit the probe's config, `--arid`, `.test-quality/break-probe.json`,
  the runner config or a threshold to make a survivor go away.

## BidChex commands (run from the workspace worktree of the repo)

| Repo | Command | Notes |
|---|---|---|
| `bidchex-backend` (Jest 30 + ts-jest) | `node $P probe --root . --runner jest --config jest.unit.config.cjs --tsconfig tsconfig.json --test src/<m>/<f>.spec.ts --file src/<m>/<f>.ts --function <name>` | The unit config's inline ts-jest `tsconfig` merges with `tsconfig.json` (`isolatedModules: true`), so Jest only transpiles and never type-checks: the probe's own type check is what keeps mutants valid. The coverage gate works (`--coverageThreshold={}` defuses the global threshold). |
| `bidchex-frontend` (Angular 20 `ng test`, Vitest inside) | `node $P probe --root . --runner ng --test src/app/<f>.spec.ts --file src/app/<f>.ts --function <name> --max 6` | About 35 s per run (one bundle build each). No name filter: `--name` is applied to the JSON after the run. No coverage gate (no `@vitest/coverage-v8`): use `--lines` or `--function`, and read a survivor as "survived or not executed". Browser-phase specs: `--config browser`. |
| `bidchex-mobile` (jest-expo) | `node $P probe --root . --runner jest --config jest.config.cjs --test <spec> --file <src> --function <name>` | Babel transform, never type-checks: the probe's check matters most here. Coverage gate works. |
| Multi-package Lambda repos (`bidchex-auth-lambdas`, `-bid-`, `-email-ingestion-`, ...) | `node $P probe --root <package dir> --runner jest --config <that package's jest config> --test <spec> --file <src> --function <name>` | `--root` is the package folder, never the repo root: each package has its own Jest config and `node_modules`. Handler-as-unit rules: `integration-testing/references/lambdas.md`. |
| `bidchex-voice-live` (node:test on compiled `dist`) | `node $P probe --root . --runner cmd --cmd "sh -c 'npm run build && node --test --test-reporter=$R --test-reporter-destination={report} {test}'" --test dist/<f>.spec.js --file src/<f>.ts --function <name>` with `R=${CLAUDE_SKILL_DIR}/scripts/lib/node-test-reporter.mjs` | Its tests run the compiled `dist`, so every mutant needs a build; probing the `.ts` with `--runner node-test` gives false survivors. No coverage gate on `cmd`. If the build is too slow, do not probe. |
| node:test repos (lint-kit) | `node $P probe --root . --runner node-test --test <spec> ...` | Coverage gate from raw V8 coverage. |
| anything else | `--runner cmd --cmd "<command with {test} and {report}>" [--report stdout]` | The command must write a Jest-shaped JSON report. No shell: wrap `&&` in `sh -c '...'`. |

**Cost (backend pilot, Jest, under load):** about 15 s for the baseline, about 3.8 s per mutant, about 56 s per
sampled function (`EMPTY_BODY` plus 6 line mutants). Angular: about 35 s per mutant. Budget with `--max`; the budget
counts runs only (INVALID and NO_COVERAGE rows are free), spread over statements, at most 2 per statement.

After a probe, run the repo's own checks from the workspace `CLAUDE.md` table for any test you changed. The probe
writes nothing durable into the repo; keep `--json` output outside it.

## References

- `references/operators.md`: every operator, an example, the bug class it stands for, arid filters, selection.
- `references/verdicts-and-runners.md`: classification rules, runner adapters, known pitfalls.
- `references/fail-to-pass-and-refactor.md`: the two other commands, their outcomes and limits.
- `templates/survivor-triage.md`: the table to fill for each probed test.
