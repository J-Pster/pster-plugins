# Rule schema

**When to read this.** You are writing a project rule, a pack parameter, or debugging why a rule
matched (or did not). It lists the whole rules file, every rule kind with an example, and the order
in which the engine decides.

## The file

The project file `.trust-pyramid/agent-guard.rules.json` (committed) and, optionally, the user file
`~/.claude/trust-pyramid/agent-guard.rules.json` (see "Layers" below). Both use this one schema. Unknown keys fail loud (a typo is an error, not a
silent no-op), and a file with any error DENIES shell, file and agent tool calls until it is fixed.

```json
{
  "version": 1,
  "failMode": "closed",
  "bypassEnv": "TRUST_GUARD_BYPASS",
  "protectedPaths": ["**/secrets/**"],
  "packs": ["core", { "name": "git", "params": { "pushHint": "tools/push.sh" } }],
  "ignoreUserMessagePrefixes": ["[My harness]"],
  "rules": [ { "id": "...", "message": "...", "match": { "kind": "..." } } ]
}
```

| Key | Meaning |
|---|---|
| `version` | must be `1` |
| `failMode` | `"open"` or `"closed"`: what an internal engine exception does. Absent: a `critical: true` rule fails closed, any other rule fails open (stderr says so). When set it applies to every rule |
| `bypassEnv` | name of the environment variable holding the comma list of bypass names (default `TRUST_GUARD_BYPASS`). Read once when the hook process starts |
| `protectedPaths` | globs or `re:<regex>` the `$protected` token expands to in `path-write` rules, and extra paths for the `core` pack's `protect-gate` |
| `packs` | built-in rule packs: a name, or `{ "name", "params" }` (see `rule-packs.md`) |
| `rules` | your rules. They are checked BEFORE pack rules; a rule with the same id as a pack rule replaces it |
| `ignoreUserMessagePrefixes` | extra prefixes of machine-written user messages the grant reader must ignore (see `grant-system.md`) |

## Layers: user file plus project file

Two files feed one rule list, validated with the same schema:

| Layer | Path | Applies to |
|---|---|---|
| user | `~/.claude/trust-pyramid/agent-guard.rules.json` (override: env `TRUST_GUARD_USER_RULES`; an override pointing at a missing file is a config error, never a silent skip) | every project on this machine |
| project | `.trust-pyramid/agent-guard.rules.json`, discovered as before (`CLAUDE_PROJECT_DIR`, else a walk up from the hook cwd) | that project |

- The guard is active when **either** file exists. With neither, it is inert.
- User rules and packs are always evaluated, in every project, and come first; project rules follow.
- A project may **add** rules but may not redefine a user rule id (this includes ids built by a user pack),
  change `bypassEnv`, or weaken `failMode`. Each of these is a config error: the merged rules are invalid
  and the guard denies shell, file and agent tools with a message naming the offending file, until fixed.
- The same pack in both layers is merged (built once) only when its parameters are identical, compared by
  value and ignoring key order; different parameters are a config error. The exception is `core`: it always
  merges (`protectedPaths`, the top-level `protectedPaths` of the project file and `exemptIf` are unions built
  into the user layer's `protect-gate`); only a different `kitDir` is an error.
- The effective `bypassEnv` and `failMode` are the user layer's when it exists (the hook shim also ignores a
  project `failMode` when a user file exists, so a project cannot make a crashed engine fail open).
- `custom` module paths resolve relative to the directory of the file that declares them (for the user file,
  `~/.claude/trust-pyramid/`) and must stay inside it; the module must exist when the file loads.
- Whenever a user file exists, the built-in always-on rule `protect-user-rules` (reserved id, bypass `hooks`)
  protects the user rules file, its whole directory and the plugin's own install (`**/.claude/plugins/cache/**/ai-trust-pyramid/**`,
  `installed_plugins.json`, `known_marketplaces.json`, `**/.claude/plugins/marketplaces/**`), with or without a `core` pack.
- File paths are normalized before matching: relative paths resolve against the hook `cwd`, `.` and `..` collapse,
  NTFS stream suffixes (`::$DATA`, `:name`) and trailing dots and spaces are stripped, and 8.3 short names and links
  are also matched by their real path.
- An unreadable, unparsable or invalid file in either layer is a hard error (deny), never a silent skip.

## One rule

