# Hooks shipped with the plugin

Two hooks are registered in `hooks/hooks.json`. Plugin hooks apply in EVERY project where the plugin is enabled, so both are inert until a project opts in by creating a config file. Enabling the plugin in a project that never ran the installer changes nothing.

| Hook | Event | Script | Opt-in file | Without the file |
|---|---|---|---|---|
| Agent guard | `PreToolUse` | `agent-guard-entry.mjs` | `.trust-pyramid/agent-guard.rules.json` | prints nothing, exits 0 |
| Stop gate | `Stop` | `stop-gate.mjs` | `.trust-pyramid/config.json` with `stopGate.command` | prints nothing, exits 0 |

Both inertness rules are locked by tests (`agent-guard-entry.test.mjs`, `stop-gate.test.mjs`).

## Agent guard entry

`agent-guard-entry.mjs` is a thin shim. It finds the project root (`CLAUDE_PROJECT_DIR`, else the `cwd` field of the hook input, else the process cwd) and looks for the rules file. When the file exists it runs `skills/agent-guard/scripts/guard.mjs` as a child process with the same stdin and relays the result. The engine and the rule schema live in the `agent-guard` skill, not here.

Failure handling (D4: fail closed, never read a crash as safe):

- rules file present but not parsable JSON: deny with a message;
- engine missing, crashing, exiting with a code other than 0 or 2, or printing something that is not a JSON object: deny, unless the rules file sets `"failMode": "open"`;
- the engine exiting with 2 is relayed unchanged (stderr is the reason the agent sees).

The PreToolUse matcher in `hooks.json` is `.*`: the engine is lazy and inert without a rules file, and a fixed tool allowlist would never fire for `tool-name` rules (the agents pack's `forbidTools`, for example). The engine itself decides per rule which tools it looks at.

## Stop gate

`stop-gate.mjs` runs `stopGate.command` from `.trust-pyramid/config.json` when the agent tries to finish:

```json
{ "stopGate": { "command": "npm test", "onlyWhenChanged": true, "timeoutSeconds": 300 } }
```

- `onlyWhenChanged` defaults to true. The tree counts as changed when `git status --porcelain` is non-empty OR HEAD differs from the HEAD recorded the last time the gate passed (stored in `<git-dir>/trust-pyramid-stop-gate-head`, never under the plugin root). So `git commit -am` before stopping does not skip the gate. No record or a git failure counts as changed.
- The config file is found like the guard finds its rules file: `CLAUDE_PROJECT_DIR`, else a walk up from the hook cwd.
- `stop_hook_active: true` in the input means the agent is already continuing because of this hook, so the gate exits 0 to avoid a loop. The second stop therefore always passes, even when the gate still fails: the Stop gate is a one-shot nudge, and CI is the real gate.
- A failing or timed-out command prints the last 60 lines of output, the command, and a rerun hint to stderr and exits 2, which sends the agent back to work.
- `timeoutSeconds` must be a positive number of at most 590: `hooks.json` caps the Stop hook at 600 seconds, and a larger value is rejected with exit 2 so the harness never kills the gate before it prints the output tail.
- A config file that exists but is malformed exits 2 with a message instead of silently passing.

## Security

`stopGate.command` comes from the repository's own `.trust-pyramid/config.json` and runs through a shell when the session stops. Treat it as trusted repo config: enable this plugin only for repositories you trust, and review changes to that file like code. The rules file is found by the same walk-up as the guard, and a rules file that is tracked at git HEAD but deleted from the work tree makes the guard deny everything until it is restored.

## Residual holes

The `protect-gate` pack rule (in `skills/agent-guard`) does not catch every way to delete or rewrite a protected path: directory-level removals (`rm -rf .trust-pyramid`), `cd` into the folder first, and the rarer PowerShell and .NET spellings can slip through. The git HEAD check above covers deletion of a committed rules file; CODEOWNERS and CI cover the rest.

## Activate

- Agent guard: run the `agent-guard` skill installer (`install-guard.mjs`), or write `.trust-pyramid/agent-guard.rules.json` by hand (schema in `skills/agent-guard/references/rule-schema.md`).
- Stop gate: the `ratchet-gate` installer writes `.trust-pyramid/config.json` without a stop gate. Once the agent guard is active, `.trust-pyramid/` is a protected path (rule `protect-gate`), so the agent cannot add `stopGate` itself: it proposes the JSON object and the owner adds it to the file, or the agent adds it before the guard is installed.

## Disable

Delete the config file (or just the `stopGate` key). There is no flag: a mechanism is active because its config exists. If a project must keep the file but never gate, remove `stopGate.command`.

## Self-protection

The rules file, `.trust-pyramid/`, and the hook files are protected paths in the `core` rule pack of `agent-guard` (rule `protect-gate`). Add the same paths to CODEOWNERS (`skills/ratchet-gate/templates/CODEOWNERS.snippet`). Hook scripts never write state under `${CLAUDE_PLUGIN_ROOT}` because that directory changes on every plugin update.

## Windows notes

- Exec form is used (`"command": "node"` plus `"args"`): no shell, no quoting problems for paths with spaces, and no `.cmd` shims. On Windows exec-form paths keep native backslashes; the scripts only use `node:path`.
- Never register a hook that spawns `node_modules/.bin/<tool>` on Windows: it is a shell shim and does nothing silently.
- `timeout` values in `hooks.json` are seconds (15 for the guard, 600 for the stop gate).
