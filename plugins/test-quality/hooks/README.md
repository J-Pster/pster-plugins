# test-quality hooks

Three hooks, all `node` scripts in exec form (`"command": "node"`, `"args": ["${CLAUDE_PLUGIN_ROOT}/hooks/<script>.mjs"]`),
zero dependencies, Node 20 or later. Schema: https://code.claude.com/docs/en/hooks and
https://code.claude.com/docs/en/plugins-reference.

| Script | Event and matcher | Acts on | Failure mode |
|---|---|---|---|
| `blind-writer-guard.mjs` | `PreToolUse`, `Read\|Glob\|Grep\|Edit\|Write`, `onFailure: "block"`, timeout 10 s | only the agent type `test-quality:blind-test-writer` (or a project copy named `blind-test-writer`) | crash or timeout blocks the call (needs Claude Code v2.1.295+ for `onFailure`); internal errors deny for the blind writer and allow for everyone else |
| `spec-edit-feedback.mjs` | `PostToolUse`, `Edit\|Write` with `if` filters `Edit(//**/*spec.*)`, `Edit(//**/*.test.*)`, `Write(...)` same, plus `MultiEdit` | every agent, test files only | never blocks; a missing or failing scanner means silence |
| `blind-writer-stop-gate.mjs` | `SubagentStop`, `^test-quality:blind-test-writer$`, timeout 10 s | the blind writer's final report | one-shot: passes when `stop_hook_active` is true; a crash lets the subagent stop |

## blind-writer-guard.mjs

Hook input carries `agent_type` inside subagents; for a plugin agent it is the plugin-scoped name
`test-quality:blind-test-writer` (hooks reference, "SubagentStart input"). For any other agent, or no agent, the
script exits 0 with no output, so it never changes the main session or other subagents.

For the blind writer:

- **Read**: denied when the absolute path matches a source glob (default `**/src/**`, `**/app/**`, `**/lib/**`)
  and none of the read-allow globs: tests (`*.spec.*`, `*.test.*`, `*-spec.*`), test folders (`test/`, `tests/`,
  `__tests__/`, `__mocks__/`, `testing/`), helpers (`*.fixture.*`, `*.fixtures.*`, `*test-utils*`, `*.mock.*`),
  `*.d.ts`, `*.dto.ts`, `*.interface.ts`, `*.contract.json`, `node_modules/`. Anything inside a directory holding
  `.interface-pack.json` (written by `skills/writing-tests/scripts/interface-pack.mjs`) is readable.
- **Grep / Glob**: denied without `path`. With a path, denied when the search root lies in source or contains a
  source folder (bounded walk: depth 6, 4000 folders; a larger tree counts as containing source), or is the
  project directory or one of its parents. Allowed from any root when the file filter (Grep `glob`, Glob
  `pattern`) selects only tests or declarations, such as `*.spec.ts` or `**/*.{spec,test}.ts`.
- **Edit / Write**: allowed only on test files, test folders and helpers; denied on runner and gate config even
  inside test folders (`jest.config.*`, `jest-*.json`, setup files, `vitest.config.*`, `stryker.conf*`,
  `tsconfig*.json`, `package.json`, `.test-quality/`) and inside an interface pack.
