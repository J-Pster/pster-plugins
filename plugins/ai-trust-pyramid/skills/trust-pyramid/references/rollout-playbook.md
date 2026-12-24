# Rollout playbook: phases 0 to 10

**When to read this:** when you plan or run any phase of a trust-pyramid rollout. Each phase lists the goal, entry condition, steps with exact commands, exit criteria, the evidence to paste in `.trust-pyramid/ledger.md`, the owner gate, the most common failure, cost notes, and multi-repo and Windows variants. The order is the one that worked: gate first on one repo, protect the agent, share and cover, convert rules, close holes, verify, shrink prose, burn down, operate.

## How to use this playbook

1. Work phases in order. A phase starts only when its entry condition is true and its predecessor is merged (not "committed, push pending").
2. Before writing a step, measure: a probe command and its count go into the step's Context (`templates/step-issue.md`).
3. Write every Done-when so that someone else can run it and see pass or fail. "A deliberate violation fails X" and "the baseline equals the measured count and cannot grow" are the standard forms.
4. Paste evidence (command, result, commit hash) into the ledger as you go, so another session can resume from the ledger alone. Say what was NOT run.
5. Heavy suites run serially and alone. A failing verification is a blocker, not a note. Headless agents return proposals for owner gates and never decide them.
6. Scripts named here are shipped by sibling skills. `node <script> --help` prints the exact flags; this playbook gives the intent and the contract (exit 0 pass, 1 policy failure, 2 setup or tool error).

Placeholders: `<kit>` is the vendored kit folder (default `tools/trust-kit`), `<config>` is a kit config file such as `trust-kit.config.json`, `<base>` is the default branch ref such as `origin/main`.

Cost notes use three sizes: **S** (minutes, a handful of tool calls), **M** (an hour or two, tens of calls), **L** (a day or more, or a fan-out of workers). Token cost follows the same scale; verification phases cost the most tokens and that is correct.

---

## Phase 0: Orient

**Goal.** Know the stack, the repos, the verify command and who decides, before touching anything.

**Entry.** Repo access. A clean working tree, or an isolated per-task checkout if other agents or sessions edit the same folder.

**Steps.**
1. Probe the stack and save the result:
   ```
   node <plugin>/skills/trust-pyramid/scripts/detect-stack.mjs --root . --json > .trust-pyramid/detect-stack.json
   ```
   Read `repos[].languages`, `linters`, `boundaryTools`, `ci`, `hooks.mechanism`, `hooks.wired`, `recommendedAdapters` and `recommendedHookMechanism`. Any `warnings` entry is a file the probe could not read: fix or note it.
2. Agree ONE verify command: build plus tests (for example `npm run build && npm test`, `pytest`, `go test ./...`, `mvn -q verify`). Run it. Exit 0 on a clean checkout is the reference point for every later phase. If it fails now, record that as the first blocker; do not start the gate on a red repo.
3. Create `.trust-pyramid/config.json` with `verifyCommand`, `kitDir`, `languages`, `baseRef`. Leave `stopGate` out for now (phase 4 decides it).
4. Name the owner for gates (who answers schema, security, destructive and rotation questions). Write the name in the ledger.
5. Start the known-uncovered list: repos you will not protect in this rollout, each with a reason. Repos that are not git repositories, or have no CI runner, belong here until proven otherwise.

**Exit.** `detect-stack` JSON saved; the verify command exits 0; owner named; uncovered list started.

**Evidence.** The saved JSON path; the verify command and its exit code; the owner's name.

**Owner gate.** Confirm scope: which repos, which languages, which instruction files.

**Common failure.** Probing from a subfolder and missing sibling repos; run it from the folder that contains all of them. A second failure: a repo whose verify command only works on one machine (global tool, local database); fix or document before gating, because the gate's proofs run the same command.

**Cost.** S. No workers needed.

**Multi-repo.** Run the probe from the parent folder: it finds repos up to depth 3. Record one verify command per repo. **Windows.** Use `node file.mjs`, never a `.cmd` shim; paths in saved JSON use forward slashes.

---

## Phase 1: Audit

**Goal.** Every prose rule mapped to its enforcement, with the gap stated exactly.

**Entry.** Phase 0 done.

