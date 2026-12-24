# Pitfalls: every bypass hole and bug the rollout found

When to read this: before you design or review any gate, ratchet, guard, check or rollout step, and whenever a check "passes" in a way that feels too easy. Each pitfall has a symptom (what you will see), a cause, the control that closes it, the test that locks the control (the script or test that owns it), and an origin note. If you cannot name the locking test of a control you are about to ship, you do not yet have the control.

## Reading the entries

Locking-test paths use these prefixes (all relative to the plugin root):

| Prefix | Path |
|---|---|
| KIT | `skills/ratchet-gate/scripts/kit/test` |
| GUARD | `skills/agent-guard/scripts/test` |
| AUDIT | `skills/trust-audit/scripts` |
| CODIFY | `skills/codify-correction/scripts` |
| TEMPL | `skills/codify-correction/templates` |
| VERIFY | `skills/pyramid-verify/scripts` |
| BURN | `skills/ratchet-burndown/scripts` |
| COV | `skills/trust-coverage/scripts` |
| HOOKS | `hooks` |
| TOOLS | `tools` |
| STACK | `skills/trust-pyramid/scripts` |

A case is named in quotes after the file. "Residual" means no script can lock the control; the entry then names the documented limit and the lower layer that contains it. A control with neither a locking test nor a stated residual is a defect in this file; report it.

Three standing rules the whole list teaches: a gate the agent can edit is not a gate; a check that returns nothing on error is worse than no check; a rule without a failing case proves nothing.

## A. Gate and ratchet semantics

#### P1. Baseline edited upward by hand

- Symptom: a pull request quietly raises a count in the baseline file and the gate goes green.
- Cause: the baseline is a plain committed file the author can edit.
- Control: guard-baseline compares the new baseline with the BASE version: no (file, rule) count may grow.
- Locking test: KIT/guard-baseline.test.mjs ("P1 a hand-raised count fails").

Origin: the first hardening wave after the gate shipped; a hand edit could raise counts, drop rules or move counts between files.

#### P2. A rule removed from `enabledRules`

- Symptom: a rule vanishes from the baseline's rule list and its legacy violations disappear with it.
- Cause: turning a rule off looks like cleaning.
- Control: guard-baseline invariant 1: no rule may leave `enabledRules`.
- Locking test: KIT/guard-baseline.test.mjs ("P2 removing a rule from enabledRules fails").

Origin: part of the same hardening commit as P1.

#### P3. Counts moved to another or a new file

- Symptom: the old file's count drops while a new file starts with a hit of its own.
- Cause: counts are keyed per file, so moving code looks like a fix.
- Control: renamed files inherit their entries through `git diff -M`; a new file starts at limit 0.
- Locking test: KIT/guard-baseline.test.mjs ("P3 moving counts to a new file fails").

Origin: moving counts was one of the original hand-edit holes.

#### P4. Baseline file deleted

- Symptom: a pull request deletes the baseline and the next run reports "no baseline, nothing frozen" or fails to start.
- Cause: a missing file reads as an empty baseline.
- Control: only a missing BASE baseline passes; a baseline that existed at base may not be deleted.
- Locking test: KIT/guard-baseline.test.mjs ("P4 deleting the baseline fails").

Origin: part of the first hardening commit.

#### P5. Unknown CI base sha read as "no baseline at base"

- Symptom: on a shallow CI clone the history guard passes everything.
- Cause: a missing base commit was treated as "the baseline did not exist at base".
- Control: an unknown base sha exits 2 (fail loud); base resolution order is `--base`, `TRUST_BASE_SHA`, the CI-provided variables, then `git merge-base HEAD <baseRef>`; CI jobs fetch full history.
- Locking test: KIT/guard-baseline.test.mjs ("P5 an unknown base sha exits 2", "base sha resolution order").

Origin: found in the hardening follow-up; CI jobs gained `fetch-depth: 0`.

#### P6. `frozenScopes` as a backdoor

- Symptom: a diff adds a scope like `**` and every existing violation becomes frozen, including ones that should fail.
- Cause: a scope freezes violations the baseline never tracked.
- Control: catch-all scopes (`""`, `.`, `./`, `*`, `**`, `**/*`) are rejected AND a new scope needs a lint-config edit in the same diff; the same rule applies to a newly enabled rule; under a trusted new scope only pairs the base did not track may appear.
- Locking test: KIT/guard-baseline.test.mjs ("P6 frozenScopes: catch-alls fail", "P6 a newly enabled rule needs a lint config change"); KIT/ratchet.test.mjs ("14 --freeze-scope freezes only untracked pairs").

Origin: accepted residual: a new frozen scope needs a lint-config change, and that change can be trivial (see P34).

#### P7. The swap hole

- Symptom: a PR fixes one violation and adds another of the same rule in the same file; counts match, the gate passes.
- Cause: keys are (file, rule) counts, not line numbers or fingerprints.
- Control: documented residual. Mitigations: every run prints the total debt line, reviewers read the diff, and an optional future fingerprint mode. Moved code in a NEW file starts at 0.
- Locking test: KIT/ratchet.test.mjs ("23 every run prints the debt line"). Residual: the swap itself is accepted by design; the printed debt line and the reviewer reading the diff are the mitigation, documented in `bypass-holes.md`.

Origin: the research found the same hole in every count-based baseline (ESLint suppressions, PHPStan baselines).

#### P8. An improvement not written to the baseline leaves headroom

- Symptom: someone fixes five violations, does not shrink the baseline, and a later PR adds five new ones without failing.
- Cause: the baseline kept the old, higher count.
- Control: check mode fails on an unshrunk improvement ("fixed, run update and commit"); pre-commit auto-shrinks and re-stages the baseline.
- Locking test: KIT/ratchet.test.mjs ("7 an improvement not written to the baseline fails check", "6 pre-commit shrinks the baseline").

Origin: scenario 8 of the original deliberate-violation proofs.

#### P9. Pre-commit on a partially staged file lints the disk, not the index

- Symptom: the hook passes but the committed content has the violation (or the reverse).
- Cause: the linter reads the working tree while the commit holds a different version.
- Control: pre-commit REFUSES partially staged files and says how to stage fully or stash.
- Locking test: KIT/ratchet.test.mjs ("5 partially staged files are refused").

Origin: pre-commit cannot vouch for a partial state, so it refuses instead of guessing.

#### P10. Other agents' uncommitted fixes live in the same working tree

