# Verdicts and runner adapters

## The baseline comes first

Before any mutant, the probe writes each target file plus the marker comment and runs the selected tests through
the same adapter. They must pass: that proves the edit-and-restore path, the name filter and the runner work. A red
or empty baseline exits 3 and proves nothing (a flaky test is a finding of its own, not something to probe). One
exception: when the red run's output shows an I/O or cache write error (`ENOENT`, `EACCES`, `EPERM`, `EBUSY`,
`UNKNOWN` on an open, write, rename or mkdir, typically in the Jest cache), the baseline is retried once. A mutant
run with such an error that is neither a pass nor an assertion kill is retried once too. The per-mutant timeout is
`max(30 s, 3 x baseline + 10 s)` unless `--timeout` is given.

The `--json` file is written on every exit. On exit 2, 3 or 4 it holds `exitCode` and `error`, and on 3 also the
baseline's verdict, failing tests and excerpt.

## Classification, in order

Every adapter produces a Jest-shaped report. `--name` is re-applied to each result's full name (describe titles
plus the test title, joined by spaces), so a runner without a name filter still answers about one test.

| Verdict | Rule |
|---|---|
| `INVALID` | The mutant adds a diagnostic to the file in every form (checked in-process, never run). |
| `NO_COVERAGE` | The coverage of the baseline run shows the selected tests never execute the mutated statement. Never run. |
| `TIMEOUT` | The runner was killed at the timeout, or every failure is a per-test timeout (`Exceeded timeout of`, `Test timed out in`, `test timed out after`). |
| `KILLED_WRONG_REASON` | No report; a suite with no selected results failed (Jest 30 writes "Test suite failed to run" in the suite's `message`, with **no** `testExecError` key); no selected test ran (filter, skip); or every failure is compile-like (`TSdddd`, `SyntaxError`, `Cannot find module`, `does not provide an export named`, `bundle generation failed`). |
| `KILLED` | At least one selected test failed on an assertion: a `matcherResult` in `failureDetails` (Jest matchers, node:assert through the node-test reporter), a message head that starts like `expect(`, `AssertionError`, `expected ... to`, `promise resolved/rejected ... instead of`, or an assertion-library frame (`@vitest/expect`, `node_modules/expect/`, `chai`, `node:assert`, `__VITEST_REJECTS__`) among the first error's top 8 frames. Frames after a `Caused by` are ignored, so a production stack quoted inside a message does not count. |
| `KILLED_RUNTIME` | The selected tests failed only on uncaught non-assertion errors, typically thrown by the production code under the mutant (`TypeError`, or the domain error a broken guard now throws). Credited unless `--strict`. |
| `KILLED_SNAPSHOT` | The only failing oracles were snapshot mismatches: a Jest/Vitest snapshot matcher (`toMatchSnapshot`, `toMatchInlineSnapshot`, `toMatchFileSnapshot`, `toThrowErrorMatching(Inline)Snapshot`, by `matcherResult.name` or the message head), Vitest's `Snapshot ... mismatched`, node:test's `t.assert.snapshot`, or a helper frame with one of those names. Never credited (rule A10): a snapshot says the output changed, not that it is wrong. |
| `SURVIVED` | Every selected test passed. |

A mutant's verdict is the best across the selected tests: assertion, then runtime, then snapshot, then timeout. `killers` lists
the tests that killed it for that reason; `failing` lists every failing selected test.

Why the strictness: a test that only noticed because something crashed has no oracle on that value: it would pass
on any wrong value that does not crash. Report `KILLED_RUNTIME` separately and use `--strict` when judging a new test.

`targetNotCovered`: when every mutant of an explicit target (`--function`, `--lines`) is `NO_COVERAGE` under the
coverage gate, the summary sets `targetNotCovered: true` with the why "no selected test executes the target", and
the exit is 1 even with no survivor.

## Adapters

| `--runner` | Command | Report | Name filter | Coverage gate |
|---|---|---|---|---|
| `jest` | `node <jest.js> [--config c] --ci --no-watchman --runInBand --json --cacheDirectory=<per-probe temp dir> --outputFile=<r> --runTestsByPath <tests> [-t name]` | file | `-t`, then re-applied | yes: `--coverage --coverageProvider=v8 --coverageReporters=json --collectCoverageFrom=**/<basename> --coverageThreshold={}` |
| `vitest` | `node <vitest.mjs> run <tests> [--config c] --reporter=json --outputFile=<r> [-t name]` | file | `-t`, then re-applied | no (needs `@vitest/coverage-v8`) |
| `ng` | `node <@angular/cli/bin/ng.js> test --watch=false --reporters=json [-c config] --include=<test>` | stdout, the last line that parses as a report after the build output | none: applied to the JSON after the run | no |
| `node-test` | `node [--node-arg ...] --test --test-reporter=<lib/node-test-reporter.mjs> --test-reporter-destination=<r> [--test-name-pattern=name] <tests>` | file | pattern, then re-applied | yes: raw V8 coverage (`NODE_V8_COVERAGE`) per statement offset |
| `cmd` | `--cmd` template; `{test}`, `{tests}`, `{report}`, `{name}`, `{root}`; `node` is the current Node; no shell (use `sh -c '...'` for `&&`) | `--report file` (default) or `stdout` | whatever the command does, then re-applied | no |

Each probe gets its own Jest cache directory (deleted at the end): a cache shared with other Jest runs gave the
backend pilot spurious `ENOENT`/`UNKNOWN` write failures.

Without `--runner`: `--cmd` means `cmd`, an `angular.json` means `ng`, a `vitest.config.*` means `vitest`, a
resolvable `jest` means `jest`, else `node-test`.

Every run is spawned in its **own process group**. On timeout, on SIGINT/SIGTERM/SIGHUP of the probe, and after the
runner exits, the whole group gets SIGKILL (Jest workers, Vitest forks, browsers included; `taskkill /T` on
Windows). The group id and a random `BREAK_PROBE_RUN` marker go into the journal; when the probe itself was killed
with `kill -9`, `recover` kills that group, on Linux only when a member still carries the marker (a reused pid is
never killed). Environment of every run: `CI=1`, no `NODE_TEST_CONTEXT`, no `AWS_*` credentials.

## Per-mutant type check

ts-jest with `isolatedModules: true`, jest-expo (Babel) and Vitest (esbuild) only transpile: an ill-typed mutant
would run and give an unrealistic result (a false survivor, or a crash kill). The Angular builder type-checks, but
fails late with "bundle generation failed", the wrong reason. So the probe type-checks each mutant itself: one
program over the target file with the repo's `tsconfig` (nearest to the file, or `--tsconfig`), the other files
cached and reused, diagnostics of that one file compared as a multiset with the original file's own diagnostics
(pre-existing errors from path aliases or ambient context never invalidate a mutant). TypeScript comes from `--ts`,
then `TS_MODULE`, then the target repo. Measured in round 2 on the backend: first check 3-5 s, then 70-440 ms per
mutant. `--no-typecheck` exists for debugging the classifier only.

## Known pitfalls

1. **Backend Jest is transpile-only.** `jest.unit.config.cjs` passes an inline ts-jest `tsconfig: { allowJs: true }`,
   which ts-jest merges with `tsconfig.json` (`isolatedModules: true`): no type errors at test time. Without the
   probe's own check, ill-typed mutants would run. Use `--tsconfig tsconfig.json`.
2. **V8 closing-brace coverage.** V8 marks the closing `}` of an unexecuted method as covered. Scope and gating key
   on statement positions, never on braces.
3. **No coverage gate on ng, vitest, cmd.** A survivor there means "survived or never executed". Use `--lines` or
   `--function` and read the test before triage.
4. **Narrowing guards are `INVALID`.** `if (x === undefined) return;` cannot be negated without a type error. That is
   the compiler protecting the line, not a probe failure; the next operator on the line runs instead.
5. **Mock echo hides `DROP_PROP` and `CHAIN_DROP`.** `mockResolvedValue(rows)` plus `toBe(rows)` survives any change
   to the query. The fix is an integration test against Postgres, not a stronger mock assertion (canon, rule 5).
6. **`it.each` titles are expanded** (`late fee for 30 days...`): match them with a prefix regex. Jest and Vitest
   `-t` match the full name, so a broad pattern selects more tests; the baseline lists the selected names.
7. **Flaky baseline.** One green baseline does not prove stability. Re-run a surprising survivor once before
   reporting it, and run the baseline twice for slow or async tests.
8. **Angular cost.** About 35 s per run in BidChex (one bundle build per run). Default `--max 6`. Watch-mode reuse
   (one build, incremental rebuilds, as `behavior-contract` does) is not implemented: an incremental rebuild that
   serves a stale bundle would turn a mutant into a false survivor, and that path could not be tested here.
9. **Watchers in the worktree.** A dev server or `tsc --watch` reloads mutants. The lock, the hash check and the
   surgical undo limit the damage; they do not prevent a reload. Stop them first.
10. **Module-level state.** Code that runs at import time (singletons, static initializers) is not mutated.