**Steps.**
1. Invoke skill `trust-audit`. It enumerates every prose source (instruction files at every level, rules folders, design docs, contributing guides, pull request templates, decision records, runbooks, wiki and agent-memory pages, comments that say "never"), splits them into atomic rules with `file:line`, and finds the existing mechanism by reading the configs, hooks, CI and tests, not by guessing.
2. Run its scripts for counts, each exits 0 pass, 1 policy failure, 2 setup error (flags: `--help`): `inventory-prose.mjs` (lists prose sources and imperative lines), `detect-enforcement.mjs` (lists the mechanisms found), `rule-table-check.mjs` (checks a rule table against the repo).
3. With more than one repo or area, run up to 3 or 4 read-only auditors in parallel, one per area, each told to read the prose AND the checks before judging, each returning one report with shared row ids.
4. Spot-verify any surprising high-risk claim cheaply before it enters the report (a "verified false alarm" is a good outcome: one claim said a state file was committed; checking showed none was, and the residual gap became "nothing would stop one being committed").
5. Group the rows into waves by leverage and risk: A agent guardrails, B security and data invariants, C product and UI consistency (as ratchets), D prose that contradicts the code. List owner decisions apart.

**Exit.** A status for every rule (enforced, partial with the exact gap, none, prose-by-design with a reason); every row has a source line; waves and owner decisions are separate sections; high-risk claims spot-verified.

**Evidence.** Report path under `.trust-pyramid/audit/`; counts by status; the three script outputs.

**Owner gate.** The owner reviews the owner-decision list (it is the only thing that blocks later phases).

**Common failure.** Auditing the prose without reading the checks (rules reported as unenforced that a lint rule already covers) or the reverse. Another: treating a description or history paragraph as a rule. A rule that existing code violates en masse is not "none": it is a contradiction, and phase 9 resolves it.

**Cost.** M to L for a repo with many instruction files; the parallel auditors are the cost, so keep them to 3 or 4.

**Multi-repo.** One auditor per area, shared row ids (B1, C7, P3) kept through synthesis. **Windows.** None specific.

Origin: the second audit of one rollout covered all remaining prose with three read-only auditors and found about 66 rules with no check and 39 partial; the synthesis kept row ids and ordered the work A, then B effort-S, then B effort-M contract tests, then D decisions, with C folded into burn-down.

---

## Phase 2: Plan

**Goal.** A phased plan whose every step is measurable and falsifiable.

**Entry.** Audit done.

**Steps.**
1. Copy `templates/plan-phased.md` to `.trust-pyramid/plan.md` and `templates/ledger.md` to `.trust-pyramid/ledger.md`. Fill the repo list, the verify command, the owner, the known-uncovered list.
2. One parent, one step per phase (0 to 10). A step "N.x" extends step N to another repo or closes a hole that the review of step N found. A continuous step (burn-down) says "stays open by design". An optional step (formal verification) says what event triggers it.
3. For each step write Context (facts and counts from a probe, with `file:line`), Task (bullets) and Done-when (falsifiable) using `templates/step-issue.md`. Measure first, then write the task.
4. Put the plan in a file, not in chat: it must survive context clearing and let another session resume.
5. Get the owner's approval of order and scope.

**Exit.** `plan.md` with the right number of steps, ledger created, owner approved.

**Evidence.** Plan path, step count, approval note.

**Owner gate.** Approve order and scope.

**Common failure.** Steps written from the audit without a probe (the counts are guesses). A Done-when like "rules are enforced" that nothing can falsify.

**Cost.** S to M.

**Multi-repo.** Add a per-repo lane table at the end of the plan. **Windows.** None.

---

## Phase 3: Gate

**Goal.** One repo gets the ratchet gate end to end: kit, frozen baseline, hooks, CI and proofs.

**Entry.** Plan approved; adapter chosen from `recommendedAdapters`; linter version pinned.

**Steps.**
1. Invoke skill `ratchet-gate`. Its installer vendors the kit into `<kit>` (default `tools/trust-kit/`), writes `<config>`, and records `<kit>/VERSION.json`. `node <plugin>/skills/ratchet-gate/scripts/install.mjs --help` shows the exact flags.
2. Make every rule an error. Freeze what exists:
   ```
   node <kit>/ratchet.mjs --mode=update --config=<config>
   ```
   Read the `debt: <total> violations across <n> rules` line and record it. `update` shrinks improvements and freezes violations only for rules not yet in `enabledRules`; it can never raise a tracked count.