- Symptom: a pre-push run fails because the tree is "better" than the baseline, or passes because of someone else's uncommitted edit.
- Cause: parallel sessions share the working tree.
- Control: pre-push only WARNS on stale entries; regressions still fail; check mode (CI) fails on stale.
- Locking test: KIT/ratchet.test.mjs ("7 an improvement not written to the baseline fails check but only warns in pre-push").

Origin: multi-agent reality in one folder; pre-push uses "may shrink" as a warning, CI as an error.

#### P11. A cleaned rule refrozen by `update`

- Symptom: a rule that reached zero comes back with new frozen entries after someone runs update.
- Cause: update freezes whatever it finds.
- Control: update never raises an enforced rule's count; a regression on an enforced rule is "blocked" (exit 1); only rules not yet in `enabledRules` are frozen.
- Locking test: KIT/ratchet.test.mjs ("9 update never raises an enforced rule", "10 a cleaned rule cannot be re-frozen").

Origin: the zero-tolerance property of rules that leave the baseline.

#### P12. `update` run by a human after loosening the config

- Symptom: a loosened config plus a human running update looks like a clean refresh.
- Cause: nothing technical can tell a deliberate loosening from a refresh.
- Control: make it explicit: update prints every `LOOSENED` entry; the snapshot and baseline are reviewed diffs; put both files under CODEOWNERS for a hard gate.
- Locking test: KIT/config-snapshot.test.mjs ("probe: a new override entry (loosening) fails check and pre-push; update prints LOOSENED"). Residual: a human can still loosen on purpose; CODEOWNERS on the snapshot and baseline is the hard gate.

Origin: stated openly as the known limit of the config snapshot.

#### P13. An adapter crash or empty output read as clean

- Symptom: the gate is green because the linter produced nothing.
- Cause: error paths returned an empty diagnostic list.
- Control: any crash, unparsable output, unknown rule id, missing manifest or fileless diagnostic exits 2; no tool error ever exits 0.
- Locking test: KIT/ratchet.test.mjs ("18 setup and tool errors exit 2"); KIT/adapters-pattern.test.mjs ("an unreadable file exits 2").

Origin: "failing closed everywhere" was a rollout-wide lesson: a gate that returns empty on error is worse than no gate.

#### P14. `enabledRules` incomplete

- Symptom: update freezes the first violation of a rule the adapter never saw, or a rule is silently not enforced.
- Cause: the tool cannot list its own rules.
- Control: adapters must return the COMPLETE enabled list, or read a committed manifest; a diagnostic with an unknown rule id exits 2.
- Locking test: KIT/adapters-sarif.test.mjs ("analyze exits 2 for a rule that is not in the manifest"); KIT/ratchet.test.mjs ("11 a newly enabled rule is a regression until update freezes it").

Origin: tflint and Trivy needed committed manifests for exactly this reason.

#### P15. Hand-resolving a baseline merge conflict

- Symptom: after a rebase the baseline conflicts; someone picks one side and the counts are wrong.
- Cause: baselines are generated, not authored.
- Control: never hand-resolve; regenerate after the rebase; keep the file sorted with one entry per line so it merges well.
- Locking test: KIT/baseline.test.mjs ("serializeBaseline is deterministic"). Residual: the regeneration after a rebase is a human or orchestrator step documented in `ratchet-algorithm.md`.

Origin: the burn-down orchestration rule: only the orchestrator runs update, and never hand-edits a baseline.

#### P16. Warn-level rules are not baselined by some tools

- Symptom: a rule "enabled" at warn level has unlimited violations that never fail anything.
- Cause: ESLint suppressions apply to error-level rules only.
- Control: every enforced rule is an error; a warning is prose; the snapshot records severity so a downgrade is loosening.
- Locking test: KIT/config-snapshot.test.mjs ("compareSnapshots: a changed value is a loosening"). Residual: no test pins the per-tool warn-versus-error handling; keeping every enforced rule at error level is a consumer config convention that the snapshot then protects.

Origin: stated in the ESLint suppression documentation and confirmed in the rollout.

#### P17. A selector that matches zero files passes forever

- Symptom: a new rule is green on day one and stays green after the mistake it should catch is reintroduced.
- Cause: a typo in a glob or a rule scoped to a folder that does not exist.
- Control: fail on zero matches; prove each rule fails on a real past mistake (mutation check); a discovery canary for inventories.
- Locking test: VERIFY/inventory-check.test.mjs ("a row that matches nothing is stale"); CODIFY/rule-proof.test.mjs ("a rule that matches nothing (bad fixture exits 0) fails").

Origin: ArchUnitTS fails on zero matches; the same idea was copied into every detector.

#### P18. Raw baseline totals mislead when rules or scopes widen

- Symptom: "debt grew from 15,696 to 23,071 in a day" when two rules and a scope were enabled.
- Cause: the total mixes widening with regression.
- Control: report a like-for-like trend over the intersection of enabled rules per consecutive commit pair, and show newly enabled rules and scope additions as "widening".
- Locking test: COV/baseline-history.test.mjs ("like-for-like: new rules are widening, not regression", "growth without widening is GROWTH").

Origin: the backend baseline total rose in one day because the gate widened, not because code got worse.

#### P19. Hint commands hardcoded to npm

- Symptom: failure output tells a Terraform or Python repo to run `npm run lint:fix`.
- Cause: hints were written for the first consumer.
- Control: hints come from config (`fixCommand`, `updateCommand`, `baseline`); no hardcoded package manager.
- Locking test: none by script. Residual: no shipped test pins that failure hints come from the config; the vendored kit takes them from the kit config keys, and the config snapshot records the config.

Origin: non-npm consumers (Terraform) exposed it.

#### P20. A CI job that runs only on pull requests

- Symptom: the team pushes to the default branch and the CI gate never runs.
- Cause: the workflow triggers only on `pull_request`.
- Control: add a push trigger for the default branch (with path filters if needed); base sha falls back to the event's `before`.
- Locking test: AUDIT/detect-enforcement.test.mjs ("flags a hook that runs no check, unactivated committed hooks, and CI that skips push"). Residual: the shipped workflow templates carry the push trigger.

Origin: the migration replay workflow gained a push trigger after this was found.

## B. Config and suppression bypasses

#### P21. Suppression comments hide violations

