---
name: trust-pyramid
description: Harden repos for AI agents by turning prose rules into lint gates, verification, and guard hooks with shrink-only baselines.
argument-hint: "[assess|plan|gate|convert|verify|guard|shrink|burndown|operate] [repo or rule]"
---

# Trust pyramid

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

A prose rule is a request. A mistake is prevented only when the design makes it impossible or a deterministic check fails. This skill takes a repository from "rules written in markdown" to "rules enforced by machines", in phases, without a big-bang cleanup. It routes to seven sibling skills and owns the plan, the ledger and the hard rules.

## When to use

- The user wants to harden a repo (or several) so AI agents stop repeating mistakes.
- The user corrects an agent and the correction should not become another line in CLAUDE.md or AGENTS.md.
- The user wants a lint, boundary or test gate in a repo with legacy code that would fail a strict rule.
- The user wants "never" rules for agents (push, production data, hooks) to become a guard hook.
- The user wants to know which prose rules are really enforced, or to shrink bloated instruction files.

## The pyramid

Invest from the top down. Each level beats the one below it.

1. **L1 Architecture:** types, API shape, module boundaries, language visibility, default-deny. The wrong state cannot be written.
2. **L2 Deterministic checks:** lint, types, tests, boundary rules, history guards, agent guard. Legacy hits are frozen in a baseline that can only shrink.
3. **L3 Verification:** runtime, contract, inventory, snapshot, property, stateful tests; formal methods only with a trigger.
4. **L4 Prose:** rules, skills, AGENTS.md, only for judgment, and each rule says why no check can exist.

Operating rule: when you correct an agent, make the correction a check (or remove the mistake class by design) instead of adding a prose line. Why it matters: agents copy whatever looks established, treat a small prose correction as an eternal hard rule, and write justifications into comments and markdown. A check cannot be argued with. Background: `references/pyramid-and-principles.md`.

## Mode router

Pick the mode from the user's words; with no argument, run `assess` first. Never bypass `assess` and `plan` on a repo you have not seen.

| Mode | User intent | Route to | Deliverable |
|---|---|---|---|
| `assess` | "what is enforced, what is only prose" | skill `trust-audit` | audit report in `.trust-pyramid/audit/` |
| `plan` | "plan the rollout" | `references/rollout-playbook.md` + `templates/plan-phased.md` | `.trust-pyramid/plan.md` and `ledger.md` |
| `gate` | "stop new violations, keep legacy" | skill `ratchet-gate` | kit installed, hooks and CI wired, proofs green |
| `convert` | "make this rule a check" | skill `codify-correction` + `references/decision-table.md` | check, frozen legacy, proof, one-line pointer |
| `verify` | "tests that lint cannot give" | skill `pyramid-verify` | contract, inventory, property or snapshot tests |
| `guard` | "agent must never do X" | skill `agent-guard` | rules file, tests, protected hooks |
| `shrink` | "CLAUDE.md is too long" | `references/prose-shrink.md` + `rule-table-check` of `trust-audit` | pointers plus judgment only, `## Rule table` |
| `burndown` | "pay down the baseline" | ask the owner to run `/ratchet-burndown` (manual-only skill) | measured slices, shrinking baseline |
| `operate` | "is every repo still protected" | skill `trust-coverage` | coverage report, trend, weekly loop |

## Procedure for the nine capabilities

Run in this order on a new repo. Each step ends with evidence you paste into `.trust-pyramid/ledger.md`. Full phase detail (entry, exit, evidence, owner gate, common failure): `references/rollout-playbook.md`.