```json
{
  "id": "git-push",
  "critical": true,
  "tools": ["Bash", "PowerShell"],
  "match": { "kind": "shell-verb", "verb": "git push" },
  "scope": { "pathsMatch": ["/repos/main"] },
  "exemptIf": ["tools/push\\.sh"],
  "grant": { "window": "last-message", "source": "typed", "phrase": ["\\bpush\\b"] },
  "bypass": "infra",
  "message": "Push only when the user asks. Use tools/push.sh."
}
```

- `id`: lowercase kebab-case, unique. Shown to the agent as `[agent-guard:<id>]`. Tests assert on it.
- `message`: required, at least ten characters, and it must say what to do instead (the sanctioned
  command, the grant phrase, or who decides). Never put secrets or command arguments in it.
- `critical`: default false. A critical rule fails closed on an internal error (when `failMode` is unset).
- `tools`: which tool calls the rule looks at. Entries are tool names or regexes (anchored), or the
  groups `@shell` (Bash, PowerShell), `@file` (Write, Edit, MultiEdit, NotebookEdit, and any
  `mcp__*__write_file|edit_file|move_file|create_file`), `@agent` (Agent, Task, Workflow), `@any`.
  Defaults per kind: `shell-verb` and `shell-regex` use `@shell`; `path-write` uses `@shell` and
  `@file`; `tool-name` uses `@any`; `agent-model` uses `@agent`; `text-growth` uses `@file`.
- `scope.pathsMatch`: regexes (case-insensitive, forward slashes). The rule applies only when one
  of them matches a directory the command runs in or targets (the cwd plus `cd`, `pushd`,
  `Set-Location`, `git -C X`), or any file path for file tools, or the cwd for other tools.
- `exemptIf`: regexes of a sanctioned wrapper. Tested against the heredoc-stripped command text (shell),
  the file paths (file tools) or the JSON of the parameters (others). For shell, the command is split into
  segments (`;` `&&` `||` `|` newline, comments removed): every segment the rule matches must have a head (the
  program, or the script an interpreter runs) that matches an exemption. `echo wrapper.sh; danger` is not exempt.
- `grant`: how the human lifts the rule, see `grant-system.md`. An object or a list of alternatives.
- `bypass`: a name; the rule is skipped when that name is in the human-set bypass list.

## Kinds

### `shell-verb`
`{ "kind": "shell-verb", "verb": "git push" }` or `"verbs": ["tofu|terraform apply|destroy", "cdk deploy"]`.
The first word is the program (path and `.exe` stripped), later words are subcommands; each word may
list alternatives with `|`. Global options between program and subcommand are skipped
(`git -C x -c k=v --no-pager push`, `tofu -chdir=x apply`); name a program's value-taking options in
`valueOptions` when it has unknown ones. Leading `VAR=x`, `sudo`, `env`, `xargs`, `npx` and keywords
(`then`, `do`) are skipped. Extras: `argsMatch` (regex the rest of the command must match) and
`argsNotMatch` (regex that makes it allowed). Example, a shared stash stack:
`{ "kind": "shell-verb", "verb": "git stash", "argsNotMatch": "^(?:list|show|apply|drop)\\b|^push\\b[\\s\\S]*\\s(?:-m|--message)\\b" }`.
Example, creating a branch only when a positional name follows (`git branch` and `git branch -d x` pass):
use `shell-regex` with `{{GIT}}branch\\s+[^\\s\\-<>|&;0-9]`.

### `shell-regex`
`{ "kind": "shell-regex", "pattern": "...", "on": "code" }`. `patterns` (all must match) is the AND form.
`on` picks the subject: `code` (default: heredoc bodies removed, quoted strings emptied), `text` (heredoc
bodies removed, quotes kept: use for evidence that sits inside quotes such as a secret id), `raw`
(everything, rarely right). `{{GIT}}` in a pattern expands to the git prefix regex (`git`, `git.exe`,
`-C x`, `-c k=v`, `--no-pager`). Flags default to `i` (set `flags` to change). Example:
`"pattern": "\\b(?:curl|wget)\\b[^;&|\\n]*\\|\\s*(?:ba)?sh\\b"`.

Worked example, "one idempotent service platform": raw dev servers, tunnels and `docker compose up` are denied unless
the command names the sanctioned service CLI, and the human can lift it by typing a phrase (this exact rule is covered
by `engine.test.mjs`). It is project-specific data, so it ships as an example and not as a pack:

```json
{
  "id": "dev-server-outside-platform",
  "message": "Start, stop and check local services with tools/svc.mjs, not raw dev server, tunnel or compose commands.",
  "match": { "kind": "shell-regex", "pattern": "\\b(?:npm\\s+(?:run\\s+)?(?:start|dev)|ng\\s+serve|ngrok\\s+http|docker[\\s-]+compose\\s+up)\\b" },
  "exemptIf": ["tools/svc\\.mjs"],
  "grant": { "window": "last-message", "source": "typed", "phrase": ["\\b(?:intercom|rig|docker)\\b"] }
}
```

### `path-write`
`{ "kind": "path-write", "paths": ["**/.claude/hooks/**", "**/trust-baseline*.json", "$protected"] }`.
Paths are globs (`*` one segment, `**` any depth, a trailing `/**` means "anything below"; a glob
without a leading slash matches at any depth) or `re:<regex>`; all case-insensitive on normalized
paths. For file tools the edited path is tested. For shell tools a command matches when it MENTIONS
a protected path (heredoc bodies ignored) AND contains a write verb (redirect, `tee`, `sed -i`,
`cp`, `mv`, `rm`, `Set-Content`, `writeFileSync`, ...); reading it (`cat`, running its tests) passes.
Content condition, file tools only: `"textPattern": "@Column\\b"` denies when old or new text contains
the pattern AND the text changed; `//` and `/* */` comments are stripped first, so a comment-only edit passes.

### `tool-name`
`{ "kind": "tool-name", "names": ["Artifact", "publish-tool.*"] }`: regexes, anchored. The tool may not be
called. Pair it with no grant (a preference the human changes by editing the file). It only fires for
tools the hook is registered for (check the hook matcher).

### `agent-model`
`{ "kind": "agent-model", "allowedModels": ["sonnet"], "forbiddenModels": ["opus", "haiku"] }`.
`Agent` and `Task` must pass a `model` containing an allowed fragment. A `fork` subagent (`forkTypes`,
default `["fork"]`) inherits the session model and ignores `model`, so it is allowed only when the
session model (last main-thread assistant message in the transcript) contains an allowed fragment.
`Workflow` scripts (`workflowTools`) that contain `agent(` must carry a `model: '<allowed>'` literal and
no forbidden model literal. Grant: the human names the other model in their latest message.

### `text-growth`
`{ "kind": "text-growth", "pattern": "\\u2014", "flags": "u", "paths": ["**/*.md"] }`. For Write, Edit,
MultiEdit, NotebookEdit and the filesystem MCP tools: count of the pattern in the new text minus the
count in the old text (for Write the old text is the existing file), summed over all edits of the call.
Deny when positive. Existing hits may stay, so it is a miniature baseline that only shrinks. Editing a
file that already has hits without adding new ones is allowed.

### `custom`
`{ "kind": "custom", "builtin": "cloud-cli", "params": { ... } }` (see `cloud-allowlist.md`), or
`"builtin": "junction-install"` (a package install whose `node_modules` is a symlink or junction
into another checkout; scope it to workspace paths), or your own module:
`{ "kind": "custom", "module": "tools/guards/my-rule.mjs", "export": "default" }`. The module path is
relative to the project root, must stay inside it, and must exist when the file loads. It exports
`function (input, ctx, helpers)` returning falsy (allow), `true`, or a short string (deny, the string is
shown as detail). Protect it with `protect-gate` (add its path to `protectedPaths`). A throw follows `failMode`.

## How the engine decides

For each rule, in file order (your rules, then pack rules): tool filter, kind match, scope, `exemptIf`,
`bypass`, `grant`. The first rule that matches and is not lifted denies; a rule that matched but was
lifted by a grant, an exemption or a bypass does NOT stop later rules (a granted push is still
checked by `no-hook-skip`). The transcript is read only when a rule matched and has a grant. An
exception inside a rule follows `failMode`.

## Validation you get for free

Duplicate ids, unknown kinds, missing messages, invalid regexes (in patterns, scope, `exemptIf`, grant
phrases), unknown tool groups, bad windows, a custom module outside the project, an unknown pack or
pack parameter, a pack that yields no rules: all fail at load with a readable error, and
`install-guard.mjs --check` prints them.
