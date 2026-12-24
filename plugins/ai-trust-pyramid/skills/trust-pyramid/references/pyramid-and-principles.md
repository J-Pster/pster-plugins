# The pyramid and its principles

**When to read this:** on first use of the plugin, or when you must justify the approach to a stakeholder (a lead who asks "why not just write better rules?"). It states the argument, the four levels, the four recurring check skeletons, the defense-in-depth pairs and what the plugin deliberately does not do. For the procedure, read `rollout-playbook.md`.

## 1. The talk's argument

The method comes from the talk "All Code Is Slop (Except Mine)" by Lauren Tan (AI Engineer). Its claims, in order:

1. **Trust, not blind trust.** The engineer's meta job is to keep or raise code quality while output rises by orders of magnitude. You get there by investing in the agent's environment so the right thing happens by default, not by reading every diff.
2. **The garden.** The codebase is the largest input an agent ever reads. Workarounds, anti-patterns, deprecated code and tech debt look like "the established pattern", so the next agent copies them: weeds spread. Code now arrives as a continuous stream (from about 3 pull requests a day to about 300), so the constraints are the concrete foundation that new code grows around.
3. **Nuance leads to slop.** Anything that needs judgment to use well gets misused. The fix is to remove the category, not to explain it better. Example from the talk: `useEffect` is banned in product code and allowed only inside the framework's own wrapper APIs. The problem class is gone and never needs catching in review again.
4. **Directory as architecture.** Top-level folders carry context in their names (`main` and `renderer` in an Electron app), and imports between them are banned by a dependency-graph analyzer plus lint rules. Agents kept importing main-thread code into the renderer, which caused jank; the names plus the rule fixed it.
5. **Markdown and comments are escape hatches.** Agents write long justifications for not doing the right thing, and over-rotate on a small correction until it is an eternal hard rule. Example: agents used imperative timers (`setTimeout`, `requestAnimationFrame`, `requestIdleCallback`) as quick fixes and explained them in comments, so timers spread and performance fell. Decision: ban about 99 percent of comments (they go stale, humans do not read them, agents use them as an escape hatch, and nothing enforces them), and replace them with lint rules whose error messages tell the agent to fix the root cause.
6. **Every correction becomes a check.** "Whenever you are correcting your agent, think about how you can make that a deterministic check instead of adding another line to your rules or AGENTS.md." Do this enough and there is little left to review.
7. **Review shrinks to verification artifacts.** Humans look at videos, screenshots, diagrams and formal-verification output, not at diffs. Runtime verification gives the agent the same debugging tools humans use (the Chrome DevTools protocol). A **feature map** (a site map of all features from the user's point of view) gives humans and agents a shared vocabulary ("the thingy in the left sidebar") and lets a reusable driver CLI cut tokens.
8. **Formal methods as one more layer.** TLA+ model-checks major flows (notifications across devices); Lean proves algorithms (a virtualization library with no flicker); Bombadil does property-based testing for UI. "Not a silver bullet", and a passing model says nothing about the code unless conformance is checked.
9. **Most tokens go to verification.** A colleague reported about 70 percent of daily tokens spent on verification once trust was earned. None of these techniques is new; they were too expensive before agents.
10. **Results quoted:** 11,000 pull requests in one month, about 227 people contributing at least one in a single month, a revert rate steady around 0.5 percent, stable release roughly daily.
11. **Closing advice:** when you correct an agent, improve the codebase first. Add the check that blocks new occurrences, then clean up the old ones, then (only then) automate. A software factory built over a slop-producing inner loop only produces more slop and burns tokens.

## 2. Why prose fails

- **Prose is a request.** CLAUDE.md is delivered to the model as a user message, not as system configuration. There is no compliance guarantee, and the model is allowed to decide a guideline does not apply.
- **Prose is where agents justify.** A rule that can be argued with will be argued with. A check cannot.
- **Over-rotation.** A one-line correction becomes a permanent absolute in the agent's behavior, including in cases the author never meant.
- **Prose rots.** Two commit formats, a page that allows a model the owner forbids, a "never" that existing code violates, references to removed tools. Every contradiction misleads the next worker, and cold subagents trust what they read.
- **Prose costs context.** Every line is read on every task. Past about 200 lines per file, adherence drops.

The official guidance for the agent harness says the same thing in its own words (paraphrased): instructions you write are non-deterministic, while a hook, a deny rule or a managed setting is executed by the harness and is deterministic; if you keep adding emphasis to a line and the model still misses it, the line belongs in a hook; the reverse also holds, so if you have hooks that encode only preferences, delete them; and if something must happen every time, make it a hook, a deny rule or a managed setting, because the instruction file is for guidelines.

Origin: before the rollout described in `worked-example-bidchex.md`, every "never" rule for agents (push, production data, raw infrastructure tools, editing hooks) was prose and every shell and edit command was allowed, so none of them was a rule in any enforced sense.

## 3. The four levels and what belongs where

### L1 Architecture (types, API design, boundaries, visibility)

Make the wrong state unrepresentable. This is the strongest level because there is nothing left to check.

- Types: a branded or opaque type for money in cents, a union of exactly the allowed payment rails (the forbidden rail is absent from the type), props that accept only design-token names so a raw color cannot be passed.
- API shape: one parser per client at the boundary (parse, do not validate: do it once), a helper that is the only way to claim an idempotency key, private constructors, one owner per piece of state.
- Visibility: language-level hiding beats a linter (Java modules and package-private, Kotlin `internal`, Rust `pub(crate)`, C# `internal`, Go `internal/`, TypeScript project references and package `exports` maps, Python `__all__` and underscore modules).
- Boundaries: directories named by context plus a dependency analyzer, preferably in allowlist form ("only these modules may import the cloud SDK").
- Default-deny: new routes, handlers or permissions start closed, and a boot-time assertion fails if one is open by accident.
- Every L1 change ships a probe that proves the wrong form does not compile (for example a type-level expectation of failure).

### L2 Deterministic checks (lint, types, tests, boundary rules, history guards, agent guard)

What a machine can decide from syntax, the dependency graph, the diff or a tool call.

- Lint and type rules, with legacy frozen in a baseline that can only shrink (see `ratchet-gate`).
- Boundary rules (dependency-cruiser, import-linter, ArchUnit, go-arch-lint, Nx tags).
- Text and pattern rules for any file type (markdown, shell, Terraform, styles).
- History guards: baseline growth, commit-message format, partial staging.
- The agent guard: a PreToolUse hook that denies the "never" commands.
- Error messages are part of the product: each says what to write instead, because the reader is an agent that copies the fix literally.

### L3 Verification (runtime, contract, inventory, snapshot, property, stateful, formal)

What needs behavior, two sources of truth, or conversation context.

- Contract tests between two sources (a route snapshot against a gateway export, a design-token fixture across web and mobile).
- Inventory tests ("every webhook is listed and classified") with a known-gap list that can only shrink.
- Snapshot tests of security decorators.
- Property and stateful tests with a reference model and a negative control.
- CI replays that need more than a diff (all migrations on an empty database).
- Runtime verification and a feature map; formal methods only for a narrow flow with a real ordering bug and a conformance check.

### L4 Prose (judgment only)

Taste, product choices, tone, reasoning order, owner approvals. Short, with the reason it cannot be a check, and a cheap partial if one exists (for example "query memory before a task" cannot be observed as a tool call, but a Stop hook can require the verify command). Prefer path-scoped rule files that load only when matching files open.

## 4. The four recurring skeletons

Most checks in a mature rollout are one of four shapes. Recognizing the shape saves a design.

1. **Ratchet.** Every rule is an error on day one; existing hits live in a baseline keyed by (file, rule) with a count; new hits fail; fixed hits must be removed from the baseline; the count can only go down. Use when a rule is wanted now but legacy code would fail it.
2. **Inventory plus known-gap allowlist.** Discover every instance of a thing (routes, webhooks, queue consumers, encrypted columns), require a registry row for each with a kind and a reason, and cap the number of "known gap" rows with a ceiling that only shrinks. Make the discoverer prove itself: a canary entry that must be found and a minimum count, otherwise a broken discoverer passes forever. Use when the property is "every X is handled".
3. **Contract between two sources.** Compare two representations that must agree (public routes against gateway rules, enum values against a shared fixture, files copied between repos). The allowlist is two-sided: an entry that matches nothing fails ("stale, delete it"), so exceptions shrink. Use when drift between two places is the bug.
4. **Mutation proof.** For any new detector, show it can fail: revert the rule body and watch the `invalid` test fail; or inject the bug and watch the check catch it; or stub out the guarded code and require the property to fail (negative control). Zero matches is a failure, not a pass.

## 5. Defense-in-depth pairs

One layer is a speed bump; two layers with different failure modes are a gate.

- **Infrastructure:** the agent guard denies raw apply and destroy outside the one wrapper, the wrapper requires an approval hash from the owner in the same message and refuses delete and replace, and cloud permissions deny the rest. The agent cannot supply identity, choose flags, approve or apply anything but the planned artifact.
- **Production data:** the agent guard denies the master database role and its secret, a read-only database role serves reads, and cloud permissions bound the rest.
- **Schema changes:** a guard denies migration generation and entity edits without a structured owner approval in the transcript, lint rules enforce naming and type conventions, and a migration guard plus a CI replay catch anything that slipped past.
- **The gate itself:** history guard against the base commit, config snapshot, suppression pseudo-rules, vendored hash verified against the source, and CODEOWNERS on the baseline and snapshot.

Origin: the infrastructure pair above is how one production rollout made "infra only through the IaC wrapper" real: the guard exits non-zero on delete and replace so those never reach the AI path, and the emergency CLI exception was removed from the docs because exceptions to a gate are where it fails.

## 6. Token economics

- Verification gets the largest share of tokens once foundations exist. Budget for it: a feature map, a reusable driver CLI and review of artifacts instead of diffs.
- Do not automate a slop loop. Foundations first (L1, L2, L3), automation after. A factory over a bad inner loop burns tokens producing more slop.
- Delegate only independent or voluminous work; run a targeted search before fan-out; at most 3 or 4 workers at a time and one round each of execute, review and verify; review the diff, not the repo; run cheap deterministic checks before any reviewer.

## 7. Instruction-file sizing

- Keep each instruction file under about 200 lines. A file that keeps growing is a signal that lines should become hooks or checks.
- Use path-scoped rule files (a `paths:` frontmatter) for areas that matter only when matching files open: migrations, payments, mobile auth.
- Delete hooks that encode only preferences. A hook that denies a taste is noise that teaches everyone to bypass hooks.
- Put the table of rule to enforcement in the file (`templates/rule-table.md`), not the explanation.

## 8. What this plugin deliberately does not do

- It is not an LLM judge. No check in the gate asks a model whether code is good.
- It is not a sandbox. The agent guard is a speed bump for honest mistakes (transcript heuristics, command parsing); real containment lives in IAM, database roles and approval-hash wrappers.
- It does not replace each ecosystem's linters; it wraps them behind one ratchet and one baseline format.
- It runs no hosted service, needs no network at check time and ships no npm dependencies.
- It does not design your schema, decide security trade-offs or rotate secrets. Those are owner gates, and headless agents return proposals.
- It does not promise to catch everything. Every rule and guard lists the cases it does NOT detect; the honest holes are part of the documentation.
- It does not flip features on and off. A mechanism is active because its config file exists and has content.

## 9. The fourteen design principles, with how a reviewer tests each

| # | Principle | How to test it in a rollout |
|---|---|---|
| D1 | A correction becomes a check at the highest level that works without false positives; prose is the last resort and carries the reason it cannot be a check | Pick any prose rule: its rule-table row names a check, or a reason sentence |
| D2 | Freeze legacy, never big-bang fix: every rule is an error on day one, existing hits live in a baseline that only shrinks | The first run of `update` creates the baseline; a hand-raise fails the guard |
| D3 | A gate the agent can edit is not a gate | List what the agent can edit: baseline, snapshot, config, hooks, settings, vendored kit. Each is protected or listed as a residual |
| D4 | Fail closed on tool failure and missing input; absence of a grant is never a grant | Break the adapter on purpose: exit 2, never a clean result |
| D5 | Every detector proves it can fail | Revert the rule body: the invalid case must fail. A rule that matches zero files is an error |
| D6 | Messages are the product: every failure says what to write instead | Read each message aloud: could an agent copy the fix literally? |
| D7 | Two-sided lists: an allowlist, ceiling or known-gap entry that matches nothing fails | Delete a real instance: the entry becomes stale and the check fails until the entry is removed |
| D8 | Document honest holes | Every rule and guard has a "not detected" list |
| D9 | Dependency-free, Windows-safe, offline scripts | Run on Windows and POSIX with a clean checkout and no network |
| D10 | No on/off flags: a mechanism is active because its config file exists | Search for boolean toggles in config: there are none |
| D11 | Owner gates are explicit and structured | A headless run that hits a gate returns "blocked: needs owner X" |
| D12 | Authorship and approval are separate | The ledger shows a reviewer pass distinct from the author |
| D13 | Verification dominates the token budget; foundations before automation | No automation phase starts before the gate and verification exist |
| D14 | Generic by construction | Scripts and templates contain no project names |

## 10. Glossary

- **Adapter:** a module that runs a tool (linter, regex scan, boundary analyzer, SARIF producer) and returns `{enabledRules, diagnostics}` in one shape, so the ratchet is tool-agnostic.
- **Baseline:** the committed file of frozen violations, keyed by file and rule id with a count. It only shrinks.
- **Burn-down:** deliberate, measured shrinking of the baseline, in slices, with a transactional fixer.
- **Config snapshot:** a committed, canonical dump of the effective lint configuration; any loosening (a rule switched off, an ignore added) fails until someone runs `update` on purpose, in the diff.
- **Frozen scope:** a path or glob whose legacy hits were frozen at once when a rule was enabled; never a catch-all.
- **Guard (agent guard):** a PreToolUse hook that denies a command or edit with an actionable reason; grants come only from the human's typed message.
- **History guard:** a check of the baseline against the base commit (no growth, no rule removal, no deletion).
- **Inventory:** a registry of every instance of a thing (route, webhook, consumer) with a kind and a reason, discovered by code and compared in both directions.
- **Known gap:** a registry row that admits "not handled yet"; counted against a ceiling that only shrinks.
- **Negative control:** a variant of a test that disables the guarded code and requires the test to fail.
- **Owner gate:** a decision that only a human may make in the current conversation (schema, security trade-off, irreversible action, secret rotation).
- **Preflight:** the checks (lint, baseline guard, vendor verify, tests) run by a deploy script before its first call that changes production, bound to the tree state by a hash.
- **Pseudo-rule:** a rule the adapter emits itself: `parse-error`, `disable-directive`, `unused-disable-directive`. Counting suppression comments as violations means adding one is a regression.
- **Ratchet:** the mechanism of failing new violations while tolerating a frozen legacy count that can only fall.
- **Vendored kit:** a pinned copy of the gate scripts committed in each repo, with a hash, verified locally and re-verified against its source.

## 11. Known limits of the whole approach

State these when you present the work; they are part of the design, not footnotes.

1. A per-(file, rule) count cannot see a violation that moves within a file or swaps for another violation of the same rule in the same file. A moved block in a new file starts at zero and must pass.
2. Local hooks can be skipped with `--no-verify`. CI with full history is the layer that cannot be skipped; mark it a required status check (a repository setting that no script can verify).
3. The config snapshot makes loosening explicit but cannot stop a human who runs `update` after loosening. CODEOWNERS on the snapshot and baseline is the hard gate.
4. A self-attested vendored hash proves nothing about who wrote it; only a check against the source repository, run from one place, anchors trust.
5. A name-pattern heuristic (columns named like contact data, routes named like webhooks) is not adversarial-proof. Pair it with architecture.
6. The coverage report only sees repos it can scan. List the known-uncovered repos by hand.
7. Grants in an agent guard are read from the transcript, which is a heuristic. The guard stops honest mistakes, not a determined adversary.