- Symptom: counts fall because `eslint-disable` style comments appear, not because code improved.
- Cause: a suppression removes the diagnostic before the ratchet counts it.
- Control: every disable directive is itself a counted violation (`disable-directive`), unused ones too (`unused-disable-directive`); Stylelint runs with `ignoreDisables: true`; IaC tools' ignore comments count as findings.
- Locking test: KIT/adapters-sarif.test.mjs ("analyze counts suppressionPatterns as disable-directive"). Residual: no shipped test covers the eslint, oxlint or stylelint directive handling (unused-directive reporting and `ignoreDisables` are consumer config options); the config snapshot and review hold them.

Origin: 13 dead disable comments surfaced when unused directives became violations.

#### P22. Config narrowing drops counts without fixing anything

- Symptom: an `overrides` entry, ignore pattern, plugin removal or severity downgrade makes violations vanish.
- Cause: the ratchet counts diagnostics, not configuration.
- Control: a committed config snapshot of the EFFECTIVE config; loosening fails (check and pre-push), stale fails in check and warns in pre-push; only update rewrites it.
- Locking test: KIT/config-snapshot.test.mjs ("stale: a stricter config fails check", "probe: a new override entry", "probe: an ignore key (value change)", "cli: a missing snapshot fails check").

Origin: a reviewer still found three holes after the first snapshot (a package.json key, an ignore file, base rules missing), closed in the next patch.

#### P23. An ignore file silently dropped files

- Symptom: files are not linted though they are in the roots.
- Cause: the linter read a legacy `.eslintignore` by default.
- Control: always pass the flag that disables ignore-file reading, and exit 2 when a root `.eslintignore` exists.
- Locking test: KIT/adapters-eslint-oxlint.test.mjs ("eslint analyze exits 2 for a missing config option, a missing file, a missing binary and a stray .eslintignore").

Origin: oxlint read `.eslintignore` by default; `.gitignore` is still honored by directory walks (documented).

#### P24. A second config source swaps the rules

- Symptom: a `stylelint` key in `package.json` or a nested config changes what runs, while the snapshot looks unchanged.
- Cause: the tool's config discovery merged or preferred another source.
- Control: exit 2 on any second config source; the lint run and the snapshot use the SAME explicit config file.
- Locking test: KIT/config-snapshot.test.mjs ("probe: an ignore key (value change)"). Residual: no shipped test covers the stylelint second-config-source check; the snapshot and the single explicit config path are the containment.

Origin: found in review of the snapshot guard.

#### P25. An override replaces the whole rule config

- Symptom: a sanctioned-owner override repeats a long `no-restricted-imports` list and the copies drift.
- Cause: in some linters an override replaces, not merges, a rule's options; override order matters.
- Control: build shared lists in code (a generated config) and mind override order; the snapshot records the effective list so drift shows.
- Locking test: KIT/config-snapshot.test.mjs ("probe: a new override entry (loosening)"). Residual: authoring discipline in the consumer config; the snapshot records the effective list.

Origin: a restricted-imports pattern was repeated four or more times and drifted in one client.

#### P26. `extends` does not carry `plugins` or `env`

- Symptom: defaults silently enable extra rules and drop globals.
- Cause: a base config's plugins and env are not inherited through `extends`.
- Control: keep `plugins` and `env` in the consumer config; the adapter's enabled-rule list is read after resolution, so the extras are counted.
- Locking test: KIT/adapters-eslint-oxlint.test.mjs ("rulesOfPrintedConfig reports top-level rules and rules that only an override turns on"). Residual: keeping `plugins` and `env` in the consumer config is authoring discipline.

Origin: unexpected extra rules and missing globals appeared in the first consumer.

#### P27. Enabling the jest plugin turns on its whole correctness category

- Symptom: hundreds of unrelated test-lint errors after enabling one test rule.
- Cause: the plugin enables a category by default.
- Control: enable the plugin and turn every other rule off explicitly; the snapshot lists the effective rules.
- Locking test: none by script. Residual: no shipped test covers the jest plugin category default; it is an oxlint configuration convention, and the snapshot lists the effective rules so a surprise shows up as a diff.

Origin: base config comment explains why every other jest rule is explicitly off.

#### P28. A rule enabled only inside an `overrides` entry was refrozen as "just turned on"

- Symptom: update froze violations of a rule that was already enforced for some files.
- Cause: the adapter read only the top-level rule list.
- Control: `enabledRules` includes rules turned on inside overrides.
- Locking test: KIT/adapters-eslint-oxlint.test.mjs ("rulesOfPrintedConfig reports top-level rules and rules that only an override turns on").

Origin: a patch release (v1.7.0 of the origin kit).

#### P29. Plugin list order depends on the checkout path

- Symptom: the config snapshot differs between worktrees and machines for the same config.
- Cause: the tool prints its plugin list in a path-dependent order.
- Control: compare set-valued items as SETS and canonicalize JSON (sorted keys).
- Locking test: KIT/config-snapshot.test.mjs ("probe: plugin list order does not matter (set semantics)"); KIT/baseline.test.mjs ("canonical JSON: key order never changes the text or the hash").

Origin: found when parallel worktrees were introduced (a patch release of the origin kit).

#### P30. Tools that cannot list their rules

- Symptom: a disabled plugin still shows its rules as enforced; narrowing keys are silently honored.
- Cause: no self-description.
- Control: a committed rule manifest; unknown rule id exits 2; disabled plugins drop their rules; narrowing keys exit 2.
- Locking test: KIT/adapters-sarif.test.mjs ("analyze exits 2 for a rule that is not in the manifest", "builds enabledRules from the manifest"). Residual: the disabled-plugin and narrowing-key cases have no dedicated test.

Origin: a bug found in a follow-up: disabled tflint plugins still had rules in `enabledRules`.

#### P31. Styling escapes the style linter

- Symptom: raw colors and radii appear in `style=""` attributes, template `<style>` blocks or inline `styles` arrays and nothing fails.
- Cause: the style linter reads only stylesheet files.
- Control: `postcss-html` for HTML files plus a lint rule that bans inline `styles` arrays, so every styling path is covered.
- Locking test: none by script. Residual: no shipped test covers the stylelint adapter; the consumer Stylelint config and the lint rule that bans inline styles own the coverage of every styling path.

Origin: five thousand legacy hits were frozen only after these paths were closed.

#### P32. Timing hacks through aliases

