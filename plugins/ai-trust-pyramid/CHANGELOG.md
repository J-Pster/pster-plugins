# Changelog

All notable changes to this plugin are recorded here. The format follows Keep a Changelog; versions follow semantic versioning. Bump `version` in `.claude-plugin/plugin.json` on every release: a set `version` pins users until it changes.

## [0.3.3] - 2026-12-02

### Changed

- Skills are readable by agents other than Claude Code: eight `SKILL.md` files explain the `CLAUDE_SKILL_DIR` placeholder (Claude Code fills it in, other agents use the folder the skill was loaded from), the owner approval template says what to do without the `AskUserQuestion` tool, and the agent guard skill states that its engine reads the Claude Code hook payload.

## [0.3.2] - 2026-12-01

### Removed

- The agent guard `credit` grant window (0.3.0 and 0.3.1) is removed: push grants stay on the `last-message` window, where an AskUserQuestion answer given after the latest typed message is the grant. Same engine as 0.2.1.

## [0.2.1] - 2026-11-29

### Fixed

- Agent guard file paths are normalized before every protected-path match: an NTFS alternate data stream suffix (`settings.json::$DATA`, `:stream`), trailing dots and spaces and `.` / `..` segments no longer dodge a rule, and 8.3 short names and links are matched by their real path too (a missing path keeps its normalized form).
- Relative file paths (including both sides of an MCP `move_file`) resolve against the hook `cwd` before matching.
- The hook shim no longer lets a project `failMode: "open"` weaken the user file: when a user rules file exists only its `failMode` counts (default closed) if the engine crashes or times out.
- A project `core` pack identical to the user's no longer drops the project's extra `protectedPaths`; they are added to `protect-gate`.
- A project `core` pack with different parameters is no longer a config error that denies every tool: `core` merges across layers (`protectedPaths` and `exemptIf` are unions); only a different `kitDir` is an error.
- The user rules file and its directory are protected whenever a user file exists, not only when a `core` pack is built, by the built-in always-on rule `protect-user-rules` (bypass `hooks`). It also protects the plugin's own install (`**/.claude/plugins/cache/**/ai-trust-pyramid/**`, `installed_plugins.json`, `known_marketplaces.json`, `**/.claude/plugins/marketplaces/**`), so a hook cannot be switched off by editing it.
- `TRUST_GUARD_USER_RULES` pointing at a missing file is now a config error (the guard fails closed with a clear message) instead of silently dropping the user layer. Tests that need "no user layer" use an empty `HOME` / `USERPROFILE` (the default user file location now honors those variables).
- Nested shells are read: the inner command of `bash|sh|zsh -c`, `powershell|pwsh -c|-Command|-EncodedCommand`, `cmd /c`, `Start-Process ... -ArgumentList`, `iex` / `Invoke-Expression` and `eval` (quoted or not, recursively, depth 4) is evaluated by every shell rule, so `bash -c "git push"` is a push.
- The `{{GIT}}` prefix accepts every git global option (`-p`, `--no-pager`, `-c k=v`, `-C dir`, `--git-dir=x`, `--git-dir x`, `--bare`, ...), so `git -p push` still matches the push, branch and discard rules.
- MCP tools ending in `run_in_terminal`, `sandbox_exec`, `execute_command` or `exec_command` are shell tools: their `command` input goes through the same rules as Bash.
- `exemptIf` is judged per command segment (`;` `&&` `||` `|` newline, `#` comments removed): the segment the rule matches must run the sanctioned program (or the script an interpreter runs), so `tofu apply; echo tofu-guard.sh`, `aws iam create-role # deploy-lambda.sh` and `echo wrapper && danger` are no longer exempt.
- `aws` conditional pairs (`ecs update-service`) are denied when the call has `--cli-input-json`, `--cli-input-yaml` or a `file://` / `fileb://` argument, since the file can carry a forbidden argument; global options before the service count too.
- Negation in grants no longer depends on the phrase anchors: a `^(?=...)` phrase (the admin phrase) is judged per lookahead word, so "never use admin on prod db" and "nao use o admin no banco" no longer grant; a bare "no" (also "no,") before the match counts as negation, and the look-back window is 60 characters.
- The subagent-model check for `Workflow` fails closed: a `scriptPath` / `script_path` file is read (unreadable denies), every `model:` literal must be allowed, `agent` used as a value (alias, argument, `.call`, destructuring), `eval`, `Function`, dynamic or relative imports deny, and more `agent(` calls than allowed model literals denies.
- Install wrappers: a subshell or group (`(cd ws; npm i)`, `{ cd ws; npm i; }`) now counts as a `cd`, and `corepack <pm>` and `npx <pm>[@version]` prefixes are unwrapped, so the linked-workspace install rule sees `npm i` and `pnpm install`.
- Nested shells unescape with their own dialect (POSIX backslash, PowerShell backtick and `""`, cmd `""`), and an inner text left with an unbalanced quote is also judged with its quotes dropped, so `bash -c "echo \"\" && git push"` and three-level `bash -c` / `eval` nesting no longer hide the command. `wsl` (plain, `-e`, `--exec`, `--`, `--opt=value`, `--shell-type`, `--system`) is unwrapped; an unknown `wsl` option is read both as a flag and as taking a value. An inner text with `\"` is also judged with PowerShell's reading of it as a quote, so `powershell -c "cmd /c \"git push\""` is a push.
- Rules discovery walks up from `CLAUDE_PROJECT_DIR` before the hook `cwd`, so a session opened in a sub-repo of a multi-repo folder keeps its rules after a `cd` out of the tree (the stop gate uses the same discovery).
- A redirect into a null sink (`> /dev/null`, `2>NUL`, `>$null`) is no longer read as a write of a protected path.
- Known residual (documented in `references/residual-holes.md`): a shell assembled by expansion, a script file or stdin heredoc fed to `bash`, and `ssh` / `docker exec` wrappers are not read.

