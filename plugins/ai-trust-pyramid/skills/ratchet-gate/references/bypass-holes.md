# Bypass holes and how the gate closes them

**When to read this.** You are reviewing a gate or a gate diff, an agent found a way around a check, or you are deciding what must be in CODEOWNERS. Each entry gives the symptom, the mechanism, the control that closes it, and the test that locks it (a `prove-gate.mjs` scenario or a kit test). The last section lists residuals that no script closes.

Principle: a gate the agent can edit is not a gate. The ratchet only counts; everything below protects the counting.

## Closed holes

### 1. Hand-edit the baseline upward
- **Symptom:** a new violation passes because someone raised `"a.ts": {"r": 3}` to 4.
- **Control:** `guard-baseline` compares the baseline with the base version: no `(file, rule)` count may grow.
- **Locked by:** prove-gate scenario `baseline-raised`; kit test `guard-baseline: raised count`. Exit 1.

### 2. Remove a rule from `enabledRules`
- **Symptom:** the oldest bypass: turn the rule off, all its violations vanish.
- **Control:** invariant "no rule leaves `enabledRules`" in the guard; `update` also refuses to keep a removed rule silently.
- **Locked by:** scenario `rule-removed`; snapshot test `switching a rule off`.

### 3. Move counts to another or a new file
- **Symptom:** shrink file A by 5 and add 5 to file B, total unchanged.
- **Control:** counts may not grow in any file the base enforced; new files start at 0; renamed files inherit entries through `git diff -M`.
- **Locked by:** scenario `count-moved`; kit tests `moving counts`, `rename keeps entries`.

### 4. Delete the baseline
- **Symptom:** the baseline file is deleted, and a gate that treats "no baseline" as "first introduction" passes while the frozen history is gone.
- **Control:** a baseline that existed at the base may not be deleted; only a missing BASE (first introduction) passes.
- **Locked by:** scenario `baseline-deleted`.

### 5. Unknown base sha read as "no baseline at base"
- **Symptom:** a shallow CI clone cannot find the base commit; the guard treats it as "first introduction" and passes.
- **Control:** an unknown base exits 2, loudly. Base resolution order: `--base`, `TRUST_BASE_SHA`, `GITHUB_BASE_SHA`, `CI_MERGE_REQUEST_DIFF_BASE_SHA`, `BITBUCKET_PR_DESTINATION_COMMIT`, else `git merge-base HEAD <baseRef>`. CI uses `fetch-depth: 0`.
- **Locked by:** scenario `unknown-base`; guard hardening test.

### 6. `frozenScopes` as a backdoor
- **Symptom:** a catch-all scope (`**`, `.`) lets the next `update` freeze everything, including brand-new violations.
- **Control:** a NEW scope must not be a catch-all (`""`, `.`, `./`, `*`, `**`, `**/*`) AND the same diff must edit a lint config file; under a trusted new scope only pairs the base did not track may appear; existing scopes never disappear.
- **Locked by:** scenarios `catch-all-scope`, `scope-without-config-diff`.

### 7. A "newly enabled" rule used to smuggle frozen violations
- **Symptom:** add a rule name to `enabledRules` with hand-written counts, pretending it is new.
- **Control:** a rule newly added to `enabledRules` is accepted only if the SAME diff edits a lint config file (`protectedConfigGlobs` plus rule manifests). Turning a rule on always has a config diff.
- **Locked by:** scenario `new-rule-needs-config-diff`.

### 8. Escape-hatch comments
- **Symptom:** `eslint-disable`, `oxlint-disable`, `stylelint-disable`, `# noqa`, `//nolint`, `#trivy:ignore`, `# tflint-ignore` silence a hit.
- **Control:** every suppression comment is a `disable-directive` pseudo-rule violation (one per match); the JS family also counts ESLint inline config comments (`/* eslint rule: off */`), `biome-ignore`, `deno-lint-ignore`, `@ts-nocheck` and `NOSONAR`, the Python and Terraform families `nosec`, `nosemgrep` and `checkov:skip`, Go `//lint:ignore`, so adding one is a regression; an unused directive is `unused-disable-directive` (a dead bypass gets cleaned).
- **Locked by:** scenario `disable-comment`; adapter tests per tool regex.

### 9. Config narrowing
- **Symptom:** an `overrides` entry, ignore pattern, plugin removal, severity downgrade, `.eslintignore`, a second config source (a `stylelint` key in `package.json`), or a nested config makes the count drop without fixing anything. The baseline shrinks legitimately, so the guard cannot see it.
- **Control:** the config snapshot (`describeConfig()` returns `{values, sets, counts}`): exact equality for values, set semantics for per-file maps (new or changed entry is loosening, missing is stale), counts (growth is loosening). `ENFORCEMENT_SETS = {rules}` is read the other way (a new rule only tightens, a removed or changed one loosens). Hard exit 2 for second config sources and nested configs. The lint run and the snapshot use the SAME explicit config file.
- **Locked by:** scenario `config-narrowed`; snapshot probes: new override, ignore key, disable comment, rule off, nested config, missing snapshot, set-order independence.