- Symptom: `window.setTimeout` or `globalThis['setTimeout']` passes the timer rule.
- Cause: the rule matched only bare calls.
- Control: resolve member and computed access in one helper.
- Locking test: TEMPL/eslint-plugin-skeleton.test.mjs ("invalid: bare call, alias member, computed literal and template keys").

Origin: the helper that resolves `window.`, `globalThis.` and `self.` access closed the alias hole.

#### P33. Security rules missed computed members, `self.`, `as` wrappers and property writes

- Symptom: a token store call written in an unusual form passes the storage rule.
- Cause: heuristic rules had undocumented blind spots.
- Control: adversarial review of syntax variants; a README "NOT detected" list; fast patch with a test per variant.
- Locking test: TEMPL/eslint-plugin-skeleton.test.mjs ("invalid: bare call, alias member, computed literal and template keys"). Residual: adversarial review of syntax variants is a reviewer step; the skeleton test pins the variants already found.

Origin: a review round found the gaps right after release; the fix shipped as the next minor version.

#### P34. Residual narrowing seen only in review

- Symptom: an override switching a rule off for some files, a boundary rule's path narrowed, or a text rule's extension list shrunk; counts drop, no fix happened.
- Cause: some narrowing is visible only as a config diff.
- Control: CODEOWNERS on config files, snapshot and baseline; the reviewer lens "can this diff lower a count, narrow a config, add a suppression, edit a protected file?".
- Locking test: none by script. Residual: documented in `bypass-holes.md` and the README; contained by CODEOWNERS and the separate reviewer. No shipped test covers the CODEOWNERS snippet.

Origin: accepted residual risk recorded by the owner in the rollout.

## C. Vendoring and tooling

#### P35. The vendored kit edited by an agent

- Symptom: a consumer's copy of the gate behaves differently from the released version.
- Cause: the copy is just files in the repo.
- Control: sha256 verification of the vendored directory in pre-push and CI; never hand-edit; sync by tag.
- Locking test: KIT/vendor.test.mjs ("verify-vendor exits 1 when a vendored file is edited, added or deleted").

Origin: kits are tagged and synced by tag so consumers never see half-done work.

#### P36. The self-attested hash is rewritable together with the files

- Symptom: an editor changes the kit and `VERSION.json` together and verification passes.
- Cause: the hash sits inside the copy it describes.
- Control: the coverage report recomputes the hash from the SOURCE tag and compares (TAMPERED, exit 1); state the limit wherever the local check is described.
- Locking test: COV/coverage.test.mjs ("an edited vendored file is TAMPERED even when VERSION.json was rewritten").

Origin: stated openly in the README: the local check is self-attested; only coverage anchors it.

#### P37. CRLF checkouts change hashes

- Symptom: verification fails on Windows for an unmodified kit.
- Cause: line endings differ.
- Control: LF-normalize content before hashing; the file set is part of the hash (sorted path and content pairs).
- Locking test: KIT/vendor.test.mjs ("the hash is stable across CRLF", "the path is part of the hash").

Origin: found on Windows consumers.

#### P38. Stale files after an upgrade

- Symptom: a removed kit file still sits in the consumer and still runs.
- Cause: the upgrade merged instead of replaced.
- Control: replace the vendored directory, do not merge.
- Locking test: KIT/vendor.test.mjs ("re-syncing replaces the directory: a stale file disappears").

Origin: the sync tool replaces the directory.

#### P39. Spawning the husky shell shim does nothing on Windows

- Symptom: hooks are silently not installed; `core.hooksPath` is empty.
- Cause: `node_modules/.bin/husky` is a shell shim that does not execute when spawned.
- Control: import husky through node inline in the `prepare` script; the only silent exit is the husky module being absent; assert `core.hooksPath` after install.
- Locking test: none by script. Residual: no shipped test runs the husky `prepare` snippet; verify it by running the install script on a Windows checkout.

Origin: hook-not-installed was silent until the acceptance check read `core.hooksPath`.

#### P40. A committed hook nobody activated protects nothing

- Symptom: hook files exist, nothing runs on commit.
- Cause: file presence is not activation.
- Control: coverage checks activation (`core.hooksPath`), not file presence.
- Locking test: COV/coverage.test.mjs ("committed hooks outside .husky count only when core.hooksPath points there").

Origin: repos without npm needed a different install path and a coverage tool that understands it.

#### P41. The Windows command-line length limit

- Symptom: the boundary tool fails with a "command line too long" error on large staged sets.
- Cause: a long file list passed as arguments.
- Control: above 200 files, run on roots and filter the results; chunk arguments everywhere.
- Locking test: none by script. Residual: no shipped test covers the more-than-200-files fallback of the depcruise adapter; check it by running the gate on a large tree on Windows.

Origin: fixed in a patch release of the boundary adapter.

#### P42. An autofixer mangled code and left unused imports

- Symptom: `void x;` became `x;`, a double type assertion collapsed, imports stayed unused.
- Cause: the linter's `--fix` applied other rules' fixes and made incomplete edits.
- Control: burn-down fixes only a vetted allowlist, runs a repair pass (restore `void x;`, refuse a collapsed assertion, drop unused named imports, keep side-effect imports), re-lints, type-checks, runs related tests, and rolls everything back on any failure, including unexpected exceptions.
- Locking test: BURN/lib/autofix-repair.test.mjs ("pre-existing unused imports are left alone"); BURN/burn-down.test.mjs ("failing related tests roll everything back").

Origin: the transaction pattern (allowlist, repair, re-check, total rollback) is the valuable part.

#### P43. Pre-existing type errors would block every fix

- Symptom: burn-down refuses all work because the typecheck was already failing.
- Cause: a strict "no type errors" check.
- Control: tolerate existing errors only when the post-fix errors, ignoring line and column, are a subset of the originals.
- Locking test: BURN/burn-down.test.mjs ("pre-existing typecheck errors are tolerated when the post-fix errors are a subset").

Origin: a rule of the burn-down tool since its first release.

#### P44. Per-call config discovery is slow

- Symptom: a style lint run takes ten seconds instead of one.
- Cause: config discovery per call.
- Control: pass the explicit root config on every run.
- Locking test: none by script. Residual: no shipped test pins the explicit config path of the stylelint adapter; the gate config names its root config explicitly.

Origin: about 10 seconds versus 1.2 seconds measured.

#### P45. Slow checks in the wrong layer

