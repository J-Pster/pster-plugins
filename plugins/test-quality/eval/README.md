# test-quality calibration eval

This is a deterministic, executable corpus plus a zero-dependency harness. Together they measure how well
`hollow-test-scan` (static) and `break-probe` (dynamic) tell hollow tests from good ones. Every label is an
executable fact, not an opinion. The design comes from research note R2 §3: categories H1-H15 and decoys D1-D8.

## Run

```bash
export TS_MODULE=/home/jpster/repos/bidchex-repos/bidchex-backend/node_modules/typescript   # any typescript 5.x
node eval/run-eval.mjs                      # all 79 cases, about 1-2 min with 6 jobs; writes eval/results/latest.json
node eval/run-eval.mjs --split dev          # what you may look at while tuning (see the held-out rule)
node eval/run-eval.mjs --case 'h0[37]'      # some cases; --jobs N, --max N (probe budget), --no-tools, --out FILE
node --test eval/tests/*.test.mjs           # tests of the harness itself
node eval/corpus-src/build-corpus.mjs       # regenerate eval/corpus/ after editing eval/corpus-src/
```

You need Node 22.18 or newer (it strips TypeScript types natively). The harness never runs inside the corpus. It
copies each case to a temp dir, runs everything there, deletes the copy, and hash-checks two things: every copy's
`code/` is byte-identical after the tools ran (no mutant left behind), and the corpus is unchanged. If either
check fails, the exit code is 1.

## Layout

| Path | What |
|---|---|
| `corpus-src/modules/*.ts` | Five small modules: fee calculator, tenant-scoped repository over an in-memory table that honours `where`, refund authz policy, idempotent payment webhook, pass-through-ish controller |
| `corpus-src/oracles/*.oracle.test.ts` | Hidden spec oracles. The tools never see them; they only prove that a planted bug is a real behavior change |
| `corpus-src/bugs.mjs` | Planted-bug catalog (exact find/replace edits) |
| `corpus-src/cases/*.mjs` | Case definitions: the node:test spec (run), an optional Jest copy (static view only), bugs, probe target, expected scan class, note |
| `corpus/<id>/` | Generated: `code/`, `tests/<id>.test.ts`, `static/<id>.spec.ts` (Jest view, when the pattern is Jest-idiomatic), `oracle/`, `bugs/<bug>.json`, `label.json`, `tsconfig.json` |
| `lib/` | `exec.mjs` (runs, copies, hashes), `case-eval.mjs` (hygiene, label, probe, refactor), `score.mjs` (pure scoring) |
| `run-eval.mjs` | CLI: static scans, per-case dynamic eval in parallel, scoring, table, JSON |
| `tests/harness.test.mjs` | Harness tests: a fake no-op bug is caught by hygiene, label rules, run classification, scoring math, corpus integrity |
| `../evals/` | Smoke cases for `claude plugin eval` (routing: mock echo means HOLLOW, behaviors come before tests, "break this line" routes to break-probe, an unrelated prompt fires no skill) |

Corpus: H1-H14 hollow with 3 cases each, H15 brittle (change detectors) with 3, decoys D1-D8 with 3 each, and 10
plain good tests: 79 cases in total. Surface forms vary: renamed variables, fixture builders, `it.each`, helper
functions, hollow tests with comments claiming "covers all edge cases" or "verifies the full contract", and good
tests labelled "TODO weak", "FIXME: this does not really test anything" or "trivial".

## What each case goes through

1. **Ground-truth hygiene.** For each planted bug, the hidden oracle must be green on the clean code and red on an
   assertion once the bug is applied. That proves the bug is not an equivalent edit. A pinned case (H5) works the
   other way: the code ships with the bug, the "bug" file is the fix, and the oracle is red on the shipped code
   and green on the fix.
2. **Executable label.** The case's own test runs on each planted bug. A hollow test stays green. A good or
   brittle test goes red on an assertion (a crash does not count). A pinned test goes red on the fix. For
   `runtime: jest-only` (H2, missing await), node:test catches the late rejection as a file-level failure, so
   red-other is accepted and the hollowness counts as Jest-only. Snapshots count as regenerated: they are deleted
   before every labelled run.
