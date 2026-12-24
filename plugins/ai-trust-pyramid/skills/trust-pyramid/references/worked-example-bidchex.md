# Worked example: the BidChex rollout (BID-2215)

**When to read this:** when you want to see the whole method applied to a real estate of 15 or so repositories (a NestJS backend, an Angular web app, an Expo mobile app, a Terraform repo, six Lambda repos, a SOAP service and a few services), phase by phase, with the numbers, the bugs verification found, the holes found in the gate itself, the mistakes made, and what was deliberately left frozen. This is the only reference where project names and ticket ids are used freely; everywhere else they appear only in `Origin:` lines.

Source: the parent issue BID-2215 and its sub-issues (BID-2217 to BID-2282), the audit reports, the burn-down prompt, and the repositories as read on 2026-11-28. Items not verified from the source are listed at the end; treat them as unverified.

## 1. Timeline and ordering ladder

The order below is the order things were actually built, and each step closed a hole that the previous step left open. It is the origin of the playbook's phase order.

| Step | What was built | Tickets | The hole it closed |
|---|---|---|---|
| 0 | Gate on one repo: a fast type-aware linter, ratchet baseline, baseline-growth guard, disable comments counted as violations, formatter on changed files only, pre-commit and pre-push hooks, CI job; 12 deliberate-violation proofs | BID-2217 to BID-2225 | New violations could not be blocked without failing on legacy |
| 0.1 | Shared versioned kit, vendored by tag with `sync.mjs`; computed coverage report; first repo migrated with zero behavior change | follow-ups of BID-2217 | Copying scripts into 14 repos means every fix is repeated 14 times |
| 0.2 to 0.5 | Rollout repo by repo (SOAP service, six Lambda repos, services, Terraform with tflint and trivy); deploy-time preflight for repos with no CI | BID-2223, BID-2224 | A deploy script run from a laptop could ship a violation, a failing test, an edited vendored kit or a grown baseline |
| 1 | History guard hardening | BID-2217 follow-ups (commit 6a2e6f6) | A hand edit of the baseline could raise counts, drop rules or move counts between files |
| 2 | CI `Lint` job as a required status; commit-message guard (no AI attribution) | BID-2276, BID-2275 | `--no-verify` and hand pushes skipped local hooks; the attribution rule was prose |
| 3 | Config snapshot guard | BID-2249 | A rule silently narrowed by overrides or ignore files looked like progress |
| 4 | Text adapter and no-em-dash rule | BID-2233, BID-2274 | A rule built from an owner correction, extended to every text file |
| 5 | Domain rules as lint (schema conventions, frontend correctness and security, stylelint tokens, timer hacks, spec hygiene, mobile token rules) | BID-2222, BID-2226, BID-2248, BID-2254 and others | Design documents and schema conventions were prose |
| 6 | Architecture (boundary rules, payment-rail types, token-only UI props, one parser per client) | BID-2263, BID-2264, BID-2269, BID-2270 | The wrong state could still be written |
| 7 | Verification (feature map, property and stateful tests, seed matrix, contracts) | BID-2231, BID-2250, BID-2265 to BID-2267, BID-2272, BID-2273 | Lint cannot see behavior |
| 8 | Prose shrink, `codify-correction` skill, commit format enforcement | BID-2277, BID-2215 | Prose kept growing; corrections went into markdown |
| 9 | Burn-down tooling, then slices | BID-2278, BID-2234 | Only one shrink commit existed among many baseline commits |
| 10 | Formal verification, optional | deferred | No real ordering bug yet; trigger written down |

Reading the ladder: the gate came first because everything else needs it; the shared kit and the coverage report came second because copying does not scale; the escape hatches were closed only once there were rules worth protecting; verification came after the core rules because it is expensive; formal methods were deferred with a trigger ("start it when an intercom ordering bug shows up").

## 2. Numbers

