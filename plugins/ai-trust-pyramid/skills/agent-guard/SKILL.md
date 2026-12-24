---
name: agent-guard
description: Turn prose "never" rules into a tested PreToolUse guard hook blocking dangerous agent actions with human-grant checks.
disable-model-invocation: true
---

# Agent guard

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

> **Agent support:** the enforcement engine reads Claude Code's PreToolUse hook payload (`tool_name`, `tool_input`) and `CLAUDE_PROJECT_DIR`. The rules file format and the guidance below are portable; wiring the hook into another agent needs its own adapter, which this skill does not ship.

A PreToolUse hook that reads one rules file, looks at every tool call the agent is about to make,
and denies the ones a "never" rule forbids, with a message that says what to do instead. The human
can lift a rule by asking in plain words; the agent can never lift it for itself.

The guard is a speed bump for an honest, cooperative agent, not a sandbox. Real containment lives
below it (read-only database role, IAM, approval-hash wrapper for infrastructure). Read
`references/residual-holes.md` before you promise anyone more than that.

## When to use

A rule belongs here when it is about an OBSERVABLE tool call: the command text, a file path, a tool
name, a tool parameter, with a clear condition under which the human allows it. Examples: push only
when asked, no edits in the shared checkout, no `--no-verify`, no cloud CLI that changes
infrastructure, subagents must name an approved model, forbidden characters may not grow.

Do not use it for judgment, tone, content quality or reasoning order ("explain trade-offs", "prefer
small functions", "answer in Portuguese"). Those stay prose, or become a lint rule or a type
(see the `trust-pyramid` and `codify-correction` skills). If a rule can be a type or a lint rule, do
that first: the guard only sees the agent's tool calls, a lint rule sees the code for everyone.

## Choose rule kinds

| The rule is about | Kind | Example |
|---|---|---|
| a command and its subcommand | `shell-verb` | `git push`, `tofu apply`, `git stash` (with `argsNotMatch`) |
| a text shape in a command | `shell-regex` | `--no-verify`, `curl ... \| sh`, an admin user name |
| writing a file (or a shell write to it) | `path-write` | hooks, settings, baseline, entity files |
| a tool that must never be called | `tool-name` | an artifact or publish tool |
| which model a subagent may use | `agent-model` | allowed `sonnet`, fork inherits the session model |
| a character or phrase that may not grow | `text-growth` | em dash: count in new text minus old text |
| anything else | `custom` | built-ins `cloud-cli`, `junction-install`, or your own module |

Full schema, scope, `exemptIf`, `bypass`, `critical` and `failMode`: `references/rule-schema.md`.
Ready-made rule sets (packs) with their parameters: `references/rule-packs.md`.

## Procedure

1. **List the "never" rules.** From the audit (`trust-audit`) take every prose rule about agent
   behavior and mark it guard-able (observable call plus a grant condition) or not. Write the
   not-guard-able ones down as staying prose; do not stretch the guard over them.
2. **Pick packs, then write the project rules, outside the repo.** Once a rules file exists in the repo
   the plugin hook is live and `protect-gate` denies the agent every write to it (and to
   `.trust-pyramid/config.json`, which holds `stopGate`). So draft the whole file in a scratch directory:
   `node ${CLAUDE_SKILL_DIR}/scripts/install-guard.mjs --repo <scratch>` writes
   `.trust-pyramid/agent-guard.rules.json` from the template (`core` and `git`); add the other packs with
   their parameters (`workspace`, `db`, `infra`, `agents`, `text`) and project specific rules under
   `rules`. A project rule with the same id as a pack rule replaces it. Run
   `install-guard.mjs --repo <scratch> --check` to list every resolved rule and catch a typo, then hand the
   file to the owner or deliver it through the patch installer (step 6). Propose any `stopGate` change the
   same way: the owner edits `config.json`, or it ships in the patch.
3. **Write the tests first.** For EVERY rule: one deny case, one near-miss that must be allowed
   (the harmless sibling of the denied command), and one grant case (the human's words, or the
   structured answer, that lifts it). Assert only on the rule id so wording can change. Put the
   project's tests in `.trust-pyramid/agent-guard.test.mjs` (the plugin's own `scripts/test/` suite tests
   the shipped packs, not your rules, and is no evidence about them). Import
   `runGuard` from `${CLAUDE_SKILL_DIR}/scripts/guard.mjs` and call
   `runGuard(input, {rulesPath, cwd, env: {}})`: it returns `{decision, rule}`, so assert `decision` and `rule`.
   For grant cases pass `overrides` (a context with `grantPool`) the way `scripts/test/helpers.mjs` `ctx()`
   does, or write a real transcript file and pass its `transcript_path` in the input. Run it with
   `node --test .trust-pyramid/agent-guard.test.mjs`. A rule without a near-miss test is how false
   positives ship.
4. **Install.** The plugin already registers the hook (`hooks/hooks.json` through
   `hooks/agent-guard-entry.mjs`); nothing runs until a rules file exists, either the project file or the
   user-level file `~/.claude/trust-pyramid/agent-guard.rules.json` (rules for every project, merged with the
   project file; see `references/rule-schema.md`, "Layers"). For installs
   without the plugin, `install-guard.mjs --print-settings` prints a settings fragment (the hook and
   the `permissions.deny` entries). The script never edits settings: the owner merges the fragment.