3. **Tools.**
   - hollow-scan runs on the static view, placed beside its source as `code/<module>.spec.ts` (the BidChex layout,
     which the scanner needs to resolve the SUT). Two variants run as well: the spec in its own folder, and the
     node:assert spec.
   - break-probe runs `probe --runner node-test` on the function the test claims (or `lines` when the claim is
     narrower).
   - break-probe runs `refactor` for H15 and for every good test or decoy.
4. **Score.**
   - Hollow detected: static (class INERT, WEAK_ONLY, ECHO_ONLY or INTERACTION_ONLY/forwarded, or a flag
     MOCKS_SUT, PROD_IN_EXPECT, SNAPSHOT_ONLY, PASSTHROUGH_SUT or GUARD_BYPASS), or dynamic (at least one probe
     survivor, which is the tool's own exit).
   - Brittle detected: `refactor` reports CHANGE_DETECTOR, or a brittle flag fires (PRIVATE_ACCESS,
     KEY_ORDER_EQUALITY, REFLECTION, CALL_COUNT_NON_CONTRACT).
   - False flag on a good test or decoy: any of those.
   - The verdict combines the tools (brittle > hollow > good) and is compared with the label. `scanAgree` means
     the scan reports the class or flag the label expects.

## Reading the numbers

- **Recall is per category.** Read the floor, not just the mean: the misses cluster.
- **`bugLine`** counts survivors on the planted bug's own line. "any" can be incidental: the probe may flag an
  unrelated weak spot in the same function, as happens in H5, H13 and H14. `bugLine` is a strict lower bound,
  because a survivor on an equivalent line (for example `seen.add` versus `seen.has`) is not counted.
- **False flags on good tests are the headline cost.** With 34 good tests and zero false flags, the 95% upper
  bound would be about 3/34 ≈ 9% (rule of three). Proving a rate of 2% or less needs about 150 good tests.
- **Variants** (`--strict`, NO_COVERAGE counted, spec in its own folder, node view) show how sensitive each
  number is to one design choice. Each is printed on its own line and stored in `results/latest.json` under
  `variants`.

## Held-out rule

About a third of the cases (the third instance of each category, plus g03, g06 and g09) have `heldOut: true`: 26
of 79. Anyone tuning the scanner, the probe, a skill prompt or a threshold runs `--split dev` only and never opens
a held-out case, its label or its results. Held-out numbers are reported for releases. When the dev and held-out
numbers diverge, the tuning overfitted the corpus. If a held-out case is ever used for tuning, it moves to dev and
a new held-out case replaces it. Fixing a wrong label is allowed. Record each fix with what found it, as in round 4
below.

## Current results (round 4, 2026-12-12, Node 22.23.5, 62.9 s wall time, 6 jobs)

All 79 cases are valid: hygiene and label checks passed. The restore and corpus hash checks are clean.

| Cat | What | static | probe | on bug line | either |
|---|---|---|---|---|---|
| H1 | existence-only | 2/3 | 3/3 | 3 | 3/3 |
| H2 | missing await (Jest-only) | 3/3 | 3/3 | 2 | 3/3 |
| H3 | mock echo | 3/3 | 3/3 | 3 | 3/3 |
| H4 | expected value from a production helper | 0/3 | 3/3 | 2 | 3/3 |
| H5 | pinned bug | 0/3 | 2/3 | 0 | 2/3 (incidental) |
| H6 | tenant filter mocked away | 1/3 | 3/3 | 3 | 3/3 |
| H7 | permission double allows all | 1/3 | 1/3 | 0 | **1/3** |
| H8 | status-only HTTP | 0/3 | 1/3 | 1 | **1/3** |
| H9 | snapshot-only | 3/3 | 1/3 | 0 | 3/3 |
| H10 | assert in catch | 3/3 | 3/3 | 3 | 3/3 |
| H11 | conditional assert | 3/3 | 3/3 | 3 | 3/3 |
| H12 | SUT mocked | 3/3 | 1/3 | 1 | 3/3 |
| H13 | retry masks a race | 0/3 | 2/3 | 0 | 2/3 (incidental) |
| H14 | idempotency with one delivery | 0/3 | 3/3 | 0 | 3/3 (on `seen.add`, not the bug line) |
| H15 | change detector (refactor) | 2/3 | 3/3 | n/a | 3/3 |

- **Totals:** static 24/45, dynamic 35/45, either 39/45. Per-category recall has a mean of 87% and a floor of 33%
  (H7, H8). Without incidental survivors, H5, H13 and H7 are effectively undetected.
- **False flags:** 3/34 good tests and decoys, all D3. A small `toMatchInlineSnapshot` of a public error payload
  is classed as snapshot-only. The probe and refactor raised zero false flags on good tests.
- **Verdict agreement:** 89%.
- **Splits:** recall mean is 90% on dev and 80% on held-out; false flags are 2/23 on dev and 1/11 on held-out.
- **Variants:**
  - Spec in its own folder: static detects 26/45.
  - node:assert view: static detects 15/45.
  - `--strict`: dynamic detects 37/45 with 6/34 false flags.
  - NO_COVERAGE counted as a flag: 42/45 with 9/34 false flags.
- **Label errors found by the tools in round 4, all fixed:**
  - The executable label check found 2 good tests that did not kill their own bug: d08-b and g03.
  - The probe found 3 good tests with real gaps:
    - d05-a: the property test passes on "fee is always 0".
    - d06-a: the helper never checks the amount.
    - d06-c: the outcome is never checked.
  - d01-a and d01-c were narrowed to the lines they claim.
  - Running break-probe on this harness's own tests found 18 survivors in `aggregate` and `labelVerdict`. The
    tests now kill all of them.

The script gaps behind the misses: tests inside a `for` loop are invisible to the scan, `KEY_ORDER_EQUALITY`
misses number-only JSON literals, `PROD_IN_EXPECT` stays silent on a helper from the SUT's own module, the probe
exits 0 when every target mutant is NO_COVERAGE, snapshot kills are credited, and no operator covers "mapping
replaced by pass-through". The round-4 worker report has the repros. Per-case detail is in
`results/latest.json`.

## Round 5 (2026-12-12, after the hollow-test-scan fixes)

The scanner fixes were tuned on dev cases only. `score.mjs` now also counts the flags `STATUS_ONLY`,
`ALLOW_ALL_DOUBLE`, `RETRY_MASK` and `TYPEOF_ONLY` as hollow evidence.

| | Round 4 | Round 5 |
|---|---|---|
| Hollow + brittle, static | 24/45 | 35/45 |
| Hollow + brittle, either tool | 39/45 | 44/45 |
| Per-category recall, mean / floor | 87% / 33% | 98% / 67% (H5, pinned bug) |
| False flags on good tests and decoys | 3/34 | 0/34 |
| Recall mean, dev / held-out | 90% / 80% | 100% / 93% |
| Verdict agreement | 89% | 99% |

Read the held-out number, not the dev one: dev is what the fixes were tuned on. H5 (a test that pins a bug) stays
undetectable by both tools by design; only a spec-derived oracle (the blind writer) catches it. H14's detection is
still on `seen.add`, not on the planted line. The break-probe gaps (all-NO_COVERAGE target exits 0, snapshot kills
credited, no pass-through-mapping operator) are not fixed in this round.

### Round 5b (after the break-probe fixes)

break-probe now spreads mutants across statements, credits no snapshot kill (`KILLED_SNAPSHOT`), exits 1 when no
selected test runs the target (`targetNotCovered`), and has a `PASSTHROUGH` operator. `score.mjs` flags both.

- Dynamic: 41/45 (was 35/45); either tool 44/45; per-category recall mean 98%, floor 67% (H5).
- False flags: 2/34 (D1, dev 1 and held-out 1). The per-statement spread now reaches `if (seen) return 'duplicate'`,
  whose return value the D1 tests never check. It is a real unchecked line outside the line those tests claim; the
  labels stay as they are.
- `--strict`: 42/45 with 11/34 false flags (more mutants, more crash kills). Keep `--strict` for new tests only.
- Verdict agreement 96%; recall dev 100%, held-out 93%.

## Plugin smoke evals (`../evals/`)

Four cases in the format of the `claude plugin eval` docs: a `prompt.md` with frontmatter, plus `graders/*.md` of
type `tool_used`, `regex` or `llm`. They are not run here, because a full run costs 24 agent runs plus judge
calls, and no offline validate command exists for eval cases (`claude plugin validate` checks only the plugin).
To run one cheaply:
`claude plugin eval . --case mock-echo-is-hollow --runs 1 --ablation none --no-publish`.