- Symptom: commits take minutes, so people use `--no-verify`; or a check needing credentials runs where none exist.
- Cause: placement ignored cost.
- Control: choose the cheapest layer that runs before the change matters; boundary checks and full test suites in pre-push and CI (partial mode is inexact for cycle and reachability rules); CI is the layer that cannot be skipped; a watchdog kills a hung pre-push.
- Locking test: none by script. Residual: placement is judgment, documented in `wiring-hooks-ci.md`; no script checks which layer a check runs in.

Origin: depcruise cost about 5 seconds per commit, `terraform validate` needs init and credentials, a full suite took about 3 minutes.

#### P46. Regex pitfalls in boundary rules

- Symptom: a boundary rule flags too much, or type-only imports count as cycles, or runtime-loaded files look like orphans.
- Cause: unescaped dots, no type-only exclusion, no explicit orphan exceptions.
- Control: escape literal dots, exclude type-only imports from cycle rules, give runtime-loaded files an explicit `pathNot`.
- Locking test: KIT/adapters-depcruise.test.mjs ("readRules requires a unique name per forbidden rule"). Residual: regex escaping and the type-only cycle exclusion are authoring discipline in the consumer rule file.

Origin: a fix commit "escape literal dots in boundary regexes".

#### P47. A documented gate that does not exist in the checkout

- Symptom: prose says "use the service CLI" but the CLI is not there.
- Cause: documentation outran the code.
- Control: verify the gate is present before documenting or enforcing it; the rule table check requires each enforcement reference to exist.
- Locking test: AUDIT/rule-table-check.test.mjs ("failure path: dangling enforcement, missing script, missing reason").

Origin: several documented tools could not be found in the checkout that was read and were flagged unverified.

## D. Rules and false positives

#### P48. False positives kill trust

- Symptom: a color rule flags `'#feedback'`, a hex-alpha rule flags element ids, a role rule flags account types; people start ignoring or disabling the rule.
- Cause: the pattern was written from the happy case and never tried against ordinary code.
- Control: anchor patterns (full-token regexes, start and end markers), keep an allowlist of keys and contexts, add one test per false positive, and ship the fix as a patch release.
- Locking test: CODIFY/rule-proof.test.mjs ("a good example that fails is a false positive").

Origin: several rules of the first style and security plugins were patched within days of release for exactly these cases.

#### P49. Big-bang text bans are noisy

- Symptom: a ban on a common construct (for example `BigInt` on a string read from the database) lights up legitimate code across the repo.
- Cause: the ban was written as absolute before the legitimate uses were counted.
- Control: freeze the existing hits in the baseline, narrow the rule to the harmful shape later, and record the legitimate shape as a test.
- Locking test: KIT/adapters-pattern.test.mjs ("end to end: update freezes legacy hits"). Residual: the narrowing is a later, reviewed change.

Origin: the first text ban over a large legacy tree produced the highest false-positive count of the rollout.

#### P50. Patterns required by a third party get flagged

- Symptom: a vendor SDK demands a call shape the rule bans.
- Cause: the rule has no notion of an externally imposed pattern.
- Control: freeze with a written reason or add an allowlist entry that carries the reason; the entry is a review trigger (P78), not an authorization.
- Locking test: none by script. Residual: whether the written reason is true is a reviewer judgment; no script checks it.

Origin: found while freezing the first consumer.

#### P51. A mechanical bulk rewrite broke code

- Symptom: after an automated rewrite, a string that contained an escape sequence now holds literal digits, and behavior changed with all lint green.
- Cause: the rewrite tool treated escapes as text.
- Control: bulk rewrites go through the burn-down transaction (allowlisted fixers, repair pass, typecheck, related tests, rollback), and any rewrite of string content gets a test that exercises the rewritten strings.
- Locking test: BURN/burn-down.test.mjs ("a typecheck that gets worse rolls everything back", "failing related tests roll everything back").

Origin: a text rule's autofix replaced a unicode escape inside a regex with literal digits, and only a test exercising the regex caught it.

#### P52. Lint cleanups exposed real bugs

- Symptom: while clearing debt, cleanups surface a spread of an unresolved Promise, specs that can never fail, unreachable branches and silent fallbacks.
- Cause: debt hides defects; cleaning it is also bug finding.
- Control: every real bug found during a cleanup gets a regression test in the same change, and is not folded into a "mechanical" commit.
- Locking test: none by script. Residual: the reviewer lens "does a cleanup change behavior without a test?" (`pyramid-reviewer` agent); the ratchet-burndown skill forbids bundling behavior changes.

Origin: the cleanup waves of the first consumer found several such defects.

#### P53. Name-pattern contracts are heuristics

- Symptom: a rule that finds PII by field-name regex or "encrypted" by column suffix misses a renamed field and flags an innocent one.
- Cause: the rule infers meaning from a name.
- Control: use the heuristic to catch the common regression, say so in the rule message and README, and pair it with an architectural control (a typed wrapper, a single reader) that does not depend on names.
- Locking test: none by script. Residual: stated in `rule-pattern-catalog.md` for the affected families (SEC and DB); the paired architectural control is the lock.

Origin: accepted limitation of two contract tests.

#### P54. Extractor blind spots

- Symptom: a feature map is complete on paper while a second routes array, an unreachable routes file, an aliased `.Screen`, a destructured `Screen` or a duplicate key is not seen.
- Cause: regex extraction over source that has several valid shapes.
- Control: count the raw tokens versus the extracted tags and fail on mismatch; keep a fixture per blind spot.
- Locking test: VERIFY/feature-map-check.test.mjs ("extractor blind spots are loud: rawCount mismatch and duplicate keys (P54)").

Origin: found by reviewing the first extractor against its own consumer.

#### P55. A sibling repo's map silently skipped in CI

- Symptom: the cross-repo map check passes because the sibling checkout is absent in CI.
- Cause: a missing sibling was treated as optional.
- Control: make the sibling REQUIRED through an explicit flag, so absence exits 2. Known limit: a pull request touching both repos passes only after the other one merges.
- Locking test: VERIFY/feature-map-check.test.mjs ("a sibling map is REQUIRED when configured (P55)").

Origin: the limit is documented where the flag is described.

#### P56. A baseline cap that does not ratchet

- Symptom: `maxEntries` or `maxTotal` stays higher than the current count, leaving headroom to add entries.
- Cause: the cap was set once and never lowered.
- Control: the cap must equal the current entry count, so any addition fails and any removal requires lowering it.
- Locking test: VERIFY/feature-map-check.test.mjs ("baselines: maxEntries must equal the entry count (P56)"); KIT/adapters-pattern.test.mjs ("maxTotal is a second ceiling").