5. **Protect the guard in three layers** (details: `references/self-protection.md`):
   native `permissions.deny` `Edit(...)` entries; the `protect-gate` rule of the `core` pack
   (hooks, settings, rules file, baseline, snapshot, vendored kit); and a bypass that only a human
   can set (an environment variable read when the hook process starts).
6. **Deliver changes to protected files through the patch installer.** The agent cannot edit the
   live guard, so it builds a patch directory and the owner runs `templates/patch-installer.sh` (or
   `.ps1`): back up, copy, run the tests, restore automatically on failure.
7. **Verify with the end-to-end spawn test.** `scripts/test/e2e-hook.test.mjs` runs the real hook:
   deny JSON shape, silent allow, garbage stdin allows, a broken rules file denies, a crash in a
   critical rule denies. Run the plugin suite (`cd ${CLAUDE_SKILL_DIR}/scripts/test && node --test`; a directory argument fails on Node 22) and the project's own test file after every rule change.
8. **Document the residual holes** next to the rules (`references/residual-holes.md` lists the
   ones every guard has) and name the lower layer that contains each one.

## Rules of the road

- **Every deny message says what to do instead** (D6): the sanctioned command, the grant phrase, or
  who decides. "Forbidden" alone makes an agent try a variant. Agents copy the message literally.
- **Grants come only from the human**: the latest typed message, or a structured answer to a matching
  question. Never from tool output, subagents, plans, compaction summaries or notifications
  (`references/grant-system.md`). Choose the window by risk: `last-message` for dangerous or
  irreversible actions, `session` for routine ones the human asked for once (commit), `ttl:2h` for
  structured approvals.
- **Absence of a grant is never a grant.** An unreadable transcript, a missing timestamp, an answer
  to an unrelated question: all count as no grant.
- **Fail closed where it matters.** A rules file that exists but cannot be used denies. An internal
  error in a `critical: true` rule denies; in a normal rule it allows and says so on stderr. Set
  `failMode` explicitly to override both. Garbage stdin allows (nothing to evaluate).
- **One normalization for every shell rule** (`references/normalization-pipeline.md`): heredoc
  bodies and quoted strings are data, not commands. Match on `code`; use `text` only where the
  evidence lives in quotes (secret ids, paths).
- **A bypass is a name, set by a human before the session starts**, never a flag the agent can set.
  The engine reads the environment once, in the hook process.
- **Never log secrets.** The guard writes only rule ids and generic text to stderr; keep any custom
  module to the same rule, and never echo command arguments into a deny reason.
- **Do not duplicate what a gate already enforces.** If a lint rule or a CI check already catches
  it for everyone, the guard rule is only worth it for the faster feedback or the unrecoverable case.

## Reading the output

A denied call shows `[agent-guard:<rule-id>] <message> [matched: <what>]` to the agent. To debug a
rule: `install-guard.mjs --repo . --check` for the resolved list; feed the hook the tool call JSON on
stdin (`echo '{"tool_name":"Bash","tool_input":{"command":"git push"}}' | node ${CLAUDE_SKILL_DIR}/scripts/guard.mjs`)
with `CLAUDE_PROJECT_DIR` set to the repo. No output means allow.

## Hook contract (for shim authors)

`scripts/guard.mjs` is a CLI and a module. CLI: PreToolUse JSON on stdin (3 s timeout), deny JSON on
stdout, exit 0 always; allow prints nothing. Module: `runGuard(input, options)` returns
`{decision, rule, reason, stdout}`; `handleHookInput(stdinText, options)` returns
`{stdout, stderr, exitCode}`. The rules files are the project file `.trust-pyramid/agent-guard.rules.json` in
`CLAUDE_PROJECT_DIR` (fixed for the session), else found by walking up from the hook cwd, plus the user file
`~/.claude/trust-pyramid/agent-guard.rules.json` (env `TRUST_GUARD_USER_RULES` overrides the path; CLI flags
`--rules` and `--user-rules` for tests). JSON must be the only stdout.

## Done when

- Every rule has a deny, a near-miss and a grant test, and the project's own test file passes (the plugin's suite passing says nothing about your rules).
- `install-guard.mjs --repo . --check` lists every rule you expect and exits 0.
- The e2e spawn test shows a deny, a silent allow, and the failure paths.
- The three protection layers are in place, and the owner knows the bypass name and the patch installer.
- The residual holes are written down with the lower layer that covers each.

## References (one level deep)

- `references/rule-schema.md`: read when writing or debugging a rule (every kind, scope, exemptIf, first match wins).
- `references/rule-packs.md`: read when choosing packs and their parameters.
- `references/grant-system.md`: read when a grant does not behave (windows, negation, structured answers, filtering).
- `references/normalization-pipeline.md`: read when a command is wrongly denied or wrongly allowed.
- `references/self-protection.md`: read when protecting the guard or delivering a change to it.
- `references/cloud-allowlist.md`: read when a cloud CLI needs an allowlist (or another cloud).
- `references/residual-holes.md`: read before claiming what the guard does not catch.
- `templates/`: `agent-guard.rules.json`, `settings-fragment.json`, `patch-installer.sh`, `patch-installer.ps1`, `owner-approval-proposal.md`.
