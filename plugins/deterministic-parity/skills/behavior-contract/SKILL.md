---
name: behavior-contract
description: Prove deterministically that a feature works, not only that it exists. Builds a behavior contract ledger (Gap = Expected \ ProvenClaims \ Exclusions \ KnownGaps = 0) where Expected is extracted from code by script (rejection sites, routes, exported entry points), every claim is bound to a tagged test, and every test is proven able to fail by a named source mutation that a script applies and reverts. Use when asked "how do I know login/payment/X really works", "are these tests real or hollow", "garantir que funciona", "prove this feature", "sanity checks are not enough", to gate a critical flow (auth, money, permissions) in CI, or to replicate such a gate on another feature or repo.
---

# Behavior Contract

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file.

`deterministic-parity` answers "does everything expected exist?". This skill answers the next question:
"does what exists actually behave?". Same equation, stricter supply:

```
Gap = Expected \ ProvenClaims \ Exclusions \ KnownGaps = 0
```

- **Expected** is extracted from source by a script, never written by hand: every `throw` site of the
  feature (each one is a refusal the product promises), every route, every exported entry point.
- **A claim** is one sentence of behavior with a polarity (`positive`, `negative`, `resilience`), the
  extracted items it covers, a **proof** (tests whose title carries `[claim:<id>]`) and a **control**.
- **The control** is the part that makes it deterministic: a named source mutation (`file`, `find`,
  `replace`) that removes the behavior. The script applies it, runs the tagged test and requires it to
  **fail**, then restores the file. A test that still passes with the behavior removed is hollow supply.

A predefined-path sanity check is one cell of this matrix (one positive claim, no control). It stays
useful as a smoke test; it does not prove the refusals, and nothing proves the check itself can fail.

## The tool

`${CLAUDE_SKILL_DIR}/scripts/behavior-contract.mjs`, zero dependencies, Node 20+. Copy it (and its
`behavior-contract.test.mjs`) into the target repo, for example `scripts/behavior-contract/`, so CI does
not depend on this plugin. The copy here is the source of truth: change it here, re-copy.

```
node behavior-contract.mjs check     --contract=<file or directory of *.contract.json> [--json]
node behavior-contract.mjs prove     --contract=<...> [--only=id,id] [--shard=i/n] [--skip-controls] [--no-watch]
node behavior-contract.mjs inventory --contract=<...>
```

| Lane | Cost | What it verifies |
|---|---|---|
| `check` | under a second | Extraction is alive (`minCount`, `canary`), every item is claimed, excluded or a known gap, registries are two-sided (no stale or redundant entry), ceilings equal the real counts, every claim has a tagged test in its proof file, every control anchor occurs exactly once, no mutant was left in the tree |
| `prove` | minutes | Runs every proof (must pass), then for each control: mutate in place, run only that claim's tests, require a failure, restore. Never trusts a stored result |

Exit codes: `0` clean, `1` policy problem, `2` setup error (bad contract, extractor found nothing).
`check` belongs in pre-push and the lint job; `prove` in its own CI job.

Safety of in-place mutation: the original bytes go to a journal in the OS temp directory before the
file is touched; they are restored in `finally`, on SIGINT/SIGTERM, and by the next invocation of any
command if the process was killed. The mutated text carries `/* behavior-contract-mutant */`, which
`check` reports as `MUTANT_LEFT_BEHIND`. Never run other test or lint commands on the repo while
`prove` is running.

## Contract file

Start from `${CLAUDE_SKILL_DIR}/templates/example.contract.json`. One file per feature, in a
`behavior-contracts/` directory at the repo root.

