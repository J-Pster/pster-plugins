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
node behavior-contract.mjs prove     --contract=<...> [--only=id,id] [--skip-controls]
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
- `runners`: `{ run: [...], filter: [...], cwd?, timeoutSeconds? }`. `run` must write a Jest-shaped JSON
  report to `{report}` for `{files}`; `filter` narrows to `{pattern}` (the claim tag).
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
  `STALE_TAG`).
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

## What this does not replace

Unit-level contracts prove decisions. They do not prove that the deployed pieces are connected: keep
one end-to-end sanity path per client, a contract test where two repos share a format, and a
production signal (login success rate with an alert) for what only real traffic shows.
