# AI Trust Pyramid

A Claude Code plugin that makes AI coding agents trustworthy in any repository, in any language, one repo or many. It turns the rules you keep repeating in prose (`CLAUDE.md`, `AGENTS.md`, review comments) into architecture, deterministic checks, verification and guard hooks, with legacy violations frozen in a baseline that can only shrink.

It is not an LLM judge, not a sandbox, and not a replacement for your linters: it wraps them. No hosted service, no network at check time, no runtime dependencies (Node 20+ built-ins only).

## What it is

Nine capabilities, each a skill or a script you can run without the others:

1. audit your prose rules against what is actually enforced;
2. write a phased plan;
3. install a gate with a shrink-only ratchet baseline;
4. convert rules into checks, level by level;
5. add verification (contract, inventory, snapshot, property, runtime, optionally formal);
6. add an agent-guard hook for the "never" rules;
7. shrink the prose you no longer need;
8. burn legacy debt down;
9. keep it all working (coverage report, codify-the-correction loop).

## The pyramid in 8 lines

1. **L1 Architecture**: types, API design, module boundaries, language-level visibility. Make the mistake impossible to write.
2. **L2 Deterministic checks**: lint, types, tests, boundary rules, history guards, the agent guard. Legacy frozen in a baseline that only shrinks.
3. **L3 Verification**: runtime, contract, inventory, snapshot, property, stateful, formal. What lint cannot see.
4. **L4 Prose**: rules, skills, `AGENTS.md`. Only for judgment.
5. Invest from the top down: a mistake class removed by design needs no check, no test, no prose.
6. The operating rule: when you correct an agent, make the correction a deterministic check, or remove the mistake class by design, instead of adding a prose line.
7. Every check says what to write instead, because agents copy the fix literally.
8. A gate the agent can edit is not a gate: the plugin protects its own gate.

## Why it works

The approach is taken from the talk "All Code Is Slop (Except Mine)" by Lauren Tan (AI Engineer). Numbers below are as reported there or measured in the rollout described under Origin; check them against your own repos before quoting them.