Origin: found when a second baseline file copied the first one's cap without ratcheting.

#### P57. A new guard or screen not classified

- Symptom: a new guard, route or screen exists and no table says what it must do.
- Cause: classification was optional.
- Control: the classification table FAILS on unknown entries, so adding one forces a decision.
- Locking test: VERIFY/feature-map-check.test.mjs ("a screen the map does not claim fails until it is classified (P57)").

Origin: part of the same extractor work as P54.

#### P58. Code landed outside the gate

- Symptom: a new directory or file type is never linted, so the ratchet is green while a whole area is unchecked.
- Cause: roots and file extensions were fixed when the gate was installed.
- Control: coverage lists the directories and file types that no root or rule reaches; bring them under the gate or list them as known uncovered with a reason.
- Locking test: COV/coverage.test.mjs ("uncovered repos and non-git folders are listed and only warn"). Residual: the test covers repo-level gaps only; directories inside a covered repo that no rule reaches are a trust-audit finding.

Origin: a mobile and a documentation folder were found uncovered after the first rollout.

#### P59. Documentation of a rule drifts from code

- Symptom: prose says a script does X; the script changed and the prose still says X.
- Cause: two copies of one fact.
- Control: derive lists from code, or test the prose against the code; the rule table check ties every documented rule to its enforcement.
- Locking test: AUDIT/rule-table-check.test.mjs ("failure path: dangling enforcement, missing script, missing reason"); TOOLS/validate.test.mjs ("skill: script not mentioned by name in SKILL.md fails").

Origin: a documented list of which scripts skip a preflight went stale after the scripts changed.

#### P60. Contradicting prose misleads workers

- Symptom: two commit formats in two files, a page that allows a forbidden model, a "never" that dozens of files violate, references to removed tools.
- Cause: prose written in different waves.
- Control: a contradiction audit as its own wave (`trust-audit` plus an inventory of prose claims); where the claim is checkable, replace it with an enforced rule (P59).
- Locking test: none by script for free prose. Residual: the audit wave and the `inventory-prose` check cover checkable claims only; the rest is reviewer work.

Origin: the contradiction audit wave of the rollout found more than a dozen such cases.

## E. Agent guard

#### P61. Heredoc bodies and quoted strings read as commands

- Symptom: `grep "git push" file` or a commit message mentioning a protected command is denied.
- Cause: rules matched the raw command text.
- Control: strip heredoc bodies, then quoted strings, before matching; match raw text only where the evidence lives inside quotes (a commit message check).
- Locking test: GUARD/engine.test.mjs ("exemptIf looks at the command text with quotes kept", "stripQuoted empties quoted strings", "stripHeredocBodies drops bodies").

Origin: the first guard version denied harmless search commands.

#### P62. One rule ran on raw text and denied a heredoc

- Symptom: a heredoc that merely mentioned protected paths was denied by one rule while others were fine.
- Cause: normalization was applied per rule, and one rule was missed.
- Control: apply the same normalization to EVERY shell rule, in one place before any rule runs.
- Locking test: GUARD/guard.test.mjs ("review fixes: P62 every shell rule uses the same normalization").

Origin: found one rule after the normalization fix shipped.

#### P63. Command prefixes and verb parsing

- Symptom: `git.exe push`, `git -C x push`, `git -c k=v push`, `git --no-pager push` and `tofu -chdir=... apply` pass; meanwhile bare `git branch` and `git stash list; echo` are falsely denied, and `git clean -d -f` flag order matters.
- Cause: a regex anchored on the literal command name.
- Control: a prefix regex plus a verb parser that skips global options, with each of these as a regression test, including the false-deny cases.
- Locking test: GUARD/guard.test.mjs ("review fixes: P63 prefix forms").

Origin: each case was a separate escape or false deny found in use.

#### P64. MultiEdit bypassed the content checks

- Symptom: an em dash or an entity edit inside `edits[]` of a multi-edit call passes.
- Cause: the checks read `new_string` of the single-edit shape only.
- Control: handle every edit shape (Write `content`, Edit `new_string`, MultiEdit `edits[].new_string`, notebook cell source).
- Locking test: GUARD/guard.test.mjs ("review fixes: P64 MultiEdit").

Origin: found by trying the other tool shapes after the first checks passed.

#### P65. Machine-generated user messages counted as grants

- Symptom: a task notification, a compaction summary, a CI event, a system reminder or a local-command caveat unlocks a gated action.
- Cause: all `role: user` lines of the transcript were treated as typed by the human.
- Control: filter machine-generated messages by their markers and drop sidechain (subagent) lines; only typed human text can grant.
- Locking test: GUARD/transcript.test.mjs ("machine-generated user messages are never grants (P65)").

Origin: stated as the core invariant of the grant reader.

#### P66. Slash commands not recognized as grants

- Symptom: the user types a command that means "yes, do it" and the guard still denies.
- Cause: the transcript stores a command as tags, not text.
- Control: convert command tags into text before matching.
- Locking test: GUARD/transcript.test.mjs ("slash commands become text (P66)").

Origin: found in first use of an explicit grant command.

#### P67. Grant lost in a long session

- Symptom: the guard denies an action the user clearly asked for earlier in a long session.
- Cause: only the last 4 MB of the transcript was read.
- Control: read progressively, 4 MB, then 32 MB, then the whole file.
- Locking test: GUARD/transcript.test.mjs ("long session: the typed message beyond the 4 MB tail is still found (P67)").

Origin: long sessions pushed the grant out of the first window.

#### P68. "Don't commit" counted as a commit request

- Symptom: a message saying not to commit unlocks committing.
- Cause: keyword matching without negation.
- Control: negation-aware matching for every grant phrase.
- Locking test: none by script. Residual: no shipped test pins the negation-aware matching of grant phrases; it lives in the grant matcher and is checked by review.

Origin: found in review of the grant patterns.

#### P69. One approval unlocked unrelated schema work

- Symptom: any answer `Approve as proposed` to an unrelated question unlocked schema changes.
- Cause: the answer value alone was trusted.
- Control: the answer value must match exactly AND the question text must match the domain regex, within a TTL.
- Locking test: GUARD/transcript.test.mjs ("approval TTL: a fresh answer grants", "forged approval: a typed message").