1. **Orient (phase 0).** Run `mkdir -p .trust-pyramid && node ${CLAUDE_SKILL_DIR}/scripts/detect-stack.mjs --root . --json > .trust-pyramid/detect-stack.json` (it creates the folder the later phases use). It lists repos, languages, linters, hook mechanism and whether `core.hooksPath` is wired, plus `recommendedAdapters`. Agree one verify command (build plus tests) and run it: exit 0 is the baseline of truth. Name who owns the owner gates. Start the known-uncovered list.
2. **Assess (phase 1).** Invoke `trust-audit`. It reads every prose source and every existing check, then classifies each rule as enforced, partial, none or prose-by-design. Evidence: report path, rule count, owner-decision count. Spot-verify any surprising high-risk claim before it enters the report.
3. **Plan (phase 2).** Copy `templates/plan-phased.md` to `.trust-pyramid/plan.md` and `templates/ledger.md` to `.trust-pyramid/ledger.md`. One parent, one step per phase, x.y steps for more repos. Each step: measured Context, Task, falsifiable Done-when (`templates/step-issue.md`). The owner approves order and scope. Evidence: plan path.
4. **Gate (phase 3).** Invoke `ratchet-gate` on ONE repo first. It vendors the kit to `tools/trust-kit/`, writes `trust-kit.config.json` and freezes once with `ratchet --mode=update` (the default pattern rules, `text/no-em-dash` and `text/no-literal-account-id`, are examples: to add your own rule such as "never use print()" in any language, read `ratchet-gate/references/adapters.md` section `pattern`, and re-freeze only newly enabled rules), wires hooks, adds the CI job and runs `prove-gate.mjs`. Exit: every proof green, `git config core.hooksPath` checked (a committed hook nobody activated protects nothing), CI job runs with full history and also on push to the default branch. Evidence: proof table, CI link, the `debt:` line.
5. **Guard the agent (phase 4).** Invoke `agent-guard` for the "never" rules the audit listed, and protect the gate: hooks, settings, rules file, baseline, snapshot and vendored kit must not be editable by the agent. Exit: deny, near-miss and grant test per rule, spawn test green, residual holes documented. Owner decides hook protection and grant phrases.
6. **Share and cover (phase 5).** Vendor the same kit version into every other repo; run `trust-coverage`; list known-uncovered repos explicitly. Exit: coverage exits 0.
7. **Convert (phase 6).** For each rule, in waves, invoke `codify-correction` (it applies `references/decision-table.md`): highest level that works without false positives, legacy frozen, proof that the check fails on the real past mistake, prose replaced by a pointer. Evidence: proof output and the enabled-rule count per repo.
8. **Close holes and verify (phases 7 and 8).** Suppression comments counted as violations, config snapshot committed, baseline guard in CI, vendored hash verified; then `pyramid-verify` for contract, inventory, property and seed-matrix tests on the riskiest boundary. Each hole gets a test; each detector shows it can fail.
9. **Shrink prose, burn down, operate (phases 9 and 10).** Apply `references/prose-shrink.md`; ask the owner to run `/ratchet-burndown` in measured slices (the skill is manual-only, so the agent cannot invoke it); run `trust-coverage` weekly and `codify-correction` on every correction.

Single-correction fast path (the loop you will run most): user says "the agent did X again" -> `convert` mode: pin the rule in one sentence plus the real bad example, pick the level with the ten questions in `references/decision-table.md`, build the check, freeze legacy (fix instead when it has about 20 hits or fewer), show it failing on the bad example, replace the prose, add a row to the rule table.

## Mode notes

What to ask, what to refuse, and when to stop, per mode.

