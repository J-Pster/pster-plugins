---
name: ratchet-gate
description: Install a shrink-only ratchet lint gate freezing legacy violations, wiring hooks and CI, and proving blocks on new code.
disable-model-invocation: true
user-invocable: false
---

# Ratchet gate

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

A new strict rule cannot be switched on in a legacy repo: thousands of hits would fail on day one, so the rule stays in prose and agents ignore it. The ratchet makes the rule an **error immediately** and freezes today's hits in a baseline that can only shrink. New code must pass; old code is paid down over time. Roughly half of this skill exists to stop an agent from editing the gate it is judged by.

## When to use

- A rule fails on today's code, so it cannot be enabled as a plain error.
- An agent (or a hurried human) could make the check pass by editing the check: raising a count, switching a rule off, adding a disable comment, excluding a folder.
- You are adding the gate to a repo that has no lint hook or CI check at all.

Not for a rule with about 20 hits or fewer: fix those, do not freeze them. Not for judgment calls (prose stays prose).

## Concepts in 12 lines

1. **Adapter**: wraps a tool (pattern scanner, eslint, oxlint, sarif-emitting tools, depcruise, stylelint) and returns `(file, rule)` diagnostics plus the COMPLETE list of enabled rules.
2. **Baseline** (`trust-baseline*.json`): `{enabledRules, violations: {file: {rule: count}}, frozenScopes}`. Counts, not line numbers, so unrelated edits never churn it.
3. **Ratchet** (`ratchet.mjs`): more hits than the baseline allows is a regression and fails; fewer must be written back (auto-shrink on commit).
4. **Pseudo-rules**: `parse-error`, `disable-directive`, `unused-disable-directive`. Every suppression comment is itself a counted violation, so adding one is a regression.
5. **Guard** (`guard-baseline.mjs`): checks the baseline's history against a base (no count grows, no rule leaves, no catch-all scope).
6. **Config snapshot** (`config-snapshot.mjs`): the effective tool config in canonical JSON; loosening it fails.
7. **Vendoring**: the kit is copied into the repo as `tools/trust-kit/`, hash-verified by `verify-vendor.mjs`.
8. **Exit codes**: 0 pass, 1 policy failure, 2 setup or tool error (a crashed tool is never "clean").

Read `references/ratchet-algorithm.md` for the exact semantics and a numeric walk-through.

## Two gate layouts