- An allowed call prints nothing (never `"allow"`), so permission rules and prompts still apply.
- Paths: `file_path` arrives absolute; `path` of Grep/Glob may be relative and is resolved against the input
  `cwd`. Windows backslashes are normalized and drive paths compared case-insensitively; globs are
  case-insensitive, so `SRC\` does not bypass `src/`.

Config (optional) at `<project>/.test-quality/blind-writer.json`; the project is `CLAUDE_PROJECT_DIR`, else the
input `cwd`. Keys `sourceGlobs`, `readAllowGlobs`, `writeGlobs`, `writeDenyGlobs`, `interfacePackDirs` replace
the defaults; `extra<Key>` (for example `extraReadAllowGlobs`) appends. A malformed file denies every call of the
blind writer until fixed. `.test-quality/` itself is write-denied for the writer.

Why a hook and not permission rules: plugin agents ignore `hooks` and `permissionMode` in their frontmatter, and
`Read(...)` deny rules apply to the whole session, so they would blind the implementer too (sub-agents and
permissions docs). The writer has no Bash, because Bash can read any file whatever the Read rules say.

### Coexistence with ai-trust-pyramid

`ai-trust-pyramid` registers the only catch-all `PreToolUse` hook (`.*`, the agent guard). This plugin adds no
catch-all: its guard is matched to five file tools and returns immediately for every agent except the blind
writer, so the added cost on other calls is one Node start (tens of milliseconds) and no file I/O. Matching hooks
run in parallel and the strictest decision wins (`deny` > `defer` > `ask` > `allow`), so the two guards never
loosen each other. Rules for locking test files against the implementer belong in the agent-guard rules file, not
here.

## spec-edit-feedback.mjs

After an `Edit`, `Write` or `MultiEdit` on a file named `*.spec.*`, `*.test.*` or `*-spec.*` (checked again in
the script; the `if` filter is a cheap pre-filter that avoids starting Node on other edits), it runs
`node ${CLAUDE_PLUGIN_ROOT}/skills/hollow-test-scan/scripts/hollow-scan.mjs <file> --json <tmp>` with a 10 s
timeout (`TQ_SCAN_TIMEOUT_MS` overrides it), reads `{ tests: [{ file, line, title, class, flags }] }`, and
reports tests that are `INERT`, `WEAK_ONLY` or `ECHO_ONLY` or flagged `MOCKS_SUT` or `PROD_IN_EXPECT`. For an
`Edit` only tests whose span overlaps the edited lines are reported, so old findings elsewhere in the file are not
repeated on every edit. At most 8 lines, returned as `hookSpecificOutput.additionalContext`. The scanner finds
`typescript` in the edited repo; when it cannot (exit 3), the hook is silent.

## blind-writer-stop-gate.mjs (why it exists)

The writer cannot run tests, so this gate cannot prove anything red; that stays with `writing-tests` step 4
(`break-probe`). It exists because "name the break" is the one rule whose presence can be checked mechanically
(a required field per test, checked for presence, not for truth), and a missing clause
would otherwise reach the orchestrator, which then has to re-dispatch the writer and pay its whole context again.
Blocking once inside the subagent is cheaper. It blocks when the report has no `- [B<n>] ...` entry and no
`STOP:` line, or an entry lacks a "fails if" clause of at least three words that is not a vague phrase ("the code
breaks"). One-shot: `stop_hook_active: true` passes. An empty `last_assistant_message` passes, because a writer
that reports through `SubagentHandback` (auto mode, v2.1.271+) leaves its report in that tool's input, not in the
last message.

## Tests

```bash
TS_MODULE=<path to an installed typescript> node --test plugins/test-quality/hooks/tests/*.test.mjs
```

Tests feed hook JSON on stdin as Claude Code does, cover the allow/deny matrix, other agents untouched, Windows
paths, a missing, crashing, hanging or garbage-writing scanner, and (with `TS_MODULE`) a contract test against the
real `hollow-scan.mjs`.

## Residual holes

- A writer can read existing tests that quote implementation details, and the orchestrator can paste source into
  the prompt. The guard is a strong nudge with a logged denial, not a sandbox; `break-probe` and CI stay the gate.
- Glob returns file names, never contents; a safe-filter Grep still searches every spec file, which may quote
  production code.
- Source folders with other names (`server/`, `packages/x/source/`) need `sourceGlobs` in the config.
- Production files whose names look like helpers (`*.mock.ts`, `*.fixture.ts` in `src/`) are readable and
  writable by the writer.
- `onFailure` is ignored by Claude Code versions before v2.1.295; there a crashing guard lets the call through.