- **assess:** ask only for scope (which repos, which instruction files). Read-only: do not fix anything during the audit. Up to 3 or 4 auditors in parallel, split by area, each told to read the prose AND the checks before judging. Stop when every rule has a status and a source line.
- **plan:** the plan is a file, not a chat message, so it survives context clearing. If the repo has more than one lane (repos), write one lane per repo. Ask the owner to approve order and scope; do not start phase 3 on an unapproved plan.
- **gate:** one repo, one adapter, one linter version pinned. Refuse to install while the tree has uncommitted changes outside `.trust-pyramid/` (the audit, plan and ledger files from phases 0 to 2 do not count; if they are untracked, tell the user and let them decide whether to commit them), or on a branch with unmerged predecessor work. If the repo has no CI, add the preflight at the deploy boundary instead (see `ratchet-gate`). The first run of `update` freezes what exists; read the `debt:` line and record it.
- **convert:** one correction per run. If two readings of the rule are plausible, ask which one the owner meant. If the existing code violates the rule en masse, decide first (fix the document, or freeze the code) and never leave the contradiction. A check never designs a schema or a security trade-off: that goes through an owner gate.
- **verify:** pick the riskiest boundary first (money, auth, idempotency, cross-repo copies), not the easiest. Extract pure logic before property-testing it. Ship a negative control with every new detector.
- **guard:** write the rules from the audit's never-list, not from imagination. Every rule gets a message that names the allowed alternative. The guard is a speed bump for honest mistakes; real containment lives in permissions, roles and approval hashes, so say so when you present it.
- **shrink:** show before and after to the owner when the file is owner-owned. Replace, do not summarize: a rule that now has a check becomes one pointer line. Resolve contradictions before translating or trimming.
- **burndown:** build the slicing tooling before slicing. Order slices by churn times safe-fix share, not by size. Only the orchestrator runs `update`, after all workers of a slice finish.
- **operate:** run coverage after every kit sync. A raw baseline total misleads when rules widen; read the like-for-like trend. List known-uncovered repos every time.

Honest limits to state when you present results: baselines count per (file, rule), so moving a violation inside a file is free and swapping one for another of the same rule in the same file is free; `--no-verify` skips local hooks, so CI is the layer that cannot be skipped; the config snapshot makes loosening explicit and reviewable but cannot stop a human who runs `update` on purpose (CODEOWNERS on the snapshot and baseline is the hard gate); a name-pattern heuristic is not adversarial-proof, so pair it with architecture.

## Hard rules

1. Never raise a baseline count, hand-edit a baseline or snapshot, or hand-resolve a merge conflict in one. Regenerate with the kit's `update` after rebasing. Update can only shrink or freeze a newly enabled rule.
2. Never add a disable comment, an ignore entry or an excluded folder to go green. Fix the root cause the message names, or report it. Suppression comments are counted as violations on purpose.
3. No flags, no on/off toggles. A mechanism ships enabled because its config file exists. Config is data, never a boolean switch.
4. About 20 hits or fewer: fix them instead of freezing. More: freeze, then burn down in slices.
5. Owner gates are structured: database schema, security trade-offs, irreversible or destructive actions, secret rotation, visual or product conflicts. The agent proposes, the human decides in the current conversation. Headless agents, subagents and background runs return the full proposal as "blocked: needs owner <gate>" and never decide.
6. The author never approves its own work. After the deterministic checks pass, run the `pyramid-reviewer` agent once on the diff (one lens per run). A round with no relevant findings ends the rounds.
7. Evidence before claims: build, tests and the gate's own proofs must have run and been read. A skipped test, an empty test, a placeholder marker or an unimplemented branch is a blocker, not evidence. Say what was not run.
8. A check that matches nothing passes forever: every detector proves it can fail (deliberate violation, mutation of the rule body, zero-match is an error).
9. A gate the agent can edit is not a gate. Protect the baseline, snapshot, config, hooks, settings and vendored kit, and re-verify the vendored copy against its source from one central place.
10. Stale prose is a bug. When a check lands, replace the prose with a pointer; when code changes a rule, fix or delete the sentence in the same change.
11. When the user has asked you to ship, done means merged to the default branch, not "committed, push pending"; otherwise report the work as uncommitted and say what remains. Heavy suites run serially and alone.
12. Never push, commit, create branches or install packages unless the user asked. Subagents get a closed prompt built from `templates/worker-prompt.md`.

## Evidence checklist

Before saying a phase is done, have these in the ledger:

- [ ] Verify command and exit code (`0`), plus counts (tests run, suites).
- [ ] For a gate: `prove-gate` table, hook wiring check output, CI run link, `debt:` line.
- [ ] For a rule: the real bad example failing the check with rule id and fix message, then deleted; mutation proof that the rule body matters.
- [ ] For a baseline: the measured count equals the baseline, and a hand-raise fails the baseline guard.
- [ ] For a guard: deny, near-miss and grant case per rule, and the spawn test.
- [ ] For prose: before and after line counts, `rule-table-check` output.
- [ ] Reviewer pass on the diff after the deterministic checks, findings fixed.
- [ ] A list of what was NOT verified and why.

## Where things are

In a target repo (all committed):

| Thing | Path |
|---|---|
| State directory | `.trust-pyramid/` (`config.json`, `agent-guard.rules.json`, `plan.md`, `ledger.md`, `audit/`, `inventories/`, `contracts/`) |
| Project config | `.trust-pyramid/config.json` (`verifyCommand`, `stopGate`, `kitDir`, `languages`, `baseRef`) |
| Vendored kit | `tools/trust-kit/` (never hand-edited; `VERSION.json` holds version and hash) |
| Kit config and baseline | `trust-kit.config.json` and `trust-baseline.json`, one pair per adapter (`trust-kit.<name>.config.json`, `trust-baseline.<name>.json`) |
| Other layout | a repo may already run the lint-kit instead (`lint-kit.config.json`, `lint-kit.<name>.json`, `tools/lint-kit/`, `lint-baseline*.json`; commands `npm run lint`, `npm run lint:update`). Both layouts are supported; never install the second one. Detection and command map: `ratchet-gate/references/layouts.md` |
| Rules doc | `docs/trust-rules.md`, generated from the rule catalogs (`trust-rules.catalog.json`); never hand-edited (`ratchet-gate/references/rules-doc.md`) |
| Config snapshot | `config-snapshot.<name>.json` |
| Rule table | a `## Rule table` section in CLAUDE.md or AGENTS.md |

In this skill:

| File | Read when |
|---|---|
| `references/pyramid-and-principles.md` | first use, or to justify the approach to a stakeholder |
| `references/rollout-playbook.md` | planning or running any phase (entry, exit, evidence, commands) |
| `references/prose-shrink.md` | trimming CLAUDE.md or AGENTS.md, finding contradictions |
| the `worked-example` file in `references/` | you want a real end-to-end rollout with numbers |
| `references/decision-table.md` | choosing the level for a rule (ten questions, 40 examples) |
| `references/rule-pattern-catalog.md` | looking for the detection of a known rule family per language |
| `references/ecosystem-matrix.md` | choosing linters, boundary tools and property tools per language |
| `references/pitfalls.md` | before closing a phase, to check known holes and bugs |
| `templates/` | `rule-table.md`, `step-issue.md`, `ledger.md`, `plan-phased.md`, `worker-prompt.md`, `claude-md-pointer-section.md` |
| `scripts/detect-stack.mjs` | phase 0, and whenever the repo set changes (`--help` for flags) |

Sibling skills: `trust-audit`, `ratchet-gate`, `codify-correction`, `pyramid-verify`, `agent-guard`, `ratchet-burndown`, `trust-coverage`. The separate reviewer is the `pyramid-reviewer` agent.

## Multi-repo and Windows notes

- Several repos side by side: run `detect-stack.mjs` from the parent folder, gate one repo first, then vendor the same kit version into the others and let `trust-coverage` prove it. Never start a phase on a branch whose predecessor is "committed, push pending".
- If other agents or sessions edit the same folder, work in an isolated per-task checkout and merge fast-forward only; never revert changes that are not yours.
- Scripts are Node 20+ with no dependencies and no shell shims: on Windows use `node file.mjs`, never a `.cmd` shim, and expect LF-normalized hashes.
- No-npm repos (infrastructure, Go, Python) install hooks through `git config core.hooksPath .githooks`; check it, do not assume it.