## [0.2.0] - 2026-11-29

### Added

- Two gate layouts, detected by one module (`skills/ratchet-gate/scripts/layout.mjs`, `detectLayout`, `requireLayout`): `trust-kit` (this plugin's gate) and `lint-kit` (the BidChex gate: `lint-kit*.json`, `tools/lint-kit/`, `lint-baseline*.json`, tag in `VERSION.json`). It exposes configs, baselines, snapshots, vendored kit dir, scripts dir, version and the check, update, rules-doc, coverage, burn and vendor commands (`npm run lint` and `npm run lint:update` when the repo defines them). Files of both layouts is an error with a clear message; a malformed marker file is an error, never "no layout".
- Rule catalog and generated rules doc in the kit (contract shared with the BidChex lint-kit): `kit/catalog/*.json` (every pseudo-rule, `not-in-allowed` and the template rules), repo catalog `trust-rules.catalog.json` with overrides, reasons collected from `//` comments above rule keys in JSONC linter configs and from dependency-cruiser rule `comment` fields, and `kit/rules-doc.mjs --write|--check` generating `docs/trust-rules.md` (deterministic, sorted, with a Frozen column).
- Ratchet integration: `update` regenerates the doc after writing the baseline; `check`, `pre-push` and `pre-commit` fail on a missing or stale doc or an enabled rule without a catalog entry (a pre-commit that shrinks the baseline regenerates and stages the doc). `--json` carries `rulesDoc`.
- `trust-coverage` reports the layout, the lint-kit tag as version (skew only inside one layout), integrity of a lint-kit copy as `NOT CHECKED HERE` with the kit's own `coverage.mjs` command, and the rules doc status from the repo's vendored `rules-doc.mjs --check` (`not available` is not an error).
- `trust-audit` `detect-enforcement` recognizes lint-kit configs and baselines, ignores the vendored kit directory, and reports a `gate` field (layout, version, commands).
- Agent guard user-level rules layer: `~/.claude/trust-pyramid/agent-guard.rules.json` (override with env `TRUST_GUARD_USER_RULES`, CLI `--user-rules`) is merged with the project `.trust-pyramid/agent-guard.rules.json`. The guard is active when either file exists. A project may add rules but may not redefine a user rule id or change `bypassEnv`, and the same pack in both files must have identical params; any conflict is a config error. Custom-module paths resolve against the declaring file's directory, and the `core` pack's protect-gate protects the user rules file and its directory.
- References `ratchet-gate/references/layouts.md` and `rules-doc.md`; the SKILL.md files of ratchet-gate, trust-coverage, ratchet-burndown, trust-audit and trust-pyramid and the README describe both layouts.

### Changed

- `ratchet-gate/install.mjs` on a lint-kit repo does not install a second gate: it reports the existing one, writes nothing and exits 1 with guidance; both layouts exit 2. The install next steps mention the catalog and the doc.
- `prove-gate.mjs` refuses a lint-kit repo with the manual proof, and a both-layouts repo with exit 2.
- `ratchet-burndown` `burn-down.mjs` and `burn-report.mjs` delegate to the vendored `tools/lint-kit/src/` tools on a lint-kit repo; the burn-down rollback also restores `docs/trust-rules.md`.
- `baseline-history` finds `lint-baseline*.json` through the layout module; `inventory-prose` skips `tools/lint-kit/`.
- Kit version 0.2.0 (`kit.json`); `repoKitDir` and `listGateConfigFiles` moved into the kit's `lib/config.mjs`.

### Upgrade note

- A repo on the 0.1.0 kit needs `docs/trust-rules.md` and catalog entries for its own linter rules before `ratchet --mode=check` passes with the 0.2.0 kit: add `trust-rules.catalog.json` entries, then `node tools/trust-kit/rules-doc.mjs --write`.

## [0.1.0] - 2026-11-29

### Added

- Plugin manifest and local marketplace (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`).
- Eight skills: `trust-pyramid`, `trust-audit`, `ratchet-gate`, `ratchet-burndown`, `codify-correction`, `pyramid-verify`, `agent-guard`, `trust-coverage`, and the `pyramid-reviewer` agent.
- Hooks, inert until a project opts in: `PreToolUse` agent-guard entry (`hooks/agent-guard-entry.mjs`) and a `Stop` gate (`hooks/stop-gate.mjs`), with tests that lock the inertness.
- `ratchet-gate` prose layer: SKILL.md, seven references, and templates (configs per adapter, hook files for husky, `.githooks`, pre-commit and lefthook, CI for GitHub and GitLab, `run.sh`, `preflight.sh`, CODEOWNERS snippet).
- Plugin tooling: `tools/validate.mjs` (self-lint), `tools/export-portable.mjs` (portable per-skill export), CI workflow.

### Notes

- The shipped file tree differs from the early design: the reviewer agent is `agents/pyramid-reviewer.md` (not `trust-reviewer`), there is no `session-start` hook, and `hooks/agent-guard-entry.test.mjs` and `tools/validate.test.mjs` exist as extra test files. This list and the repo tree are the reference.
- `pyramid-reviewer` is read-only by instruction; its `Bash` access is not narrowed, so use the `agent-guard` skill to enforce it.

### Verification against the current documentation (2026-11-29)

Checked on https://code.claude.com/docs/en/plugins-reference (plugin manifest reference), https://code.claude.com/docs/en/plugins/marketplace-reference.md and https://code.claude.com/docs/en/hooks.

`plugin.json`
- Verified and used: `name` (required, kebab-case, must not start with `claude-`, `anthropic-`, `anthropics-` or `cc-plugin-`), `displayName`, `version`, `description`, `author` (object with required `name`), `license`, `keywords`.
- Skills, agents and `hooks/hooks.json` are auto-discovered at the plugin root, so no component keys are listed. A `skills` key would only add to the default scan; an `agents` key would replace the default `agents/` scan.
- Dropped on purpose: `engines`. It is a documented field (`engines["claude-code"]`, Claude Code v2.1.323 or later) but older versions reject the whole manifest on it. Not needed here.
- Unknown top-level keys are stripped with a warning; `claude plugin validate --strict` turns that warning into a failure, which CI uses.

`marketplace.json`
- Required top-level keys: `name`, `owner` (with `name`), `plugins`. `description` is optional but `validate` warns when it is missing, so it is set. Entry required keys: `name`, `source`.
- Marketplace `name` rules: letters, digits, `.`, `_`, `-`; reserved names and impersonating names are refused. `trust-pyramid-marketplace` is neither.
- Relative `source` must start with `./` (or be `"."`). A plugin at the marketplace root with `"source": "./"` is a documented case, so the plugin stays at the repository root and the `plugins/ai-trust-pyramid/` fallback was NOT needed. `claude plugin validate . --strict` was run on 2026-11-29 and reported "Validation passed" for the marketplace manifest.
- The entry deliberately has no `version`: `plugin.json` wins when both are set and validate warns.

`hooks/hooks.json`
- A hooks file needs the top-level `"hooks"` wrapper; a file with only the event map fails to load. Used.
- Exec form: `"command": "node"` plus `"args"` (no shell, no quoting, `shell` field ignored). `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` and `${CLAUDE_PROJECT_DIR}` resolve in `command` and `args` and are exported to the process.
- `timeout` is in seconds (default 600 for command hooks): 15 for the guard, 600 for the stop gate.
- Matcher: a value containing characters other than letters, digits, `_`, `-`, spaces, `,` and `|` is an unanchored JavaScript regex, so the matcher is `.*` on purpose: the guard filters by tool name itself.
- PreToolUse deny: print `hookSpecificOutput` with `hookEventName: "PreToolUse"`, `permissionDecision: "deny"`, `permissionDecisionReason`, exit 0. Exit 2 also blocks (stderr is the reason). Exit 0 with no output means no decision.
- Stop: input includes `stop_hook_active` (true when Claude is already continuing because of a stop hook), `last_assistant_message`, and the common fields (`cwd`, `transcript_path`, `session_id`). Exit 2 keeps the agent working with stderr as the reason. After eight consecutive continuations the harness overrides the block (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` raises it).
- Fail mode: the docs describe an `onFailure` handler field (`"continue"` or `"block"`, Claude Code v2.1.295 or later). It is NOT used: older versions may not know it, and the entry script implements closed and open itself through `failMode` in the rules file. The excerpt of the exit-code table for a crash or an exit code other than 0 or 2 was not in the fetched part of the page, so the entry script never relies on it: it denies explicitly.
- `if` fields on handlers are evaluated only for tool events; not used.

### Known limits

- `hooks/stop-gate.mjs` cannot kill the grandchildren of a timed-out command on every platform; a runaway child may outlive the timeout.