3. For a rule that has about 20 hits or fewer, fix the hits instead of freezing them.
4. Count suppression comments as violations (the adapters emit `disable-directive` and `unused-disable-directive` pseudo-rules), so adding a bypass is a regression.
5. Wire hooks: pre-commit runs the baseline guard BEFORE the ratchet (the ratchet may re-stage the baseline), then `ratchet --mode=pre-commit`; pre-push runs `ratchet --mode=pre-push`. Use the mechanism from `recommendedHookMechanism` (husky, `.githooks` with `core.hooksPath`, pre-commit, lefthook). ACTIVATE it and check: `git config core.hooksPath` must print the folder the hooks live in. A committed hook that nobody activated protects nothing.
6. Add the CI job (name it exactly `Lint` or the name in your coverage config): full history (`fetch-depth: 0`), triggered on pull requests and also on push to the default branch, running the kit verify, the baseline guard with the base sha (`node <kit>/guard-baseline.mjs --mode=ci`, base from `--base` or the CI environment variable) and `ratchet --mode=check` per config. Mark the job as a required status check in the repository settings: this is the one step that is a hosting setting and cannot be verified from the repo, so ask the owner to do it and record that you did not verify it.
7. Prove it: `node <plugin>/skills/ratchet-gate/scripts/prove-gate.mjs` builds a throwaway repo and runs the deliberate-violation proofs: a new error is blocked; a disable comment is blocked; a partially staged file is refused; a fixed violation shrinks the baseline and the guard accepts it; a stale entry fails `check`; a hand-raise, a move between files, a rule removal and a deleted baseline are blocked; a cleaned rule cannot be re-frozen; renames keep their entries; an adapter crash exits 2, never 0.

**Exit.** Kit installed, rules frozen, hooks wired and active, CI job present and passing, all proofs green.

**Evidence.** The proof table; the CI run link; the `debt:` line; the `git config core.hooksPath` output.

**Owner gate.** None for the gate itself. The baseline-protection choice (CODEOWNERS on the baseline and snapshot) is the owner's.

**Common failure.** (a) Hooks committed but never activated. (b) CI job without full history, so the baseline guard cannot resolve the base and exits 2 (correct, but the job is red). (c) A linter rule set that differs between local and CI because the version is not pinned. (d) A slow type-aware linter run on every commit: run the staged files only in pre-commit and the whole repo in pre-push and CI. (e) Treating a raw total as progress when rules were added.

**Cost.** M for the install, L if the linter itself must be swapped for speed. One rollout replaced a type-aware linter run on the whole repo (32 minutes or more) with a faster one (about 12 seconds whole repo, about 2 seconds on staged files) before the gate was usable; speed decides whether people keep the hook on.

**Multi-repo.** Do this on ONE repo first, then phase 5 copies it. **Windows.** Never spawn `node_modules/.bin/*` shims (a husky shim spawned from a script does nothing and the hook silently never installs; import the package through `node` instead), LF-normalize before hashing, chunk long file lists to stay under the command-line limit, forward slashes in every data file.

Origin: the first gate of one rollout ran 12 deliberate-violation proofs, and its hardening review found that `frozenScopes` and newly enabled rules originally needed no config change, so a hand edit of the baseline alone could widen it; the fix was to accept either only when the same diff also edits a lint config file.

---

## Phase 4: Guard the agent

**Goal.** The "never" rules become a PreToolUse guard that denies with an actionable reason, and the gate itself cannot be edited away by the agent.

**Entry.** Gate in place; the audit lists the never rules (push, commit, production data, raw infrastructure tools, branches, installs in shared folders, editing hooks and settings, a mandated subagent model, and so on).