#### 9b. Deleting a whole secondary gate
- **Symptom:** the CI loop runs only the `trust-kit*.config.json` files present; deleting one secondary config and its baseline in one commit removes the gate without any check failing.
- **Control:** `guard-baseline` fails when a `trust-kit*.config.json` that existed at the base is gone (a rename to another gate config passes). Removing a gate on purpose is a code-owner decision.
- **Locked by:** scenario `config-deleted`; guard-baseline test P7.

### 10. Tool failure read as clean
- **Symptom:** the linter crashed, printed nothing, and the gate said "0 violations".
- **Control:** adapter crash, unparsable output, unknown rule id, missing manifest, missing root: exit 2. Never an empty "clean" result.
- **Locked by:** scenario `adapter-broken`; adapter tests with a crashing fake.

### 11. Tampered vendored kit
- **Symptom:** the agent edits `tools/trust-kit/ratchet.mjs` to always exit 0 and updates `VERSION.json` to match.
- **Control:** `verify-vendor.mjs` recomputes the hash (pre-push and CI). It is self-attested (the VERSION file sits inside the copy), so the authoritative anchor is `trust-coverage`'s `coverage.mjs`, which recomputes the hash from the source version and reports `TAMPERED`.
- **Locked by:** scenario `kit-tampered`; `vendor.test.mjs`.

### 12. Hooks never actually installed
- **Symptom:** hook files exist, git never runs them (`core.hooksPath` unset; on Windows a husky shell shim spawned silently does nothing).
- **Control:** activation is checked, not assumed (`git config core.hooksPath`); `coverage.mjs` counts a hook as wired only when git will run it and it reaches `ratchet.mjs`; the inline `prepare` snippet imports husky through node.
- **Locked by:** `husky-prepare-snippet.md` acceptance command; coverage tests.

### 13. Orphan enforcement
- **Symptom:** a check exists but nothing runs it (hook file unregistered, CI job missing, workflow without a push trigger).
- **Control:** coverage exit 1 for `CI Lint job MISSING`, `commit-msg NOT wired`, hooks not wired; CI triggers on push to the main branch for teams that push there.

### 14. AI attribution in commit messages
- **Symptom:** prose rule "no AI trailers" ignored.
- **Control:** `commit-msg-guard.mjs` rejects AI-vendor trailers (co-author family plus `Signed-off-by`, `Reviewed-by`, `Tested-by`, `Reported-by`, `Acked-by`, `Suggested-by`), "Generated with" lines and vendor URLs; human co-authors pass; git auto messages pass.
- **Locked by:** `commit-msg-guard.test.mjs` including a real `git commit`; scenario `commit-trailer`.

### 15. Partially staged file
- **Symptom:** the hook lints the disk, the commit contains the index; a violation hides in the unstaged part (or the reverse).
- **Control:** pre-commit refuses a file with both staged and unstaged edits instead of guessing.
- **Locked by:** scenario `partial-staging`.

### 16. Deploy scripts that skip the gate
- **Symptom:** `--no-verify` or a laptop deploy ships code that never met the gate; repos without CI have no second line.
- **Control:** a deploy preflight sourced by every code-uploading entrypoint (see `wiring-hooks-ci.md`), bound to the tree state, not to a bare flag.

## Residuals (documented, not closed by code)

Say these in the README "NOT detected" list and give each its lower-layer containment.

| Residual | Containment |
|---|---|
| The snapshot cannot stop a human who runs `update` after loosening; it only makes the loosening explicit in the diff | CODEOWNERS on snapshot, baseline, kit dir and config files; reviewer lens `gate-bypass` |
| An `overrides` entry that switches a rule off for only some files, a path narrowing in a depcruise config, a shrunk `extensions` list in the pattern adapter | visible as a config diff in review; the `protectedConfigGlobs` guard requires a reviewer to read it; optional adapter snapshot |
| A file with violations moved outside the configured `roots` (or into an excluded path) drops out of the count; `update` then shrinks the baseline and the guard sees only shrinking counts | CODEOWNERS on the config; reviewer lens `gate-bypass` on deleted baseline entries whose file still exists |
| An agent narrows a rule's `include` (or `roots`), runs `update` (it prints LOOSENED and exits 0), and commits config, snapshot and shrunk baseline together; later checks pass | CODEOWNERS on config, snapshot and baseline; `protectedConfigGlobs` makes the diff reviewable; the LOOSENED line in the `update` output is the review cue |
| A `pattern` rule is a text heuristic: the comment stripper skips JS and TS regex literals but is not a parser (template literal `${}` nesting, exotic literals), so a banned call can still hide | back every security-relevant ban with an AST linter adapter; use `stripComments: "none"` for rules that must see everything |
| `--no-verify` skips every local hook | CI `Lint` job as a required status check; deploy preflight |
| A new frozen scope needs a lint config edit, but that edit can be trivial | reviewer lens; per-PR total check |
| Required status check is a platform setting | cannot be verified from the repo; record it in the ledger as a manual step |
| An agent can run `rm` or `git` on the gate files directly | `agent-guard` rule `protect-gate` (a speed bump), `permissions.deny`, CODEOWNERS; real containment is branch protection |
| oxlint still honors `.gitignore` while walking a root directory | list the ignored paths in review; prefer explicit file roots for critical code |

Origin: these holes were found one by one while hardening a production kit; each became a test. The ratchet alone would have been bypassable five different ways.
