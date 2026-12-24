# Proofs checklist

**When to read this.** You must show the gate fails when it should, you are reading `prove-gate.mjs` output, or you are adding a scenario for a new bypass. A gate that was never shown to fail is not evidence.

`node ${CLAUDE_SKILL_DIR}/scripts/prove-gate.mjs --repo . [--config f] [--json]` copies the tracked files to a temp directory (symlinking `node_modules`), runs each scenario against the real gate, asserts the expected exit code, cleans up, prints a table, and exits 1 if any proof fails. The adapter probe comes from the config key `proof: {file, content, rule}` or a built-in per-adapter probe. Paste the table into the ledger.

## Core proofs (deliberate violations)

| # | Scenario id | Action | Expected |
|---|---|---|---|
| 1 | `new-error-staged` | add a violation, stage it, run `ratchet --mode=pre-commit` | exit 1, rule id and fix text printed |
| 2 | `new-error-whole` | same violation, run `--mode=check` | exit 1 |
| 3 | `disable-comment` | add a disable comment for the rule | exit 1 (`disable-directive` regression) |
| 4 | `partial-staging` | stage part of a file, leave another edit unstaged | pre-commit exits 1 ("refusing partially staged") |
| 5 | `shrink-accepted` | fix one baselined violation, run pre-commit | exit 0, baseline shrunk and re-staged; `guard-baseline` accepts the shrink |
| 6 | `stale-fails-check` | fix a violation but do not shrink the baseline | `--mode=check` exits 1; `--mode=pre-push` exits 0 with a warning |
| 7 | `baseline-raised` | hand-raise a count | `guard-baseline` exits 1 |
| 8 | `count-moved` | lower one file's count, raise another's | `guard-baseline` exits 1 |
| 9 | `rule-removed` | delete a rule from `enabledRules` | `guard-baseline` exits 1 |
| 10 | `cleaned-not-refrozen` | fix all hits of a rule, add one back, run `update` | exit 1 "blocked" (update never raises a count) |
| 11 | `rename-keeps-entries` | `git mv` a baselined file | entries follow it; exit 0 |
| 12 | `format-enforced` | unformatted staged file (when `formatCommand` is set) | `format-check` exits 1 |

## Hardening proofs

| # | Scenario id | Action | Expected |
|---|---|---|---|
| 13 | `new-rule-needs-config-diff` | add a rule to `enabledRules` with no lint config edit | `guard-baseline` exits 1 |
| 14 | `catch-all-scope` | add `"**"` to `frozenScopes` (with a config edit) | exit 1 |
| 15 | `scope-without-config-diff` | add a non-catch-all scope without a config edit | exit 1 |
| 16 | `baseline-deleted` | delete a baseline that existed at base | exit 1 |
| 17 | `unknown-base` | pass a base sha that does not exist | exit 2 (never 0) |
| 18 | `kit-tampered` | edit one line of a vendored kit file | `verify-vendor` exits 1 |
| 19 | `config-narrowed` | add an override or ignore entry that drops a rule for files | `ratchet --mode=check` exits 1 through the snapshot (`LOOSENED`) |
| 20 | `adapter-broken` | point the adapter at a crashing command or break its config | exit 2, never 0 |
| 21 | `commit-trailer` | commit message with an AI co-author trailer | `commit-msg-guard` exits 1 |
| 22 | `fileless-diagnostic` | adapter returns a diagnostic with no file | exit 2 |
| 23 | `config-deleted` | delete a `trust-kit*.config.json` that existed at base | `guard-baseline` exits 1 |

## Reading the table

`PASS` means the observed exit code equals the expected one. A scenario that cannot run (a tool is absent) is reported as `SKIPPED, not evidence` and makes the overall run exit 1 unless the config explicitly lists it as not applicable in `proof`. Never edit expected codes to make a proof pass.

## Adding a scenario

1. A bypass appears (an agent, a review, a postmortem). Write the smallest repo state that reproduces it.
2. Add it to the kit tests first (a numbered scenario in `kit/test/`), watch it fail, then fix the gate.
3. Add the same scenario id to `prove-gate.mjs` and to the table above, and the closing control to `bypass-holes.md`.

## Mutation check for new rules

For every rule you add (see `codify-correction`): revert the rule body and confirm the `invalid` test fails; run the rule over a real past mistake; confirm a zero-match run is reported as a failure, not as a clean pass.