**Steps.**
1. Invoke skill `agent-guard`. Write `.trust-pyramid/agent-guard.rules.json` from the audit's never-list, one rule per "never": id, tools, match kind, scope, `exemptIf` for the sanctioned wrapper, grant window and phrases, bypass name, and a `message` that names the allowed alternative (for example "Push only through the push command; ask the user first").
2. Choose grants carefully. A grant comes only from a typed human message or a structured answer to a matching question, never from a tool result, a subagent message, a compaction summary or a system reminder. A negation ("do not commit") is not consent.
3. Test every rule with three cases: a deny case, a near-miss that must be allowed, and a grant case. Run the guard suite (`node --test <plugin>/skills/agent-guard/scripts/test/`) and the spawn test that feeds real hook JSON through the process.
4. Protect the gate from the agent in three layers: (a) permission deny rules on the hook files, settings, rules file, baseline, snapshot and vendored kit; (b) a guard rule that denies edits to the same paths; (c) a human-only bypass environment variable read at process start so an agent cannot set it mid-session. Prefer delivering changes to protected files through a patch the human applies.
5. Audit registration, not only files: an orphan hook file that is not registered enforces nothing.
6. Decide the Stop hook: set `stopGate.command` in `.trust-pyramid/config.json` to the verify command so the agent cannot declare done while it fails. Leave it unset if the verify command is too slow; an unset key keeps the hook inert.
7. Document residual holes next to the rules file: transcript heuristics, shell obfuscation, anything the guard cannot see, and the lower layer that contains each (permissions, database roles, approval hashes).

**Exit.** Rules file with tests (deny, near-miss, grant each); spawn test green; hooks and settings protected in three layers; residual holes written down.

**Evidence.** `node --test` output of the guard suite; the list of protected paths.

**Owner gate.** The owner decides hook protection (who may edit them) and the grant phrases.

**Common failure.** (a) A guard that crashes: a non-zero exit other than 2, or a timeout, lets the tool call proceed. Set the fail mode per rule (closed for critical rules) and test the crash path. (b) Guarding the file write but not the command that writes the file (a code generator child process bypassed a file-level guard); guard the command too. (c) A rule that fires on a near miss (the word "push" inside a commit message) and teaches everyone to bypass the guard.

**Cost.** M. One worker for the rules and tests is plenty; the owner conversation is the slow part.

**Multi-repo.** The guard lives with the agent session, not the repo: one rules file per project root, with `protectedPaths` covering every repo's baseline. **Windows.** Use exec-form hooks with `node` and args (a `.cmd` shim needs a shell form), and normalize backslashes before matching paths.

Origin: the hole that mattered most was the meta-hole: every shell and edit command was allowed, so any guard could be lifted from inside the session; the fix was deny rules on hook and settings paths plus an owner decision, with a human-only bypass variable.

---

## Phase 5: Share and cover

**Goal.** The same gate in every repo, and a computed answer to "is every repo protected".

**Entry.** The gate is proven in the first repo.