- `root`: repo root relative to the contract file.
- `dimensions[]`: `{ id, extractor, files, minCount, canary }` plus extractor options.
  - `ts-throw-sites` (uses the repo's own `typescript`): one item per `throw`, id
    `<dimension>:<file>#<function>#<thrown>#<ordinal>`. `ignoreRethrow: true` skips `throw e`.
  - `regex`: `pattern` (flags `gm`), `template` (default `$1`), `perFile`.
  - `minCount` and `canary` make extraction fail loudly: an extractor that silently returns nothing
    would otherwise report a perfect, empty contract.
- `runners`: `{ run: [...], filter: [...], cwd?, env?, timeoutSeconds? }`. `run` must write a Jest-shaped JSON
  report to `{report}` for `{files}`; `filter` narrows to `{pattern}` (the claim tag).
  - `{files}` expands to one argument per proof file. An argument that contains `{file}` (for example
    `--include={file}`) is repeated once per proof file instead.
  - `"report": "stdout"` reads the report from the runner's stdout, after any build output, for a runner
    that cannot write it to a file. No report on stdout means nothing ran (a mutant that does not
    compile), so the control reads `CONTROL_INVALID`.
  - `suiteName: { pattern, template, pathSeparator? }` is for a runner that bundles each test file and
    reports the bundle, not the source path: the proof path is rewritten (`pattern` to `template`, then
    every `/` to `pathSeparator`) and compared with the base name of the reported suite.
  - `env` adds variables to the runner's environment (both modes). Use it to give the proof runs a short
    test timeout when the repo reads one from the environment: a mutant often makes a test hang, and each
    hang costs the full timeout.
  - `filter` is optional. Without it the control runs the whole proof file and only the tagged tests are read.
  - Jest and Vitest (`--reporter=json --outputFile={report}`) need none of these. Angular's `unit-test`
    builder (Vitest behind `ng test`) needs all three: `["node", "node_modules/@angular/cli/bin/ng.js",
    "test", "--watch=false", "--reporters=json", "--include={file}"]`, `"report": "stdout"` and
    `"suiteName": { "pattern": "^src/(.*)\\.ts$", "template": "spec-$1.js", "pathSeparator": "-" }`. Each
    run rebuilds the test bundle (about 35 s), which is the whole cost of a control: give that runner a
    `watch` mode (next item).
  - `watch: { run: [...], buildFailed, runStarted?, startTimeoutSeconds?, cycleTimeoutSeconds?, settleMilliseconds? }`
    is for a runner whose start costs far more than a rerun. `prove` starts `watch.run` once over every
    proof file and keeps it alive: the command must print one JSON report per line after each run and rerun
    on its own when a source file changes. Each control is then one write to the source and one rerun (about
    2 s with Angular instead of 40 s). `buildFailed` is a regular expression for the line the runner prints
    when the mutant does not compile (`CONTROL_INVALID`). For Angular: `"run"` with `--watch=true` in place
    of `--watch=false` and `"buildFailed": "Application bundle generation failed"`. Rules the tool keeps:
    - the verdict still comes from the tests tagged for the claim, never from the exit status of a run;
    - controls of one source file run back to back, so swapping the mutant is a single write;
    - when the watching runner gives no verdict within `cycleTimeoutSeconds` (no rerun, or the proof was
      not in the report) that control runs the slow way with `run`, and the runner is started again (twice
      at most): a watcher that misses a change costs time, never a wrong verdict;
    - before every write it waits until the runner is idle: `settleMilliseconds` of silence and, when
      `runStarted` is set (the line printed when a rebuild begins, `Changes detected` for Angular), no run
      still in flight. A second run for one change is then never read as the verdict of the next control;
    - at the end every proof must pass again on the restored source, or the run fails with a setup error.
    `--no-watch` forces one process per control. `prove --shard=<i>/<n>` still splits the claims by position
    for a CI matrix (disjoint shards, each in its own checkout) when even the watch mode is too slow.
- `claims[]`: `{ id, polarity, statement, refs?, covers?, proof: { runner, file }, control }`.
  `control` is `{ file, find, replace }` or `{ waived: "<reason>" }`. `refs` anchors the claim to an
  external requirement (for example `ASVS-7.4.1`).
- `exclusions[]`, `knownGaps[]`: `{ item, reason }`. An exclusion is a decision (not behavior worth a
  claim); a known gap is debt. `pendingClaims[]` lists behavior that should be claimed and is not yet.
- `rules[]`: `{ dimension, requirePolarities }`, for example every route needs a positive and a negative claim.
- `ceilings`: `{ knownGaps, waivedControls, pendingClaims }` must equal the actual counts, so debt can
  only be paid down in the same change that lowers the number, and never grows silently.

## Workflow

1. **Pick the feature and its files.** Name the service, guards and controller that decide the outcome.
   Do not start from the tests.
2. **Write the dimensions and run `inventory`.** Read the extracted items. Set `minCount` a little under
   the real count and a `canary` you know must exist.
3. **Run `check` with no claims.** Every item is `UNCOVERED`. That list is the work.
4. **For each item, find the test that proves it.** Tag its title with `[claim:<id>]`. No test: write
   one, or register the item in `knownGaps` with the reason and raise the ceiling in the same change.
5. **Write the control.** The smallest mutation that removes exactly that behavior: negate the guard
   (`if (false) {`), drop the write, return instead of throwing. `find` must occur exactly once in the
   file; widen it with the neighboring line when it does not.
6. **Run `prove --only=<id>`.** `killed` is the goal. `CONTROL_SURVIVED` means the test does not observe
   the behavior: fix the test (assert the outcome, not that a mock was called), never the control.
7. **Wire the lanes:** npm scripts, `check` in pre-push and lint CI, `prove` as its own CI job, plus the
   tool's own tests (`node --test behavior-contract.test.mjs`).

## Rules learned the hard way

- **The test names the claim, not the other way around.** Titles in a ledger rot on the first rename;
  a tag in the title travels with the test, and `check` reports both directions (`PROOF_TAG_MISSING`,
  `STALE_TAG`). A proof file may serve several contracts of the same folder: a tag is stale only
  when no contract there defines it, and one claim id in two contracts is a `DUPLICATE_CLAIM`.
- **A control must be deterministic.** Never bind a claim to a randomly generated property test: the
  generator does not always reach the mutated branch and the control flakes. Keep the random property
  untagged and replay fixed, scripted sequences through the same model for the tagged test.
- **A surviving mutant is a finding, in one of three forms:** a hollow test (fix it), an equivalent
  mutant because another layer enforces the same thing (waive it with that reason, and say which
  layer), or dead code (delete it). Waivers count against `ceilings.waivedControls`.
- **Defense in depth hides at system level.** When three independent layers enforce logout, no single
  mutation breaks a system-level claim. Claim each layer separately at unit level.
- **Controls are not a mutation score.** This is a small set of named mutants tied to stated behavior,
  usable as a blocking gate. A full mutation run (Stryker and similar) is an advisory report: use it
  to discover claims you forgot, not to block a merge.
- **Stateful behavior needs a model, not more examples.** For sessions, tokens and anything with time,
  write a model-based test (fast-check `commands`) against the real service over in-memory fakes, and
  give it in-spec negative controls (a deliberately broken fake that must make the suite fail).
- **Say what is not covered.** A contract with ten honest known gaps is worth more than one that only
  lists what passes. Never shrink `Expected` to make the gap zero.
- **A fourth form of survivor: a real defect.** Before calling a test hollow, read what the product does
  with the behavior removed. A control that survives because the code does the same thing twice (a
  failure counted and a sign-out triggered from two branches) is a production bug: fix the code, then
  assert "exactly once" so the control is killed.
- **The control must compile.** In TypeScript a literal `if (false) {` breaks narrowing and the mutant
  reads `CONTROL_INVALID`, not `killed`. Keep the condition and make it unreachable
  (`if (cond && Date.now() < 0) {`); to return instead of throwing, `return null as unknown as T;`.
- **Mutate the branch the test walks.** A guard with two `return true` paths needs the control on the
  path the tagged test reaches. A survivor here is a wrong control, the one case where the control is
  what changes: move it to the right branch, never weaken it.
- **Isolate the claimed layer before waiving.** When a second layer enforces the same outcome, first set
  the test up so only the claimed layer can act (for example empty the token store so the session
  watcher stays silent). Waive as an equivalent mutant only when that is impossible.
- **Make the tagged test fail fast.** A mutant often leaves a promise pending, and every hang costs the
  full test timeout. Give proof runs a short timeout through `runner.env` and prefer synchronous
  assertions on the outcome over waiting for something that will never arrive.
- **Simulate an external SDK at its doors, not inside your service.** Fake the network call (`fetch`) and
  the SDK class methods, and run the real service code between them. Where the outcome is unobservable
  (`window.location.href = url`), add one small protected method as a seam and spy on it.
- **Module-level state needs a fresh module per test** (`jest.isolateModules`), or a mutant killed by
  one test is hidden by state another test left behind.
- **One wire format, one fixture.** Where two repos share routes or payloads, keep one byte-identical
  fixture file in each repo, a test in each that binds its own code to the fixture, a claim per route
  and a parity check (`cmp`) in CI.
- **Measure one control before wiring CI.** Time `prove --only=<id>` and multiply. When the runner's
  start dominates (a bundle build), use `watch` before reaching for shards or a third-party runner.
- **Generate a large contract from a script.** Past about twenty claims, keep the anchors and
  statements in a small generator and write the JSON from it; `check` then confirms every anchor still
  occurs exactly once after a refactor.

## What this does not replace

Unit-level contracts prove decisions. They do not prove that the deployed pieces are connected: keep
one end-to-end sanity path per client, a contract test where two repos share a format, and a
production signal (login success rate with an alert) for what only real traffic shows.
