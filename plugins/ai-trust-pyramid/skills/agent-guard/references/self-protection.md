# Self-protection

**When to read this.** You are protecting the guard from the agent it guards, or you need to deliver a fix to
files the agent may not edit. A guard the agent can edit is not a guard (D3): the agent could delete the rule
instead of obeying it.

## Three layers

1. **Native permissions.** `permissions.deny` with `Edit(...)` entries for the hooks directory, the settings
   files and the rules file, in project and user settings. This applies even when the hook itself fails or is
   not running. Path syntax is gitignore-style: `/path` is relative to the settings source (the project),
   `//path` is absolute from the filesystem root, `~/path` is the home directory, `path` is relative to the
   cwd. `install-guard.mjs --print-settings` prints a ready fragment (`Edit(/.claude/settings.json)`,
   `Edit(/.claude/hooks/**)`, `Edit(/.trust-pyramid/agent-guard.rules.json)` and the `~/.claude` equivalents).
2. **The `protect-gate` rule** (`core` pack). It covers what the deny list does not: `Write`, `MultiEdit`,
   `NotebookEdit`, the filesystem MCP tools, and shell commands that mention a protected path together with a
   write verb. Default protected paths: the rules file, `.trust-pyramid/config.json`, both settings files, the
   hooks directory, `trust-baseline*.json`, `config-snapshot.*.json`, `.trust-rules.*.json`, `trust-kit*.config.json`
   and the vendored kit directory. Add your own with `protectedPaths` (hook scripts outside `.claude/hooks`,
   custom rule modules, CODEOWNERS).
3. **A bypass only a human can set.** A rule's `bypass` names a switch (`hooks`, `infra`, ...). The engine reads
   the comma list from the environment variable named by `bypassEnv` ONCE, when the hook process starts. The
   agent's shell cannot change the hook process's environment, so `TRUST_GUARD_BYPASS=hooks cmd` typed by the
   agent affects only that child and not the guard (a test locks this). The human edits the file with their own
   editor, or starts the session with the variable set.

The user-level rules file (`~/.claude/trust-pyramid/agent-guard.rules.json`, see `rule-schema.md`, "Layers") is
protected like the project one: `protect-gate` adds the file and its directory to the protected paths whenever a
user file exists and the `core` pack is in use (in either layer). A rules set that must also guard its own file
without `core` lists the path in a `path-write` rule. Add `Edit(~/.claude/trust-pyramid/**)` to the user
settings deny list as the native layer. A project cannot loosen the user layer: it may not redefine a user rule
id, change `bypassEnv` or weaken `failMode`.

Rules file discovery supports this too: `CLAUDE_PROJECT_DIR` (fixed for the session) wins over a walk-up from the
current directory, so the agent cannot swap rule sets by creating a nested rules file and changing directory.

## Delivering a change through the patch installer

Because the live files are protected, the agent cannot install its own fix. The pattern:

1. The agent builds a patch directory (outside the protected paths, for example a scratchpad) laid out like the
   target, with the new files and their tests. When it edits a file by string replacement it asserts each anchor
   exists before replacing, so a stale patch fails loudly instead of corrupting.
2. The owner runs `templates/patch-installer.sh <target> <patch> [backup] [test command]` (or the `.ps1`
   twin). It refuses an unsafe target (empty, `/`, the home directory), refuses an existing backup path, copies the
   target to a backup, copies the patch over the target, runs the tests, and on ANY failure removes the target and
   restores the backup (files the patch added disappear too). Exit 0 installed, 1 tests failed and restored, 2 usage.
3. The backup is kept after success. Name it for the date so a bad rollout is one copy away from undone.

Origin: the first rollout used exactly this (a patcher script plus an installer that backed up, copied, ran
`node --test`, and auto-restored on failure) for every review fix, because the guard protected its own hooks.

## Audit registration, not just files

A hook file that exists but is not registered enforces nothing (orphan hooks were found in the first rollout). When
you finish, confirm registration: with the plugin, `hooks/hooks.json` lists the entry; without it, the settings
fragment is merged and `/hooks` shows the PreToolUse command. Then prove it fires: the e2e spawn test, plus one
real denied call in a session. Also confirm the matcher covers the tools your rules use (a `tool-name` rule for a
tool outside the matcher never fires).

## Do not match in native `if:` conditions

A settings-level `if:` matcher on a command cannot decompose multi-line scripts and false-positives on them. An
earlier stash hook relied on one, then on a naive regex that blocked every stash; both were retired in favor of a
rule that parses the command in code (`git-stash` allows `push -m <tag>`, `list`, `show`, `apply`, `drop`). Do the
matching in your own code, where it can be tested.

## Hook latency and failure

The hook has a 15-second timeout in the shipped registration, and the engine is lazy: a command that matches no
rule never opens the transcript; a grant read is a tail read (4 MB first). A hook that crashes, exits 1 or times
out does NOT block the tool call, so the entry script denies deliberately: a rules file that exists but cannot be
used denies, a crash in a critical rule denies (`failMode` unset), and `failMode: "open"` is the only way to choose
availability over safety. JSON must be the only stdout; nothing else is ever printed there.

## Backups

Before any change to a live guard, keep a dated copy (hooks, rules, settings). The installer does it for the target
directory; settings are the owner's file, so back them up by hand when merging the fragment.