The plugin supports two layouts and detects the one a repo uses with `scripts/layout.mjs` (`detectLayout`):
**trust-kit** (this skill's own: `trust-kit*.config.json`, `tools/trust-kit/`, `trust-baseline*.json`) and **lint-kit**
(the gate: `lint-kit*.json`, `tools/lint-kit/`, `lint-baseline*.json`). Never install a second gate: on a
lint-kit repo `install.mjs` reports the existing gate and stops with exit 1; a repo with files of both layouts is an
error (exit 2). On a lint-kit repo the commands are `npm run lint`, `npm run lint:update`, the kit repo's own
`coverage.mjs` and `tools/lint-kit/src/rules-doc.mjs`. The full command map: `references/layouts.md`.

## Rules doc

Every enabled rule needs a catalog entry (kit catalog for pseudo-rules and template rules, `trust-rules.catalog.json`
for the repo's own linter rules). `docs/trust-rules.md` is generated from them: `ratchet --mode=update` rewrites it,
`check`, `pre-push` and `pre-commit` fail when it is stale or an enabled rule has no entry. Format and precedence:
`references/rules-doc.md`.

## Procedure

Work inside the target repo (in a multi-repo project, once per repo). Keep a ledger entry per step in `.trust-pyramid/ledger.md`.

1. **Have the stack facts.** Run the orchestrator's `detect-stack.mjs` (skill `trust-pyramid`) and read `recommendedAdapters` and `recommendedHookMechanism`. Without it, list languages, linters, package manager, CI and existing hooks by hand.
2. **Choose adapters, one config and one baseline each.** Tools have different rule namespaces, speeds and upgrade cycles, so each gets its own `trust-kit.<name>.config.json` and `trust-baseline.<name>.json`. A repo with a linter, a stylelint and a text scan runs three gates. Details: `references/adapters.md`.
3. **Dry run, then install.**
   `node ${CLAUDE_SKILL_DIR}/scripts/install.mjs --repo . --adapter pattern --dry-run`
   Review the printed plan, then rerun without `--dry-run`. It copies the kit to `tools/trust-kit/` (without tests), writes configs from the templates, `VERSION.json`, `.trust-pyramid/config.json` and a ledger stub, wires hooks and CI (`--ci auto` wires CI only when a platform is detected: pass `--ci github` or `--ci gitlab` when no CI config exists yet, and confirm the plan lists the workflow file), and freezes with `ratchet --mode=update`. It never edits global settings and never installs packages. Exit 0 and a printed "next steps" list is the evidence. Exit 2 with `INCOMPLETE` (an adapter marked `needs-input`, for example `sarif` without `.trust-rules.sarif.json`) means stop: write the missing input (for the manifest, `references/adapters.md`, section "Writing the sarif manifest", has a worked example per tool), rerun the installer, and do not continue until it exits 0. The installer already ran `update` once for every adapter it configured; step 4 is for rules enabled later.
4. **Enable rules as errors, then freeze.** Turn the rule on in the tool's own config (every rule is an error: there is no warning tier, a warning is prose). Count the hits first: `node tools/trust-kit/ratchet.mjs --mode=check --config=trust-kit.<adapter>.config.json` lists every hit of the new rule and writes nothing. About 20 or fewer: fix them. Otherwise:
   `node tools/trust-kit/ratchet.mjs --mode=update --config=trust-kit.<adapter>.config.json`
   (`<adapter>` is the name the installer used, for example `trust-kit.pattern.config.json`.) When the user asked for commits, commit the baseline, the config snapshot and the rule change in ONE commit (the guard needs the config diff next to a newly enabled rule); otherwise leave them staged and say so. The command prints a `debt:` line: paste it in the ledger.
5. **Wire hooks and CI.** Order in the pre-commit hook: `guard-baseline` BEFORE `ratchet --mode=pre-commit` (the ratchet re-stages the baseline). Pre-push runs `verify-vendor` and the whole-repo ratchet. CI runs a job named exactly `Lint` with `fetch-depth: 0`, triggers on push to the main branch as well as on pull requests, and runs vendor verify, guard-baseline in `ci` mode with the base sha, rule tests and `ratchet --mode=check`. Check activation (`git config core.hooksPath`), never assume it. The CI job sets up node only: when a gate runs an external tool (ruff, golangci-lint, ...), add a step that installs it to the workflow, or `ratchet --mode=check` exits 2 on every pull request. Without an `origin` remote the pre-push guard cannot see a hand-raised baseline on the main branch (the installer prints a note); CI is then the only check that does. Details: `references/wiring-hooks-ci.md`.
6. **Protect the gate.** Copy `templates/CODEOWNERS.snippet` (baselines, snapshots, kit dir, hooks, `.trust-pyramid/`), enable the `protect-gate` rule of the `agent-guard` skill, and optionally add `permissions.deny` Edit entries for hook and settings files. Mark `Lint` a required status check in the platform settings: that is the one step no script can verify.
7. **Prove it.** `node ${CLAUDE_SKILL_DIR}/scripts/prove-gate.mjs --repo .` runs deliberate violations against a temp copy and checks the exit codes (list: `references/proofs-checklist.md`). Paste its table in the ledger. A gate that was never shown to fail is not a gate.
8. **Record** the step in `.trust-pyramid/ledger.md`: adapter, config file, baseline path, debt line, proof output, commit sha.
9. **Hand over** to `trust-coverage` (is every repo wired, is the vendored copy intact) and, later, `ratchet-burndown`.

## Hard rules

- Never raise a baseline count, never hand-edit a baseline, never resolve a baseline merge conflict by hand: rebase, then regenerate with `update` and review the diff.
- Never add a disable comment, an ignore entry, an `overrides` entry or an excluded folder to make a check pass. Fix the root cause the message names.
- Never use a catch-all `frozenScopes` entry (`""`, `.`, `*`, `**`, `**/*`). A new scope or a newly enabled rule needs a lint config change in the same diff.
- Never edit `tools/trust-kit/` by hand; change the source skill and run `sync.mjs`.
- No on/off flags. The gate is active because its config exists.
- Every rule message must say what to write instead; hints come from the config (`fixCommand`, `updateCommand`), never hardcoded to one package manager.
- Fix, do not freeze, a rule with about 20 hits or fewer. Freeze only what cannot be fixed in the same change.
- A tool failure (crash, missing manifest, unparsable output, unknown rule) exits 2. Never treat an empty result as clean.
- The author of a gate change does not approve it: run the `pyramid-reviewer` agent with the `gate-bypass` lens after the deterministic checks pass.

## Scripts

All commands run from the target repo root. Kit scripts live in `tools/trust-kit/` after install; their source is `${CLAUDE_SKILL_DIR}/scripts/kit/`.

| Script | Command | Purpose | Exit evidence |
|---|---|---|---|
| `install.mjs` | `node ${CLAUDE_SKILL_DIR}/scripts/install.mjs --repo . [--adapter a]... [--hooks auto\|husky\|githooks\|pre-commit\|lefthook\|none] [--ci auto\|github\|gitlab\|none] [--roots a,b] [--dry-run] [--json]` | Idempotent installer | 0 and a next-steps list |
| `prove-gate.mjs` | `node ${CLAUDE_SKILL_DIR}/scripts/prove-gate.mjs --repo . [--config f] [--json]` | Deliberate-violation proofs on a temp copy | table, 0 only if every proof holds |
| `ratchet.mjs` | `node tools/trust-kit/ratchet.mjs --mode=check\|pre-push\|pre-commit\|update [--config=f] [--freeze-scope=p]` | The gate | 0 pass, 1 regression or stale, 2 tool error |
| `guard-baseline.mjs` | `node tools/trust-kit/guard-baseline.mjs --mode=pre-commit\|ci [--base=sha] [--config=f]` | Baseline history guard | 0 pass, 1 invariant broken, 2 unknown base |
| `config-snapshot.mjs` | run by `ratchet.mjs`; `node tools/trust-kit/config-snapshot.mjs --help` for direct use | Effective-config snapshot compare | 1 on loosening |
| `commit-msg-guard.mjs` | `node tools/trust-kit/commit-msg-guard.mjs "$1"` (commit-msg hook) | Rejects AI attribution trailers, optional subject format | 1 on a bad message |
| `rules-doc.mjs` | `node tools/trust-kit/rules-doc.mjs --write\|--check` | Generates or verifies `docs/trust-rules.md` from the rule catalogs | 1 stale, missing or an enabled rule without an entry; 2 bad catalog |
| `layout.mjs` | `import { detectLayout } from '${CLAUDE_SKILL_DIR}/scripts/layout.mjs'` | Which gate layout a repo uses, its configs, baselines, kit dir, version and commands | throws LayoutError (2) on both layouts or a malformed marker |
| `verify-vendor.mjs` | `node tools/trust-kit/verify-vendor.mjs` | Vendored kit equals its `VERSION.json` hash | 1 on mismatch |
| `sync.mjs` | `node ${CLAUDE_SKILL_DIR}/scripts/kit/sync.mjs --repo . [--to tag]` | Replace the vendored kit from a source version | 0 and a new `VERSION.json` |
| `format-check.mjs` | `node tools/trust-kit/format-check.mjs [--base=sha]` | Optional formatter on changed files (refuses partial staging) | 1 on unformatted files |

The table lists the common flags only. Run `<script> --help` for the full list (for example `prove-gate --fixture --kit`, `install --source --detect-json`, `sync --source --dest`, `guard-baseline --config`).

## Failure messages you will see

- `regression: <file> <rule> found N, allowed M` followed by EVERY diagnostic of that pair: fix the root cause each line names; counts have no identity, so all of them are listed.
- `improvement not written to the baseline` (check mode): the code got better; run `update`, commit the shrunk baseline.
- `LOOSENED <entry>` printed by `update`: the config snapshot got weaker; that must be an explicit, reviewed decision.
- `refusing partially staged file`: stage the whole file or stash the unstaged part; the hook lints the disk, not the index.
- Exit 2 with a message naming a tool or file: fix the setup; never rerun hoping it turns green.

## Where to read more

| File | Read when |
|---|---|
| `references/ratchet-algorithm.md` | you need exact mode semantics, holes in the counting model, or the merge-conflict policy |
| `references/bypass-holes.md` | you review a gate, or an agent found a way around one |
| `references/adapters.md` | choosing or writing an adapter, mapping a language's tool to `sarif` |
| `references/wiring-hooks-ci.md` | wiring husky, `.githooks`, pre-commit or lefthook, the CI `Lint` job, or a deploy preflight |
| `references/vendoring.md` | updating the vendored kit, version skew, tamper detection |
| `references/tooling-gotchas.md` | something fails only on Windows, in CI, or after a linter upgrade |
| `references/proofs-checklist.md` | you must prove the gate fails when it should |
| `references/layouts.md` | the repo uses the lint-kit layout, or you need the command for either layout |
| `references/rules-doc.md` | writing catalog entries, or `docs/trust-rules.md` is stale or incomplete |

Templates (placeholders like `{{TEST_COMMAND}}` are substituted by the installer or by hand): `templates/trust-kit.config.json`, `templates/trust-kit.pattern.config.json`, `templates/trust-kit.eslint.config.json`, `templates/trust-kit.sarif.config.json`, hook files under `templates/husky/` and `templates/githooks/`, `templates/pre-commit-config.yaml`, `templates/lefthook.yml`, `templates/github-actions-lint.yml`, `templates/gitlab-ci-lint.yml`, `templates/run.sh`, `templates/preflight.sh`, `templates/husky-prepare-snippet.md`, `templates/CODEOWNERS.snippet`, `templates/trust-config.json`.

## Done when

- A deliberate new violation fails the gate (exit 1) both staged and whole-repo, and the failure text names the fix.
- The baseline equals the measured count and cannot grow: a hand-raised count fails `guard-baseline`.
- `prove-gate.mjs` passes on the repo and its output is in the ledger.
- Hooks are verified active and CI runs the `Lint` job; the required-status setting is recorded as a manual follow-up if the platform is not reachable.
- The `pyramid-reviewer` agent found no relevant gate-bypass finding on the final diff.