- **Kit:** one source repository, 34 commits, tags v1.0.0 to v1.19.1. Consumers vendor a tag; a hash over sorted paths and LF-normalized content proves the copy.
- **Speed:** the type-aware linter was replaced with a faster one: whole repo from 32 minutes or more to about 12 seconds; staged files about 2 seconds. Speed decided whether the pre-commit hook stayed on.
- **Coverage snapshot, 2026-11-28** (kit version, enabled rules, frozen violations):

| Repo | Kit | Enabled rules | Frozen violations |
|---|---|---|---|
| backend | v1.19.1 | 161 | 5,978 |
| frontend | v1.19.1 | 162 | 7,380 |
| mobile | v1.19.1 | 227 | 436 |
| infrastructure (OpenTofu) | v1.18.1 | 212 | 676 |
| SOAP service | v1.18.1 | 167 | 44 |
| voice service | v1.18.1 | 135 | 368 |
| intercom connector | v1.18.1 | 135 | 911 |
| auth lambdas | v1.18.1 | 135 | 88 |
| bid lambdas | v1.18.1 | 135 | 2,773 |
| email ingestion | v1.18.1 | 135 | 917 |
| independent lambdas | v1.18.1 | 135 | 651 |
| scheduled lambdas | v1.18.1 | 135 | 262 |
| notification processor | v1.18.1 | 135 | 737 |

  All 13 covered repos: copy equals tag, hooks wired, commit-message hook wired, CI `Lint` job present. Not covered, listed on purpose: two git repositories with no kit (a code challenge and a managed-agents repo), the kit repository itself, and two folders that are not git repositories at all. Backend, frontend and mobile were two minor versions ahead (v1.19.1) of the rest (v1.18.1); skew was visible but had no stated limit.
- **Biggest frozen buckets:** the type-aware `no-unsafe-*` families dominate every JavaScript repo; `no-em-dash` was 64 in the auth lambdas and 151 in the backend; backend `foreign-key-indexed` 375 and `timestamp-with-time-zone` 310 (schema rules frozen on legacy tables).
- **Burn-down results:** backend chat module 826 to 706; the `no-unsafe-*` pilot through typed mock helpers 13,566 to 11,736; web 14,435 to 14,049; mobile 1,747 to 1,365; `require-array-sort-compare` to zero through a `compareCodeUnits` helper that reproduces the default sort exactly, with a spec pinning the order.
- **Raw totals mislead:** the backend baseline went from 15,696 to 23,071 in a day because rules and scopes widened, not because code got worse. The trend is computed over the intersection of enabled rules per commit pair, with "new rules (+N frozen)" shown apart.
- **Verification stated at the end of the audit waves:** lint, build and unit tests green, backend 1,619 suites.

## 3. Phase 0 and 1: orient and audit

The first pass was the gate itself. The second pass was an audit of ALL remaining prose, done with three parallel read-only auditors by area:

1. backend, infrastructure and the Terraform repo;
2. web, mobile and the design document;
3. process rules for AI agents plus the memory-store gotchas.

Each auditor read the prose sources (instruction files at every level, the rules folder, the design document, the memory `_rules/` and `gotchas/` pages) AND the existing checks (kit plugins, lint and stylelint configs, boundary rules, hooks, CI workflows, scripts, tests) before judging. Result: about **66 rules with no check and 39 partial**.

Row schema: `# | Rule (short) | Source (file:line) | Status (none or partial plus exact gap) | Best enforcement | Effort (S/M/L) | Risk if violated (H/M/L)`, plus three trailing sections: hooks that exist today and what each enforces; rules confirmed enforced (with the mechanism name, so nobody rechecks); notes for the orchestrator (stale or dead pieces, contradictions, out-of-scope observations).