Origin: the structured-answer grant was tightened after review.

#### P70. Cloud rules blocked too much, then too little

- Symptom: the first cloud rule denied non-infrastructure verbs (exec, invalidation, object puts) and was disabled by frustrated users.
- Cause: a blanket "all cloud writes" rule.
- Control: a denylist of mutating infrastructure verbs, over an allowlist of operational service and verb pairs.
- Locking test: GUARD/guard.test.mjs (": denies", ": allows near-misses").

Origin: tuned over several releases of the guard rules.

#### P71. The agent can edit its own hooks and settings

- Symptom: an agent deletes the guard, or loosens a deny rule, to get unstuck.
- Cause: the guard lives in files the agent can write.
- Control: three layers, `permissions.deny` on the paths, a guard rule on the same paths, and a human-only environment bypass; deliver fixes by backup, copy, test and an auto-restore installer.
- Locking test: GUARD/e2e-hook.test.mjs ("the guard protects its own rules file through the write tools"); GUARD/engine.test.mjs ("a bypass name from the human environment skips only the rule that names it"). Residual: the human can always edit the files or set the bypass variable.

Origin: the meta-hole found while writing the first guard.

#### P72. Orphan hook files that enforce nothing

- Symptom: hook scripts exist in the repo but are not registered, so nothing runs.
- Cause: file presence was mistaken for registration.
- Control: audit registration (the settings or plugin manifest), not only the files.
- Locking test: AUDIT/detect-enforcement.test.mjs ("registered versus orphan agent hooks and permissions.deny").

Origin: orphans found in an audit of an old project.

#### P73. A native `if:` matcher broke on multi-line scripts

- Symptom: a hook with an `if:` condition fails to match, or errors, on multi-line commands.
- Cause: the matcher could not decompose the script.
- Control: match inside your own code with the normalization of P61; retire blanket naive hooks.
- Locking test: GUARD/guard.test.mjs ("review fixes: P62 every shell rule uses the same normalization").

Origin: found when the first hook set grew past one-line commands.

#### P74. A migration author guard covered writes but not the command

- Symptom: the file-write guard held, but the generator CLI that writes the file ran freely.
- Cause: the guard watched the effect, not the cause.
- Control: guard the command and the write.
- Locking test: none by script. Residual: no shipped test pins a migration-author guard; the generic per-rule cases in `guard.test.mjs` cover the engine, and a project rule for its own generator command needs its own deny case.

Origin: stated as a rule: guard the command, not only the write.

#### P75. The guard is blind to indirection

- Symptom: `eval`, `bash -c "..."`, variable indirection, aliases, scripts that run the tool inside, and `--no-verify` are not seen.
- Cause: a text matcher cannot resolve dynamic execution.
- Control: say so plainly; containment lives in lower layers: read-only database role, IAM, an approval-hash wrapper, CI.
- Locking test: GUARD/guard.test.mjs ("review fixes: P75 documented residual holes are really holes"). Residual: by design; the pinned test makes any later change to the honest list deliberate.

Origin: the limit of a text-matching guard, written into the README.

#### P76. A hook crash does not block

- Symptom: a hook that throws, exits 1 or times out lets the tool call proceed.
- Cause: only exit 2 or the deny JSON blocks.
- Control: the entry script exits 2 or prints the deny JSON on failure for critical rules, and the failure path is tested.
- Locking test: HOOKS/agent-guard-entry.test.mjs ("failure path: guard crash and garbage output deny; exit 2 is relayed", "failure path: missing guard denies when closed").

Origin: the hook protocol contract.

#### P77. Stray stdout corrupts the hook answer

- Symptom: the harness cannot parse the hook output, so the deny is ignored.
- Cause: a debug line printed to stdout next to the JSON.
- Control: JSON is the only stdout; log to stderr or a file.
- Locking test: GUARD/e2e-hook.test.mjs ("deny: JSON shape, rule id in the reason, exit 0", "garbage and empty stdin allow, nothing on stdout").

Origin: found with the first logging statement.

## F. Process, review and rollout

#### P78. Escape-hatch text the agent can write

- Symptom: an `// ack:` comment or an allowlist JSON entry appears with a plausible reason and the rule is bypassed.
- Cause: the hatch is text, and the agent writes text.
- Control: an ack is a review trigger, never an authorization; pair it with a separate reviewer and owner gates (CODEOWNERS).
- Locking test: none by script. Residual: reviewer lens "does this diff add an ack or allowlist entry?"; the allowlist schema requires a reason field (P50).

Origin: accepted residual of every allowlist mechanism.

#### P79. The skip marker was forgeable and stale

- Symptom: `DONE=1` skips a preflight forever, or an agent sets it by hand.
- Cause: a bare environment flag with no binding to the state it vouches for.
- Control: bind the marker to a hash of HEAD, status and diff; add a RUNNING nesting guard and a post-check that the tree is unchanged.
- Locking test: none by script. Residual: the preflight marker is a consumer-side script pattern described in `wiring-hooks-ci.md`; no shipped test binds it to the tree hash.

Origin: the preflight design of a deploy tool.

#### P80. A preflight scoped by filename missed bootstrap scripts

- Symptom: create or bootstrap scripts that also upload code ran without the preflight.
- Cause: the gate was defined by script name.
- Control: define the gate by what the script does; add the missing automated check.
- Locking test: none by script. Residual: reviewer lens and the audit of deploy entry points (`trust-audit`).

Origin: found when a new script bypassed the name-based scope.

#### P81. Work committed but never reaching the default branch

- Symptom: "committed, push pending" for many steps; baselines sit on a workspace branch while the default branch has no gate.
- Cause: done was defined as committed.
- Control: make "does the default branch have the gate and the kit version?" a precondition of the next phase; done means merged.
- Locking test: COV/coverage.test.mjs ("failure path: missing CI Lint job, missing commit-msg and unwired hooks each exit 1 and name the repo"). Residual: coverage inspects the checkout it is given, not whether the default branch has the kit; done meaning merged is a human precondition.

Origin: a rollout phase stalled with work stranded on a side branch.

#### P82. Coverage gaps are the most dangerous gaps