- Prose is a user message with no compliance guarantee; agents copy the weeds they find in the garden. Lint messages that tell the root-cause fix, banned escape hatches (comments and markdown are where agents write justifications) and architecture enforced by directory structure are what the talk credits for trusting agent output. Reported scale (speaker's team): about 11,000 PRs in a month with a revert rate around 0.5 percent, and 227 contributors in October. The talk also quotes an engineer's tweet saying about 70 percent of her daily tokens go into verification rather than generation.
- The ratchet idea (freeze legacy, fail only new violations) is what makes "every rule is an error on day one" affordable in a legacy codebase. In the rollout described under Origin, thirteen repositories were covered, thousands of legacy hits were frozen, and zero new ones were added afterwards.
- Foundations before automation: do not automate a slop loop. Get the gate, the verification and the guard in place first, then give agents more autonomy.

## Install

Local marketplace (works offline):

```text
/plugin marketplace add I:/Repos/ai-trust-pyramid
/plugin install ai-trust-pyramid@trust-pyramid-marketplace
```

From the shell:

```sh
claude plugin marketplace add I:/Repos/ai-trust-pyramid
claude plugin install ai-trust-pyramid@trust-pyramid-marketplace
```

Validate the plugin itself (CI does this): `claude plugin validate . --strict`. Skills are namespaced: `/ai-trust-pyramid:<skill>`.

Enabling the plugin in a project that never ran the installer changes nothing: the hooks are inert until the project creates their config (see Hooks below).

## Quick start

Three prompts, in order:

1. `assess this repo with the trust pyramid` : read-only audit; you get a table of rules, status and the best level for each, plus owner decisions.
2. `install the gate` : picks adapters, vendors the kit, freezes today's violations, wires hooks and CI, and proves the gate fails when it should.
3. `codify this correction: <what you just told the agent>` : turns the correction into a check at the highest level that works, proves it fails on the real mistake, and replaces the prose line with a pointer.

## The 8 skills

| Skill | Mode | Use it when |
|---|---|---|
| `trust-pyramid` | orchestrator (assess, plan, gate, convert, verify, guard, shrink, burndown, operate) | you want the whole program, or you do not know where to start |
| `trust-audit` | assess | you need to know which rules are enforced and which are only prose |
| `ratchet-gate` | gate | a new strict rule fails on legacy code, or agents can edit the check |
| `codify-correction` | convert | you just corrected an agent, or the same mistake keeps coming back |
| `pyramid-verify` | verify | lint cannot express it: contracts between two sources, inventories, property tests, runtime checks |
| `agent-guard` | guard | a "never do X" rule is about an observable tool call (command, path, tool name) |
| `ratchet-burndown` | burndown | the baseline is frozen and you want to shrink it safely (manual invocation only) |
| `trust-coverage` | operate | after every install or sync, weekly, before a release |

One reviewer agent ships with it: `pyramid-reviewer` (read-only, one lens per run: correctness, gate bypass, false positives and negatives, contract and types, tests and proof). The author of a change never approves it.

## What lands in your repo

```text
.trust-pyramid/
  config.json                   verifyCommand, stopGate, kitDir, languages, baseRef
  agent-guard.rules.json        only if you adopt the guard
  plan.md  ledger.md            the phased plan and the evidence ledger
  audit/  inventories/  contracts/
tools/trust-kit/                vendored copy of the kit, never hand-edited
  VERSION.json                  version, source id, sha256 of the copy
trust-kit.config.json           one config per adapter (trust-kit.<name>.config.json)
trust-baseline.json             one baseline per config; counts per (file, rule), only shrinks
config-snapshot.<name>.json     effective tool config, loosening fails
.trust-rules.<name>.json        rule manifest for tools that cannot list their rules
scripts/lint/run.sh             one implementation shared by hooks and by hand
```

`docs/trust-rules.md` and `trust-rules.catalog.json` also land in the repo: the doc is generated from the rule catalogs (what each enabled rule flags and why it exists) and the gate fails when it is stale.

A section headed `## Rule table` in `CLAUDE.md` or `AGENTS.md` maps each prose rule to its enforcement.

### Two gate layouts

The plugin works on two layouts and detects which one a repo uses: `trust-kit` (above) and `lint-kit` (the gate: `lint-kit.config.json`, `tools/lint-kit/`, `lint-baseline*.json`, commands `npm run lint` and `npm run lint:update`). The installer never adds a second gate to a repo that already has one, and a repo with files of both layouts is an error. See `skills/ratchet-gate/references/layouts.md`.

## Hooks are inert until configured

Two hooks ship with the plugin (`hooks/hooks.json`). Both exit 0 silently unless the project opted in:

| Hook | Opt-in | Effect |
|---|---|---|
| `PreToolUse` agent guard | `.trust-pyramid/agent-guard.rules.json` exists | denies tool calls that match a rule, with an actionable reason; an unparsable rules file denies |
| `Stop` stop gate | `stopGate.command` in `.trust-pyramid/config.json` | runs your verify command when the tree or HEAD changed and sends the agent back to work on failure (a one-shot nudge, CI is the real gate; the command is trusted repo config) |

To turn one off, delete its config. There are no flags. Details: `hooks/README.md`.

The rules file and `.trust-pyramid/` are the off switch: anyone who can edit them (including `failMode: open` in the rules file, and a directory-level `rm -rf .trust-pyramid` that the `protect-gate` pack rule does not catch) weakens the guard. Protect them with CODEOWNERS and branch protection.

## Support matrix

| Ecosystem | Pattern scan | Lint adapter | Architecture rules | Property tests | Notes |
|---|---|---|---|---|---|
| TypeScript / JavaScript | yes | eslint, oxlint | dependency-cruiser | fast-check | best covered; most adapters exercised |
| CSS / SCSS | yes | stylelint | n/a | n/a | explicit root config required |
| Python | yes | ruff through `sarif` | import-linter (unverified in practice) | hypothesis | |
| Go | yes | golangci-lint through `sarif` | go-arch-lint (unverified in practice) | rapid | |
| Java / Kotlin | yes | detekt, checkstyle through `sarif` | ArchUnit (unverified in practice) | jqwik | |
| Ruby, C#, Rust | yes | rubocop, Roslyn, clippy through `sarif` | language-level visibility | proptest (Rust) | `sarif` mappings not run end to end here |
| Infrastructure as code | yes | tflint, trivy through `sarif` plus a rules manifest | n/a | n/a | neither tool can list its rules |
| Any language | yes | none needed | n/a | n/a | the `pattern` adapter is the floor |

"Unverified in practice" means the mapping is documented from the tool's own docs but was not exercised end to end; see `skills/trust-pyramid/references/ecosystem-matrix.md` for the labeled list and re-check before relying on it.

## Safety model

What each layer does, and what it does not stop.

| Layer | Stops | Does NOT stop |
|---|---|---|
| Ratchet | new violations, stale baselines | swapping one violation for another of the same rule in the same file; moving a violation inside a file |
| Guard-baseline | raised counts, removed rules, moved counts, catch-all scopes, deleted baselines | a legitimate-looking config edit made together with a baseline change |
| Config snapshot | silent narrowing of the tool config | a human who runs `update` after loosening (it makes the loosening explicit in the diff; add the file to CODEOWNERS for a hard gate) |
| Vendored hash | accidental or lazy edits of the kit | a deliberate edit that also rewrites `VERSION.json` (the self-attested copy); the coverage report recomputes from the source |
| Agent guard | honest mistakes: wrong commands, wrong paths, forged grants | `eval`, `bash -c`, variable indirection, a script that runs the tool inside, aliases, `--no-verify`, `failMode: open` in the rules file, directory-level `rm -rf .trust-pyramid` |
| Hooks | the common path | `--no-verify`; CI is the backstop |

NOT detected, on purpose and honestly:

- override entries that switch a rule off for some files, depcruise path narrowing and a shrunk `extensions` list are visible only as a config diff in review;
- the required-status-check setting is a platform setting that no script can verify;
- the agent guard is a speed bump for mistakes, not containment. Real containment lives below it: IAM, read-only database roles, approval-hash wrappers, branch protection;
- a rule you never wrote is not enforced: the audit lists what exists, not what is missing from your imagination.

## Use without Claude Code

The kit is plain Node ESM plus shell templates. Copy `skills/ratchet-gate/scripts/kit/` into a repo as `tools/trust-kit/`, copy the configs and hook templates from `skills/ratchet-gate/templates/`, and follow each `SKILL.md` as documentation. `node tools/export-portable.mjs` emits per-skill folders with the frontmatter reduced to the keys that claude.ai uploads accept. Cursor, Codex or a human can run the same scripts.

## Develop

```sh
npm test               # node --test over tools, hooks and skills
npm run validate       # plugin self-lint: frontmatter, links, size, dashes, names, imports
npm run validate:plugin   # claude plugin validate . --strict (needs the CLI)
```

Rules for contributors are in `AGENTS.md`. To add an adapter, implement the contract in `skills/ratchet-gate/references/adapters.md` (`analyze` returns the complete `enabledRules`, any failure exits 2), add a recorded-fixture test, and document it. A rule pack for the agent guard is data plus deny, near-miss and grant tests.

## Origin and credits

- The method comes from the talk "All Code Is Slop (Except Mine)" by Lauren Tan, given at AI Engineer. The `/correct` idea (a correction becomes a check) is from the pstack workflow described around that talk.
- The kit generalizes a real rollout, ticket ABC-2215 at BidChex: a shared lint gate with a shrink-only baseline, a history guard, config snapshots, a vendored and hash-verified kit, a commit-message guard, an agent-guard hook with a grant system, contract and inventory tests, and a coverage report across thirteen repositories. BidChex appears only in this section and in clearly labeled origin notes of the reference files.
- Released under the MIT license.