**Steps.**
1. For each other repo in scope, vendor the SAME kit version (the installer reads the plugin's tagged copy, never a working tree) so a fix is made once. Each consumer keeps only its own lint config, its baseline, its kit config and two hook lines.
2. Migrate the first repo with zero behavior change (same baseline, same proofs) to validate the shared kit, then roll out repo by repo: freeze legacy, wire hooks, add the CI job.
3. For repos that deploy code without CI, add a preflight sourced by every deploy entrypoint: dependencies installed, vendor verify, baseline guard against the merge base with the default branch, lint ratchet, build, tests, then a skip marker that is the hash of HEAD plus the working-tree status and diff (a plain "done=1" marker is trivially stale or forged). Define the gate by what the script does (uploads code to production), not by its file name.
4. Run `trust-coverage`: `node <plugin>/skills/trust-coverage/scripts/coverage.mjs --root . --json` prints per repo the kit version, vendored-copy integrity against the source, hooks wired, commit-message hook wired, CI job present, enabled rules and frozen debt. It exits 1 on a tampered copy, a missing CI job or an unwired hook, naming the repo on stderr.
5. Write the skew policy: how many versions behind a repo may be before coverage warns, and who upgrades.
6. List the known-uncovered repos explicitly. The report only sees repos it can scan.

**Exit.** Kit vendored by version in every in-scope repo; `coverage.mjs` exits 0; uncovered list explicit; skew policy set.

**Evidence.** `coverage.mjs --json` output; the kit version per repo.

**Owner gate.** The owner accepts the skew policy.

**Common failure.** (a) Copying scripts instead of vendoring by version: every fix is repeated per repo. (b) A vendored copy edited by accident: a self-attested version file does not catch a deliberate edit, so coverage must verify against the source. (c) A repo with no `package.json` that needs a different hook install path. (d) Version skew nobody tracks: rules shipped in a later version never reach the smaller repos.

**Cost.** M per repo for the first few, S once the pattern is stable.

**Multi-repo.** This phase is the multi-repo phase. **Windows.** CRLF checkouts change hashes unless content is LF-normalized before hashing; coverage must do that.

Origin: one rollout ended with 13 repos covered (copy equals tag, hooks wired, commit-message hook wired, CI job present) and a handful of git repos and plain folders explicitly known-uncovered; three repos ran two minor versions ahead of the rest, tolerated and visible but with no stated limit until the policy step.

---

## Phase 6: Convert

**Goal.** Prose rules become checks, wave by wave, at the highest level that works without false positives.

**Entry.** Coverage in place, so a new rule can be enabled in every repo its scope names.

**Steps.** For each rule of each wave (A guardrails, B security and data, C UI and product, D contradictions), run skill `codify-correction`:
1. Pin the rule in one sentence as the owner meant it (ask if there are two readings), a bad example from the real mistake with `file:line`, a good example, the scope (production code only, specs, entities, templates, styles) and prior art (a check that exists but missed the case should be widened, not duplicated).
2. Choose the level with the ten questions in `decision-table.md`, in order: unrepresentable by type or architecture; one-file syntax; import relation; countable text pattern; property of the diff or commit; behavior; needs CI context; agent tool call; needs conversation context; only judgment.
3. Build it. The message says what to write instead. Ship a lint test with the real bad example as `invalid` and the good one plus near misses as `valid`.
4. Enable it in EVERY consumer the scope names (a rule in one repo is still prose elsewhere), then freeze legacy with `node <kit>/ratchet.mjs --mode=update --config=<config>`. About 20 hits or fewer: fix them instead. Never a disable comment or an excluded folder. Commit the kit sync and the baseline together.
5. Prove it: the check fails on the real bad example in a scratch file with rule id and fix message; revert the rule body and the `invalid` test must fail (mutation proof); delete the scratch file; the repo is green again.
6. Replace the prose with one line naming the check, in every copy (root and per-repo instruction files, rules folders, design docs, skills). Owner-owned files get a before and after and a question first.

Schema changes, security trade-offs and visual conflicts are owner gates: a check never designs a table, it checks the conventions of a table the owner approved.

**Exit.** Per wave, the proof output per rule, the enabled-rule count per repo, one commit per repo; legacy frozen; prose replaced by pointers.

**Evidence.** `rule-proof` output per rule (skill `codify-correction`, `rule-proof.mjs --help`); the baseline `enabledRules` count before and after.

**Owner gate.** Schema, security and visual or product conflicts (for example which platform wins a color drift: the design document is the tie-breaker and the allowlist shrinks to zero).

**Common failure.** (a) False positives, the most frequent fix after release: a name-based rule flagged ids that merely looked like colors; a detector missed wrappers, fallbacks, computed members and aliases. Write the "not detected" list, ship tests for both sides, expect a patch release. (b) A naive text ban that is noisy where the thing is legitimate (a big-integer parse of a database string): freeze it and narrow later, no big-bang sweep. (c) A third-party-required pattern (a vendor-mandated header) is not a violation: freeze with a reason. (d) A bulk mechanical rewrite that breaks the code it cleans.

**Cost.** L overall, M per wave; the biggest token cost of the rollout. Use workers only for independent rules, 3 or 4 at a time, each with `templates/worker-prompt.md`.

**Multi-repo.** Enable in every consumer the scope names; coverage's enabled-rule count shows the gap. **Windows.** Regexes that embed unicode escapes need tests: an automated replacement once turned a regex escape for a character into its literal digits and silently broke an import.

Origin: one rollout's conversion waves added about 15 rules in one kit version after the audit (tenant column lint, token in mobile storage, key env, legacy payment literal, swallowed error, role-name comparison, API url, raw spacing and shadow), each as a ticket-sized unit with test cases.

---

## Phase 7: Close holes

**Goal.** The gate cannot be weakened from the side.

**Entry.** Rules are landing, so there is something to protect.

**Steps.**
1. Turn on the suppression pseudo-rules everywhere (`disable-directive`, `unused-disable-directive`): each suppression comment is a violation, and a dead one is too.
2. Commit the config snapshot: `config-snapshot.<name>.json` is the canonical dump of the effective lint config. Loosening (a rule off, an ignore added, an override that narrows scope, a plugin removed, a severity lowered) fails in `check` and `pre-push`; only `update` rewrites it and prints `LOOSENED`. Compare set-valued items as sets, because tool output order can depend on the checkout path.
3. Run the baseline guard in CI against the base sha (`guard-baseline --mode=ci`): no rule leaves `enabledRules`, no count grows, a newly enabled rule or a new frozen scope is accepted only when the same diff edits a lint config, a catch-all scope is rejected, a baseline that existed at base may not be deleted, an unknown base exits 2.
4. Verify the vendored copy against its source from one central place, in CI and in coverage (`verify-vendor.mjs` for the local check, coverage for the anchored check).
5. Close the config-only escape routes one by one: ignore files, an inline config key in a package manifest, nested configs, overrides that switch rules off for some files. A hole you cannot close is a residual: write it in the "not detected" list and name the containment (CODEOWNERS on those files).
6. One test per hole. Run `prove-gate` with the extra proofs.

**Exit.** Suppression pseudo-rules on; snapshot committed; baseline guard in CI; vendored hash verified; each hole has a test.

**Evidence.** `prove-gate` extra-proof output; the snapshot files; the CI job log.

**Owner gate.** None.

**Common failure.** (a) Thinking the snapshot is a hard gate: it makes loosening explicit and reviewable, but a human can run `update` after loosening. Add CODEOWNERS on the snapshot and baseline for a hard gate. (b) Review finds holes after release (a manifest key, an ignore file, base rules missing from the snapshot); budget a patch release. (c) A snapshot that flaps between worktrees because of output order.

**Cost.** M. Mostly adversarial review: use the `pyramid-reviewer` agent with the gate-bypass lens.

**Multi-repo.** The same guard and snapshot in every repo, enforced by coverage. **Windows.** Canonical JSON (sorted keys, LF) so snapshots are byte-identical across machines.

---

## Phase 8: Verify

**Goal.** Behavior-level checks for what lint cannot see.

**Entry.** Core rules enforced.

**Steps.** Invoke skill `pyramid-verify`; pick by risk, not by ease.
1. **Contract or inventory for the riskiest boundary.** Contract: compare two sources that must agree (public routes against gateway rules, enum values against a shared fixture, files copied between repos), with a two-sided allowlist that has reasons and fails on stale entries. Inventory: discover every instance (webhooks, queue consumers, encrypted columns), require a registry row each with a kind and a reason, cap known gaps with a ceiling that only shrinks, and keep the discoverer honest with a canary entry and a minimum count. Scripts: `inventory-check.mjs`, `contract-diff.mjs`, `copies-check.mjs`, `snapshot-check.mjs`, `feature-map-check.mjs` (`--help` for flags).
2. **Property tests for money and state math.** Extract the pure math first, then test conservation, bounds, monotonicity, order independence, idempotence under duplicate delivery and equality with an independent reference model. Scale run counts by environment (a small number locally so pre-push stays fast, a large number in CI); print the seed and the shrunk counterexample on failure.
3. **Stateful tests with a negative control** for flows with duplicate delivery or ordering (a ledger reversal, a webhook replayed in random order): run against the real service over an in-memory store that honors the one database constraint the code relies on, and include a variant that stubs the guard out and requires the property to fail.
4. **Seed matrix** for order-dependent suites: two fixed seeds plus one random seed in CI, the seed printed, a suite-wide reset of persisted state (browser storage, singletons).
5. **Runtime verification or a feature map:** give the agent a way to run the product and look (the same debugging tools humans use) and a shared vocabulary of features per user type; make the map completeness-checked (every screen and every guard classified) so it cannot silently rot.
6. **Formal methods (optional).** Only for a narrow flow with a real ordering bug, with a conformance check or an injected-bug proof. Defer with an explicit trigger ("start when an ordering bug shows up"); a passing model alone says nothing about the code.

**Exit.** At least: one contract or inventory for the riskiest boundary; property tests for money or state math with CI-scaled run counts; a seed matrix where order matters; a runtime verification skill or feature map; formal verification deferred with a trigger. One failing negative control was shown.

**Evidence.** Test runs with seeds and counts; the negative-control failing run; the known-gap ceiling value.

**Owner gate.** The owner picks the risk areas (and decides the behavior when a test finds a real bug, for example whether a second reversal is legal).

**Common failure.** (a) A detector that cannot fail: a discoverer that finds nothing makes an inventory pass forever. (b) Property tests against a reference model that shares the bug. (c) Heavy suites run in parallel with a build give timeouts that are not real failures: run them serially and alone. (d) Testing implementation instead of behavior.

**Cost.** L, and the largest token share once foundations exist. That is the intent: verification is where trust is earned.

**Multi-repo.** Contracts and copies manifests are the cross-repo tools: a shared JSON fixture copied byte for byte, with a checksum pin in one repo and a byte comparison in CI. **Windows.** Normalize line endings before any hash or byte comparison.

Origin: stateful and property suites found real bugs that lint never could: a ledger that accepted a second reversal of the same original entry under a new idempotency key (fixed with a row lock inside the caller's transaction and a typed error), a lenient parser that accepted hex, spaces and a sign in three private copies, an order-dependent spec that leaked state through browser storage, and a dark-theme color that failed the accessibility contrast ratio when web and mobile tokens were compared.

---

## Phase 9: Shrink prose

**Goal.** Prose is pointers plus judgment only.

**Entry.** Checks exist for the rules.

**Steps.** Follow `prose-shrink.md`; in short:
1. Replace each rule that now has a check with one pointer line ("Enforced by `<check id>`"), and delete the paragraph that restated it.
2. Audit contradictions (two commit formats, a page allowing a forbidden model, a "never" that existing code violates, references to removed tools, rule files in the wrong language) and resolve each by fixing the document or the code, never leaving both.
3. Move area-specific rules into path-scoped rule files.
4. Delete hooks that encode only preferences.
5. Add the `## Rule table` section (`templates/rule-table.md`) and the `## Enforcement` section (`templates/claude-md-pointer-section.md`).
6. Run `node <plugin>/skills/trust-audit/scripts/rule-table-check.mjs` and fix what it reports.

**Exit.** Instruction files under about 200 lines each; the rule table passes `rule-table-check`; contradictions resolved; duplicates deleted.

**Evidence.** Before and after line counts per file; `rule-table-check` output.

**Owner gate.** Owner-owned rule files: show before and after and ask before editing.

**Common failure.** Summarizing instead of replacing (the rule stays, shorter, with no check). Trimming before resolving a contradiction, which freezes the wrong sentence. Prose that describes a list (which scripts do X) drifts the moment the code changes: derive the list from code or test the prose against the code.

**Cost.** S to M.

**Multi-repo.** Each repo's instruction file points at the shared checks by id; the root file keeps owner gates, project overrides and tool pointers. **Windows.** None.

Origin: a backend instruction file was cut by deleting duplicated prose and replacing rules with pointers (an infrastructure paragraph became one line naming the wrapper and its manual; a column-type default rule became a pointer to the lint rule), ending at 216 lines.

---

## Phase 10: Burn down and operate

**Goal.** Debt shrinks on purpose, and the loop keeps running.

**Entry.** Gate and coverage are live.

**Steps.**
1. **Measure.** `node <plugin>/skills/ratchet-burndown/scripts/burn-report.mjs` ranks modules by frozen total, recent churn, top rules and safe-fix pool (files whose only violations are auto-fixable). Order slices by churn times safe-fix share, not by size: hot modules first.
2. **Build the slicing tooling before slicing.** Only one shrink commit existed among many baseline commits before the tooling did; shrinking needs deliberate slices.
3. **Auto-fix inside a transaction.** `burn-down.mjs <path>` refuses a dirty tree under the path, applies only an allowlist of vetted fixers, repairs known fixer mistakes (an unused import left behind, a discarded `void x;` turned into `x;`), formats, re-lints (any rising rule count restores the file), type-checks, runs related tests, runs `update`, prints the per-rule delta, and restores every touched file on any failure.
4. **Sweep the long tail by hand:** clear every rule at or under about 20 hits per repo, security rules first, web and mobile in the same slice for parity, root cause not a disable comment, a regression test for every real bug found, then `update` so the rule leaves the baseline and becomes zero-tolerance.
5. **Operate.** Weekly: `coverage.mjs`, read the like-for-like trend (`baseline-history.mjs`), check version skew. On every correction: `codify-correction`. Monthly: a false-positive review (a rule that cries wolf gets disabled; fix or narrow it), and retire rules whose mistake can no longer occur.
6. **List what stays frozen on purpose** with a reason (authentication logic files, a rule on a judged-safe use, a third-party-required pattern, a rule whose fix changes printed output, a typing change in env files) for the owner.

**Exit.** Slices run with per-slice comments (rules and counts before and after, commit, what stayed frozen); weekly coverage scheduled; codify-correction in the habit; a monthly review on the calendar; the frozen-on-purpose list handed to the owner.

**Evidence.** Per-slice comment; `baseline-history` like-for-like trend.

**Owner gate.** The rules left frozen on purpose.

**Common failure.** (a) Reading the raw total: a baseline can grow from 15,696 to 23,071 in a day because rules and scopes widened. Use the delta over the intersection of enabled rules and show "new rules (+N frozen)" separately. (b) An auto-fixer without an allowlist and rollback mangles code. (c) A slice that runs while a worker still edits the same folder. (d) A precondition ignored: confirm the default branch already has the work and the kit version before slicing.

**Cost.** Continuous, stays open by design. Slices are S to M each.

**Multi-repo.** Lanes in parallel (one per repo), disjoint folders per worker inside a repo, up to 4 workers, only the orchestrator runs `update` after all workers of a slice finish; never hand-edit a baseline or hand-resolve its merge conflict (regenerate after rebase). **Windows.** Snapshot the whole target path before a fix, not only the linted files, so a rewritten non-linted file is restored too.

---

## Day 1, week 1, month 1

A realistic schedule for one team and one to three repos. Larger estates stretch week 1 and month 1, not day 1.

**Day 1 (phases 0 to 3 on one repo).**
- Morning: `detect-stack`, one verify command green, owner named, `assess` over the instruction files, plan written and approved.
- Afternoon: install the gate on the primary repo, freeze, wire hooks, add the CI job, run `prove-gate`. End of day: merged, CI green, `debt:` line in the ledger.

**Week 1 (phases 4 to 6, first part).**
- Guard rules for the top five "never" commands, protected hooks and settings, the Stop hook decision.
- Coverage across all repos, uncovered list explicit, skew policy.
- Convert wave A (agent guardrails) and the effort-S items of wave B. Every rule: proof, frozen legacy, pointer.
- Trigger check: do five English and five other-language prompts reach the right skill? Fix the descriptions if not.

**Month 1 (phases 6 to 10).**
- Waves B (contract tests), C (as ratchets folded into burn-down) and D (contradictions).
- Close the holes with a reviewer pass; verification on the riskiest boundary; prose shrink with the rule table; first burn-down slices with tooling.
- Weekly coverage and a first monthly false-positive review. The loop is now the operating habit.

## The ordering that worked, as an example

Origin: one rollout produced this ladder, each step closing a hole the previous left: (1) lint ratchet with a frozen baseline on one repo; (2) shared versioned kit and a computed coverage report; (3) rollout per repo, with a deploy-time preflight for repos with no CI; (4) house rules as lint (schema conventions, security, UI tokens, test hygiene); (5) escape hatches closed (suppression comments counted, templates and inline styles covered, config snapshot, config-only guards); (6) architecture level (layering and security boundary rules, payment-rail types, token-only UI props, one parser per client); (7) verification level (feature map, property and stateful tests, seed matrix); (8) prose shrink plus the codify-correction skill, a text adapter and a commit-message guard; (9) continuous burn-down, tooling first; (10) formal verification, optional and deferred until a real ordering bug.

Origin: the agent guard came out of the audit's wave A, after the gate and the shared kit already existed, which is why phase 4 follows phase 3 here. The full story, with numbers, is in `worked-example-bidchex.md`.

## Cross-cutting rules

- Measure before writing a step (probe counts).
- Never start a phase on a branch whose predecessor is "committed, push pending": define done as merged.
- Heavy suites run serially and alone.
- A failing verification is a blocker, not a note.
- Headless agents return proposals for owner gates.
- When a rule changes, the prose that describes it is the first thing to rot: update or delete it in the same change.