- Symptom: repos without the kit, non-git folders and absent mirrors never appear in any report.
- Cause: coverage tools only report what they can see.
- Control: record known uncovered units explicitly, with a reason, in the plan or ledger; the coverage report lists uncovered repos and non-git folders as warnings so none stays invisible.
- Locking test: COV/coverage.test.mjs ("uncovered repos and non-git folders are listed and only warn"). Residual: the report warns on unlisted repos; the explicit known-uncovered list with reasons is kept by the owner in the plan or ledger.

Origin: stated as the rollout's top risk.

#### P83. Version skew across consumers

- Symptom: new rules never reach old repos; one repo runs a kit two versions behind.
- Cause: copies are updated one by one.
- Control: coverage warns on skew against the latest tag, with a policy for how far behind is tolerated.
- Locking test: COV/coverage.test.mjs ("skew warns with --max-skew", "skewOf counts minors behind").

Origin: found when the kit's second consumer lagged.

#### P84. Heavy suites flake under load

- Symptom: 30 second timeouts fail beside a running build, then pass alone.
- Cause: resource contention between parallel jobs.
- Control: run the failing suite serially and alone before calling a failure real; do not raise timeouts as the first move.
- Locking test: none by script. Residual: process rule in `wiring-hooks-ci.md` and the reviewer checklist.

Origin: repeated in multi-agent runs where several suites ran at once.

#### P85. One compile error blocked the whole suite

- Symptom: a single spec with a type error stops every spec from running, and the failure looks like an infrastructure problem.
- Cause: the test runner compiles specs together.
- Control: a required CI check plus a separate spec typecheck that names the bad file.
- Locking test: none by script. Residual: the CI workflow template carries the separate typecheck step; no script checks it.

Origin: found by one broken spec in a shared branch.

#### P86. Automation on a slop-producing loop multiplies slop

- Symptom: automatic fix loops generate more low-quality code than they remove.
- Cause: automation was added before the rules for new code existed.
- Control: order of work: rule for NEW code first, then clean old code, then automate.
- Locking test: none by script. Residual: the ratchet-burndown skill states the order and refuses to run on an unfrozen rule.

Origin: the lesson of the first burn-down attempt.

#### P87. Markdown as a place to justify not doing the right thing

- Symptom: a small correction becomes a long, eternal rule; comments justify bypasses.
- Cause: agents over-rotate on corrections and prose is free.
- Control: keep prose small, enforced where possible, with a reason per line; ban justification-by-comment where it is an escape hatch (P78); every codified correction goes through `codify-correction`, which asks for the lowest level that can enforce it.
- Locking test: AUDIT/rule-table-check.test.mjs ("failure path: dangling enforcement, missing script, missing reason"). Residual: whether a prose line is justified is judgment.

Origin: the observed growth of instruction files in the first project.

#### P88. Agents copy the established pattern, including debt

- Symptom: a new feature repeats a legacy workaround because it is the nearest example.
- Cause: the codebase is the strongest prompt.
- Control: keep the codebase pristine; delete dead code and legacy APIs in the same wave as their callers; prefer a frozen rule that flags the pattern for new code.
- Locking test: none by script. Residual: rule families MON and ARC in `rule-pattern-catalog.md` freeze legacy shapes so new code cannot copy them.

Origin: repeated observation across projects.

#### P89. A passing model checker says nothing about the code

- Symptom: a TLA+ model passes and a real ordering bug still ships.
- Cause: the model and the code are not linked.
- Control: require conformance (traces replayed against the model) or an injected-bug proof; defer formal models until a real ordering bug exists.
- Locking test: none by script. Residual: pyramid-verify documents the injected-bug proof for a formal check; no script enforces it.

Origin: the research note on formal methods.

#### P90. An approval hash pins attribute names, not values

- Symptom: a plan whose secret values changed after approval still matches the approved hash.
- Cause: values are excluded so secrets stay out of the hash.
- Control: state this trade-off wherever an approval hash is described; pair it with a human reading the summary.
- Locking test: none by script. Residual: the approval hash covers attribute names, not values, so a changed secret value still matches the approved hash; a human must read the plan summary before approving.

Origin: stated as a known limit of the approval-hash wrapper.

#### P91. A plan artifact with secrets left in a caller-controlled directory

- Symptom: a plan file that holds secret values sits in a temp directory another process can read.
- Cause: the caller chose the location.
- Control: the wrapper chooses the location and cleans up with a trap.
- Locking test: none by script. Residual: a code review item for any wrapper that writes plan or state files.

Origin: found while writing the approval-hash wrapper.

#### P92. Isolation tools add their own failure modes

- Symptom: a recursive delete follows a junction into the real `node_modules`; a rebase runs under file watchers; an install writes through a junction.
- Cause: worktree and junction tricks interact badly with delete and install.
- Control: test delete paths first on a throwaway tree; never install through a junction; stop watchers before a rebase.
- Locking test: none by script in this plugin. Residual: the workspace tool's own tests and the reviewer checklist cover it.

Origin: three separate incidents in per-task workspace use.

#### P93. Plugin packaging traps

- Symptom: a plugin installs but nothing loads, or loads only on some machines.
- Cause, in one list: a root `CLAUDE.md` of a plugin is not loaded; component paths need `./` and cannot escape the root; `hooks.json` needs the top-level `hooks` key; the plugin install root path changes on update so state must never live there; unknown manifest keys are silently stripped; names starting with `claude-` are rejected; a set `version` pins users until it is bumped; on Windows an exec-form hook needs a real `.exe` (use `node` with args) and `.cmd` or `.bat` need shell form.
- Control: validate all of this in the plugin validator, and use `node` with args for every hook command.
- Locking test: TOOLS/validate.test.mjs ("manifests: unknown key, bad marketplace source, reserved name, parse error", "hooks: missing wrapper, shim, missing script, non-exec form").

Origin: the packaging research notes for the plugin format.

#### P94. Unverified research claims shipped as fact

- Symptom: a reference states an exact schema, flag, API or version as fact, and a reader builds on it.
- Cause: research notes mixed verified and remembered claims.
- Control: label every such claim "unverified" in `ecosystem-matrix.md` until it is re-checked, and keep section 14 of that file as the single list of them.
- Locking test: none by script. Residual: no script checks the status labels of `ecosystem-matrix.md`; the reviewer reads it and every unverified claim stays labelled until re-checked.

Origin: the research pass listed a set of claims it could not confirm (a suppression-file schema and minimum version, a baseline tool's CI semantics, a boundary tool's baseline flags, a contract list, a linter's baseline support, a property-test replay API, an architecture-test API's names, and some paper identifiers).