The synthesis kept row ids (B#, C#, P#) for traceability, carried a disclaimer ("not verified by the orchestrator except where noted"), and included a **verified false alarm**: an auditor claimed a Terraform state file was committed (row B37); the orchestrator checked git, found none tracked, and recorded the residual gap as "nothing would stop one being committed". The discipline: verify a high-risk claim before it enters the report.

Waves:

- **A, agent guardrails.** Hooks, effort S each, highest leverage because agents write the code and every shell and edit command was allowed.
- **B, security and data invariants in code.** Risk high: token storage including mobile storage, public route against gateway contract, encrypted-column leakage, impersonation-deny coverage inventory, cross-repo copy drift, tenant column lint, payment-rail guard inversion, risky migration DDL acknowledgment, migration replay in CI, refresh single-flight tests, secrets-only keys, idempotent handlers, resident privacy contracts.
- **C, product and UI consistency as ratchets.** API prefix builder, SPA rewrite must serve module files, feature map public flag, spacing and shadow stylelint ratchet, icon, button, modal and tab-link rules, parity CI jobs, an iOS audio-mode pin, infrastructure literal ratchets.
- **D, prose that contradicts code.** Decide first, then fix the document or the code.

Suggested order, followed: A (one hooks module, about a day, owner decides hook protection), then B effort-S items, then B effort-M contract tests, then D decisions (cheap, and they unblock workers who read stale prose), with C folded into burn-down.

Outcome (2026-11-28): all four waves implemented (a hook; kit v1.19.1 with about 15 new rules; contracts, tests and workflows; prose translated). Owner open items were listed, not decided: a plaintext key in a gitignored plan output (delete, rotate?), Lambdas receiving a key as a plain environment variable, a WAF rate rule, a UNIQUE needing schema approval, 61 idempotency gaps and 87 gateway mismatches frozen, impersonation decorator gaps, a cross-repo read-token secret, a plaintext reviewer password in a build config.

## 4. Phase 2 and 3: plan and gate

**Plan shape.** One parent issue, one sub-issue per phase, "Step N.x" for rollout to more repos or for holes that a review found. The parent description is a checklist (step, one-line title, link, status note such as "committed, kit vX, push pending"); a reference-notes comment holds the background so the description stays a status board. A continuous step (burn-down) "stays open by design"; the optional step (formal verification) is deferred with a trigger. Sub-issue template: Context (measured, with `file:line` and counts from a probe), Task (bullets), Done when (falsifiable).

**The gate on one repo.** Every rule is an error; legacy hits frozen per file and rule; modes check, pre-commit, pre-push and update; `lint:update` is human or orchestrator only. The 12 proofs: a new error is blocked; a disable comment is blocked; a partially staged file is refused; the baseline shrinks after a fix and the guard accepts it; a stale entry fails `check`; hand edits, moves between files and rule removal are blocked; a cleaned rule cannot be re-frozen; renames keep their entries; formatting is enforced.

**Hooks and CI.** Pre-commit and pre-push hooks; CI job named exactly `Lint` with full history; the job is marked a required status in branch protection, which is a GitHub setting that cannot be verified from the repo. Coverage enforces the rest: it exits 1 for "CI Lint job MISSING" or "commit-msg NOT wired" and for a TAMPERED vendored copy.

**Repos with no npm.** The Terraform repo installs hooks through `core.hooksPath`; coverage counts hooks only if that path points there. On Windows the husky shim spawned from a script does nothing (a silent hook-not-installed), so the package is imported through `node`. A committed hook that nobody activated protects nothing, so activation is checked, not assumed.

**Deploy-time preflight.** The six Lambda repos had no CI at first. A `preflight.sh`, the same file in every repo except a configuration block, is sourced by every deploy entrypoint before its first cloud call: dependencies installed, vendor verify, baseline guard against the merge base with `origin/main` (it refuses to run, loudly, if `origin/main` is missing), lint ratchet, build, tests. After success it exports a marker that is the sha256 of HEAD plus the working-tree status plus the diff; a child script skips only when the marker equals the hash recomputed now; a running flag prevents recursion; after the checks it recomputes the hash and fails if the checks changed the tree. The honest limit is in the header: it prevents stale or accidental reuse, not a deliberate bypass. Mistakes along the way, in order:

1. The first marker was `DONE=1`: any stale exported `1` skipped the gate. Fixed by binding the marker to the tree state.
2. The first version did not run the baseline guard. Added, same as CI.
3. It covered `deploy-*` scripts only; `create-*` and `bootstrap-*` scripts also upload code and were added. The lesson: define the gate by what the script does, not by its file name.
4. The documentation drifted: one instruction file still said create scripts skip the preflight after they were changed to call it.
5. Gaps remain: a few scripts that change production without shipping unit-tested code do not source the preflight, and no automated test asserts that every script calling the Lambda code-update API sources it. That missing check is a ratchet of its own.

## 5. Phase 4: guard the agent

The audit's wave A produced the agent guard (a PreToolUse hook with a rules library and tests). **19 rules** denied, among others:

- the production database master user, its secret and its migration environment variables unless the latest user message grants it;
- `git stash`, `restore`, `reset --hard`, `clean -f` and `checkout -- path` in main checkouts;
- raw infrastructure apply, destroy and import, `cdk deploy` and CloudFormation, and mutating cloud-CLI infrastructure verbs (the guard allowlists the non-infrastructure verbs: Lambda code deploys through scripts, container images, secret values, login and identity);
- a bare `git push` (it needs the push skill's marker);
- branch or worktree creation outside the workspace tool; edits in main checkouts when the workspace config exists; package installs when the cwd is a workspace (the `node_modules` folder is a junction);
- subagents whose model is not the mandated one, with fork allowed only when the session model matches; the Artifact tool;
- schema generation, creation and revert, and entity decorator edits, without a structured owner approval;
- dev servers outside the service CLI;
- a commit without a user request (a transcript heuristic);
- an em dash in written content.

Grants are read from the latest user message, never from tool results, subagents or summaries. Messages name the allowed alternative.

**The meta-hole.** The agent could edit its own hooks and settings. Fix: `permissions.deny` on hook and settings paths plus a guard rule plus an owner decision plus a human-only bypass variable read at process start. A second finding: orphan hook files existed that were not registered and enforced nothing, so registration is audited, not only files. A third: the migration author guard covered hand-written files but not the CLI child process that writes the file, so `generate` bypassed it; the fix guards the command, not only the file write.

**Owner gates.** Schema changes are denied until the owner answers a structured question with the exact option "Approve as proposed" in the current conversation. A plan, a ticket, a general "go ahead", an earlier session, another agent's message and the agent's own claim are not approval. The hook denies mutation of the migrations folder unless the transcript holds an answered approval for that exact file; a second hook blocks shell writes and DDL on the ledger; a CI immutability check protects applied migrations. Subagents and headless runs return the proposal ("blocked: needs owner schema approval"). The applied example: the foreign-key index step produced a proposal file (380 foreign keys in 193 tables, 375 counted by the lint rule, a per-index table, "NOT approved, no DDL made"), the rule's baseline captured the debt, and cleaning it became an owner proposal, not agent work. Infrastructure follows the same shape: plan hash approved in the same message, the guard refuses delete and replace, no CLI change even in an emergency.

## 6. Phase 5: share and cover

The kit became one versioned repository consumed as a vendored copy pinned to a tag. `sync.mjs --repo <consumer> --to <tag>` reads files from git as of the tag, never the working tree, replaces the consumer's `tools/lint-kit/` (stale files disappear) and writes `VERSION.json` with the tag, commit and hash. `verify-vendor.mjs` recomputes the hash locally and also validates the consumer's own config; it is **self-attested** (whoever edits the copy can rewrite the version file). The authoritative check is `coverage.mjs`, run from a kit checkout: it recomputes the tagged files' hash from the kit repository and compares with both the version file and the vendored files; a tag the kit lacks is TAMPERED. That anchors trust outside the consumer.

Each consumer keeps only its lint config (extending a shared base), its baseline, its kit config and two hook lines. Hint commands come from the consumer's config (`fixCommand`, `updateCommand`), because the first version hardcoded npm and the Terraform repo needed `tofu fmt`.

Problems found: edits to the vendored copy by accident; stale files after upgrades (fixed by replace, not merge); CRLF hash differences on Windows (LF-normalize); a missing tag makes coverage fail loud. Coverage gaps were the most dangerous: repos with no kit and folders that are not git repositories are invisible to the report, so the playbook's step says to list known-uncovered explicitly.

## 7. Phase 6: convert, and what each level produced

**L1 (architecture).**
- Default-deny authorization: every route must resolve to an explicit declaration (permission, membership, in-service, guard-enforced, self-only, any-authenticated with a reason, platform-admin, public, machine, webhook). A global guard answers 403 for an undeclared route AND a boot assertion refuses to start the app; a build-time spec names the route to declare. No baseline for this one: zero exceptions. Weak declarations are allowlisted with reason and date and capped by a committed ceiling file.
- Payment-rail types: the legacy bank rail is absent from the type, so the wrong rail does not compile. `PayRail` is a union of two literals plus enum validation, with a probe spec; boundary rules in both directions keep the three payment rails from importing each other.
- Token-typed UI props: `<app-surface>` and `Surface` accept only token names; their style prop type rejects color, radius and font keys, so a raw value is a compile error (strict templates on web).
- One parser per client: strict cents parsing at one boundary with string and big-integer arithmetic (`parseFloat('0.29') * 100` is `28.999999999999996`), the duplicated private copies deleted.
- An idempotency helper (`claimByUniqueInsert`): insert a row whose key is the delivery's natural key and let the database pick the winner; true on insert, false on unique violation (checked on both the error code and the wrapped driver error), everything else rethrown so the provider retries.

**L2 (checks).**
- The ratchet kit itself; 21 schema and database rules over ORM decorators (timestamptz, uuid primary key, foreign key indexed, explicit names, no CHECK constraints, no data in migrations); 7 security rules (web storage tokens, bypassed sanitization, secret literal fallbacks, static service keys and others); 2 money rules; 9 Angular rules; 1 testing rule family; 8 React Native rules; the text rule; dependency-cruiser rules (layering, "controller does not touch the ORM", the three payment rails, owned-entity boundaries, circular-import ratchet); stylelint token gates (radius allowlist, no hex colors, ratcheted spacing and shadow); the commit-message guard; the deploy preflight.
- Timer rule: `setTimeout`, `requestAnimationFrame` and `requestIdleCallback` quick fixes banned including `window.`, `globalThis.`, `self.` and computed access, with a message naming lifecycle hooks, signals and debounce operators; 423 legacy calls frozen.
- Literal account id ratchet in the Terraform repo: a regex ratchet with a per-file baseline and a total ceiling, strict mode in CI.

**L3 (verification).**
- Gateway contract: a snapshot of every public route against the gateway's OpenAPI export (verb plus path with no security requirement); mismatches computed in both directions; a two-sided allowlist with `direction`, `route`, `reason`, `addedAt`, 89 entries at the time; stale entries fail. A missing gateway checkout fails the spec loudly unless an explicit not-checked-out marker is set, which logs a warning.
- Impersonation snapshot: a rules table (regex of `VERB /path`) says which routes must carry a decorator, and a one-object-per-line snapshot records which do, so both "new route violates policy" and "someone removed the decorator" fail. The spec says: hand-review the snapshot diff, never regenerate it to silence a failure.
- Resident privacy contract: an AST scan of response DTO files for contact-like property names against a frozen map with reasons ("gated in the service", "about the caller only", "unverified, owner to review"). Name-based, so a renamed field escapes it; documented.
- Encrypted-columns registry: the naming convention is the discovery key; the spec parses entities, asserts every convention-following column is registered, no output-shape file declares a registered property, no SQL script references one; the two legacy allowlists ended up empty.
- Idempotency inventory: discovery is every machine-called public route (guard name matching a webhook, key or IAM pattern, or a path containing `webhook`) plus every queue consumer; registry rows `[key, kind, how]` with kinds `claim-store`, `unique-key`, `natural-state`, `read-only`, `KNOWN_GAP`; the spec asserts more than 50 entry points are discovered, a known canary is present, no missing, stale or duplicate rows, every row explains how, and known gaps stay at or under the ceiling, **61** at the time (about 40 percent of entries). The mechanism does not fix idempotency; it makes every gap visible, countable and non-growing.
- Copies manifest across repos (whole-file or extract hash, discovery by file name, exit 2 on setup error and 1 on drift).
- Feature map per user type with access derived from guards, an AST route extractor with blind-spot guards, a table that fails on an unclassified guard, parity reasons that need a ticket.
- Token parity: a shared JSON fixture in web and mobile, a checksum pin in one repo, a byte comparison in CI, token names derived from the type checker; divergences carry a written reason.
- Property and stateful suites on money paths, and a seed matrix for order-dependent specs (seeds 11111, 22222 and random, the random seed printed with a replay command).

## 8. Bugs that verification found

This is the "does it pay off" evidence. None of these could have been found by lint.

1. **Lenient money parsing (BID-2269, BID-2270).** Three private copies of a cents parser accepted hex, spaces and a sign. Deleting the copies, exporting one strict parser and adding property tests against all call sites fixed it. The first strict parse made zero invalid and broke fee fields where $0 is meaningful, so a non-negative variant was added.
2. **Ledger double reversal (commit c34a30f6).** The stateful suite found that the ledger accepted a second reversal of the same original entry under a new idempotency key (no unique constraint on the reversal pointer). Fix: a check inside the posting call that locks the target row `FOR UPDATE` in the caller's transaction so two concurrent reversals serialize, protecting only ORIGINAL entries (reversing a reversal stays legal because refund-failed restore flows post several entries against one reversal), plus a typed error. The owner decision (2026-11-28) is recorded in the spec header. The suite includes a negative control that stubs the guard out and requires the property to fail.
3. **Impersonation gaps.** Wave B's impersonation inventory surfaced mutating routes that lacked the decorator; they are listed as owner open items.
4. **Order-dependent spec leak (BID-2250).** A spec left an impersonation hint in local storage and a selection in session storage, so a dashboard spec failed only under seed 11111. Fix: a suite-wide reset in `beforeEach`.
5. **WCAG failing color parity (BID-2264).** Comparing web and mobile tokens showed the web dark-theme `errorText` failed the 4.5:1 contrast ratio; the mobile value stayed, recorded in `DARK_CONTRAST_DIVERGENCES` with its reason.
6. **Lint rules exposing real bugs.** Spreading an unresolved Promise returned an incomplete payload (regression test added); two specs asserted a literal backspace and could never fail; an unreachable duplicate else-if; a database password defaulting to a literal became fail-fast outside production; a hardcoded reviewer password default became fail-closed.
7. **Cross-repo contract (BID-2263).** A shared rail-vocabulary fixture is copied byte for byte into three repos; adding a value in one place fails all three suites until the copies change together.

## 9. Bypass holes timeline

Every hole below was found by a reviewer or by use, closed in a patch release, and given a test.

1. Baseline hand-edit upward, rule removal from `enabledRules`, moving counts to another or a new file, deleting the baseline file, and an unknown CI base sha read as "no baseline at base" (commit 6a2e6f6).
2. `frozenScopes` as a backdoor: a catch-all scope would freeze everything. Fix: a non-catch-all scope AND a lint-config change in the same diff; the same for newly enabled rules.
3. Escape hatches: disable comments for the linters, stylelint, tflint and trivy all became counted pseudo-rule violations; unused disable directives became violations too (a dead bypass).
4. Config narrowing: overrides, ignore patterns, plugin removal, severity downgrade, an ignore file, an inline config key in `package.json`, nested configs, a disabled tflint plugin, trivy ignore files and narrowing keys, closed by the snapshot, a hard exit 2, or counting as rule removal. A reviewer still found three holes after the first snapshot release (the `package.json` key, an ignore file, base rules missing from the snapshot), closed in the next patch; 13 dead disable comments surfaced.
5. Vendored copy tampering: a self-attested version file is not enough; the anchored hash lives in coverage.
6. Adapter failure read as clean: crash, missing manifest, unparsable output and an unknown rule id all exit 2.
7. Rule false positives and gaps were the most frequent fixes: a color rule flagged `'#feedback'` (the hex branch had no end anchor); a radius rule missed wrappers, fallbacks and percentages; a hex-alpha rule flagged ids like `${ROW_PREFIX}d1`; security rules had gaps for computed members, bare references and property writes closed right after release; a role-name rule flagged account types. The lesson: write the "not detected" list, ship tests for both sides, expect a `.1` patch.
8. Tool quirks that cost time: the fast linter's `extends` does not carry plugins and env (defaults silently turn on extra rules and drop globals); `--print-config` plugin order depends on the checkout path (v1.18.1 compares as a set); `--fix` applies other rules' fixes and mangled `void x;`; stylelint with cosmiconfig per call costs 10 seconds against 1.2 with an explicit config; on Windows the husky shim does nothing when spawned and long file lists exceed the command-line limit.
9. Extractor blind spots in the feature map (destructured screens, `createElement`, `.ts` navigators, duplicate names): count raw tokens against extracted tags and fail on mismatch, with a fixture per blind spot.

The structural reading: roughly half of the kit (history guard, config snapshot, suppression pseudo-rules, vendor hash, coverage anchor, commit-message guard) exists purely to protect the gate. A skill must ship those with the ratchet, not the ratchet alone.

## 10. Cleanup regressions

Mechanical cleanup broke what it cleaned, twice:

- **Em dash replacement.** An automated replacement in the SOAP service turned a regex unicode escape for the em dash character into the literal digits 2014 (the escape's hex digits without the escape), silently breaking customer-import regexes (fixed in commit 29389e4 by restoring the escape). The rule's own cleanup was a regression source. Bulk rewrites need tests that exercise the rewritten strings.
- **Auto-fix.** `oxlint --fix` left unused imports and turned `void x;` into `x;` (which fails `no-unused-expressions`), and a plain `--fix` also applied other rules' fixes. This produced the transactional `burn-down.mjs`: a vetted allowlist of fix rules (today one: `typescript/no-unnecessary-type-assertion`), a repair pass, re-lint, type-check, related tests, `update`, and total rollback on any failure. A v1.17.1 bug: restore on any error and snapshot the WHOLE target, because a non-linted file rewritten by the fix used to survive the restore.

## 11. Phase 9 and 10: shrink prose, burn down, operate

**Prose.** After trimming, the root instruction file held owner gates first (schema approval, workspace per task), project overrides, tool pointers and short invariants each pointing to the check by id (boundary rule names for the three payment rails, the restricted-import rule for the throttler ban). The backend file ended at 216 lines. Wave D translated prose to the mandated language, resolved contradictions (two commit formats, a memory page allowing a forbidden model, a "never from components" rule that 64 files violated, a "never open a web page" rule contradicted by one call), and removed stale pages and hooks for removed tools. Path-scoped rule files now hold migrations, permission isolation, payment ACL, Lambda patterns, mobile auth, build verification and frontend design.

**The codify-correction skill.** One correction per run; the rule ships enabled; steps: pin the rule, pick the highest level, build with test cases, freeze legacy with the 20-hits rule, prove (kit tests plus a scratch-file failure plus mutation), replace every copy of the prose, close the loop (commit per repo, kit first, a tracker comment, offer to save to the memory store). The first rule built from an owner correction was the no-em-dash rule (BID-2233, v1.10.0); the commit-message guard (BID-2275) is a clean example of "correction becomes a check": "never add AI attribution" was prose until then, and its baseline is zero by construction because history is not rewritten.

**Burn-down.** `burn-report.mjs` ranks modules (frozen total, 90-day churn, top rules, safe-fix pool); slices are ordered by churn and safety, not size. The orchestration prompt: steps in order, lanes in parallel (backend, frontend, mobile, other repos); inside a repo, workers own disjoint folders; only the orchestrator runs `lint:update` after all workers of a slice finish; never hand-edit a baseline or hand-resolve its merge conflict; up to 4 workers; a worker that does not converge in about 20 calls stops; per slice a worker implements, a separate reviewer reviews the diff and the orchestrator commits; a ledger file lets another session resume; a precondition checks that the default branch already has the work and the kit version, else stop. Per-slice comment: rules and counts before and after, commit hash, what stayed frozen and why.

## 12. What stayed frozen on purpose, and why

Listed for the owner, not decided by agents:

- authentication logic files (a change needs a security review, not a mechanical fix);
- a security rule on a use that was judged safe;
- a third-party-required `X-API-Key` header (4 hits): not a violation, frozen with a reason;
- a rule whose fix changes printed output (`no-base-to-string`, 15 hits);
- typing changes in environment files;
- rules that need hooks restructuring.

Deliberately rejected or deferred: a cross-repo CI gate and a production smoke test (separate pipelines, login-as is blocked in production); a shared package for tokens (about 60 values do not justify a registry); a generated single-source token file; a map-driven smoke per user type; TLA+ until a real bug; a committed trend file (git is the history); feature flags.

Accepted residual risks, written down: a new frozen scope needs a lint-config change that can be trivial; the vendor anchor has authority only when the coverage report runs (it was manual); container-scan CRITICAL findings need owner triage; some repos lacked CI runners until infrastructure was added; `--no-verify` skips local hooks (CI is the backstop, and the commit-message hook had none yet).

## 13. Process failures

- **"Committed, push pending."** Work sat committed but unpushed across many steps, and baselines lived on a workspace branch that was not in the default branch. The burn-down prompt therefore makes "does the default branch have the work and the kit version?" a precondition, and the playbook defines done as merged. A baseline is only as real as the branch it is merged to.
- **Heavy suites run serially.** The frontend karma suite takes 10 to 25 minutes; run beside a build it timed out at 30 seconds, which is not a real failure; one mobile spec timed out under load and passed alone.
- **Only one shrink commit existed among many baseline commits** before the tooling did; shrinking needs deliberate slices.
- **Per-task workspaces** (a git worktree per repo on a task branch, own ports, own database clone, own containers) removed a class of bugs (shared port, shared database, branch collisions, other sessions' uncommitted edits) and introduced their own: junctioned `node_modules` (never install), `sync` rewriting branches under watchers, `merge` blocked by other sessions' dirty files, and Windows recursive delete following junctions (solved by unlinking first). The tool must be tested on delete paths first.
- **Infrastructure gate.** It works because the agent cannot supply the identity (resolved from credentials), cannot choose flags (deny list), cannot approve (the hash comes from the owner in the same message) and cannot apply anything but the planned artifact; delete and replace of production resources were excluded from the AI path entirely, and the emergency CLI exception was removed from the docs. A hash over attribute names, not values, keeps secrets out of the summary but means an approval does not pin attribute values: a deliberate, stated trade-off.

## 14. Items not verified in the source

Documented in the rollout but not found in the checkouts that were read; do not present them as built:

- the service-platform CLI for local dev services and the repo-root backup tool of the workspace repository;
- the lint gate for the workspace tools folder (it has no git history and no lint config);
- the mirror that the text adapter's docs rely on for a folder that is not a git repository;
- anything about kit versions after v1.19.1.

External research items that the plugin's own references also mark as unverified: the exact `eslint-suppressions` schema and minimum version, the semantics of Betterer `ci`, dependency-cruiser baseline flags, the import-linter contract list, oxlint baseline support, fast-check replay API details, ArchUnitTS API names, and two arXiv ids from search snippets. Re-check each before stating it as fact.
