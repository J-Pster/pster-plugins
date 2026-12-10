---
name: git-commit
description: Creates git commits with conventional commits plus gitmoji, no AI attribution. Two modes. Session mode commits only the files this chat session changed and leaves other agents' and the user's edits untouched. Multi-repo mode commits every dirty repo under a workspace root, matching each changed file to a task id (one commit per task per repo). Use only when the user asks to commit. Triggers - "/commit", "/git-commit", "commita o que você fez", "commit your work", "faz commit só do seu trabalho", "parallel-commit PROJ-123 PROJ-456", "commita tudo por task", "commit all repos by task".
---

# Git Commit

Creates clean conventional commits with gitmoji and zero AI attribution. Several agents and humans may edit the same repository or workspace in parallel, so a blanket `git add -A` is never allowed.

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file. Agents that do not expand `${CLAUDE_SKILL_DIR}` should resolve paths relative to the folder this skill was loaded from.

## Scripts (run them, do not rewrite their logic)

- `${CLAUDE_SKILL_DIR}/scripts/repos-dirty.sh [--root DIR] [--max N] [--all]`: lists branch, change count, and changed files for the current repo or every git repo under `DIR`, flagging conflicts (`U`) and secret or scratch files (`!`).
- `${CLAUDE_SKILL_DIR}/scripts/lint-message.sh "<message>"` (or `-` for stdin): validates format, gitmoji vs type, 72-char subject, and blocks AI-attribution lines (`Co-Authored-By` naming an AI, `Generated with ...` footers). Run it on every message before `git commit`; exit `1` prints the reasons.
- `${CLAUDE_SKILL_DIR}/scripts/stage-group.sh <repo-path> [--apply] <files...>`: stages one group by explicit paths (dry-run by default), refuses `.`, directories, globs, secret or scratch files and conflicts, then prints `diff --cached --stat`.
- `${CLAUDE_SKILL_DIR}/scripts/suggest-scope.sh <repo-path> [--files ...]`: deepest common module of the staged files for `(<scope>)`; `mixed` means consider splitting the commit.
- `${CLAUDE_SKILL_DIR}/scripts/hook-check.sh <repo-path> ["<msg>"]`: shows which commit-time hooks fire in the repo and whether a `commit-msg` hook accepts the message.

## Pick the mode

| User intent | Mode |
|---|---|
| "commit what you did", `/commit`, `/git-commit`, no task ids | **Session mode** |
| Task ids given (`PROJ-123 PROJ-456`), or "commit everything across repos" | **Multi-repo mode** |

When unclear, ask once (using your structured question tool when available, or in plain text: session work only vs everything grouped by task).

## Rules (both modes)

- Stage explicit paths only. Never `git add -A`, `git add .`, `git add -u` or `git commit -a`.
- Work on the current branch. Never create or switch branches or worktrees. Never push (to commit, push a non-main branch, and open a PR, use `commit-pr`).
- Never `--no-verify`, never amend, never force. If a hook fails, report the output and fix the cause; do not retry blindly.
- No attribution trailers: no `Co-Authored-By` naming an AI, no AI mention, in the subject or body.
- Never commit secrets or scratch files: `.env*`, keys, credentials, `poc-*`, `*.poc.*`, `scratch-*`, `test-output.*`, logs, `dist/`, `node_modules/`. Warn and skip.
- Respect `.gitignore`; never force-add ignored files. Skip and report a repo with unresolved merge conflicts.
- Commit messages are English.
- Do not run builds or tests here unless asked; if this session already ran them, say what passed.

## Message format

```
[TASK-ID] <emoji> <type>(<scope>): <description>
```

- `[TASK-ID]`: an issue tracker id (`PROJ-123`) only when the user or the conversation names one for this work. Never invent one; omit the prefix when unknown.
- Scope: deepest common module of the staged files. Description: imperative, lowercase start, no trailing period, whole subject at most 72 characters. Describe what `git diff --cached` really contains, not what was intended. Add a short body only when the why is not obvious, keeping it direct and concrete.

| Emoji | Type | Use for |
|---|---|---|
| ✨ | feat | new capability |
| 🐛 | fix | bug fix |
| ♻️ | refactor | restructure, same behavior |
| ⚡ | perf | performance |
| ✅ | test | add or fix tests |
| 📝 | docs | documentation only |
| 💄 | style | formatting, lint, no logic change |
| 🔧 | chore | config, tooling, maintenance |
| 📦 | build | build system, dependencies |
| 👷 | ci | CI/CD |
| 🔒 | security | security fix or hardening |
| 🔥 | remove | delete code or files |
| 🚚 | move | rename or move files |
| ⬆️ / ⬇️ | deps | upgrade / downgrade dependencies |
| ⏪ | revert | revert a commit |
| 💥 | breaking | breaking change |
| 🎉 | init | project bootstrap |
| 🚧 | wip | work in progress (warn: should not reach main) |

## Session mode: this conversation's work only

1. **Build the list of touched files from the conversation, not from `git status`.** Collect every path this session created, edited, moved or deleted. Resolve each to its repo with `git -C <dir> rev-parse --show-toplevel`. If the conversation was compacted or resumed and the list cannot be rebuilt with confidence, show the dirty files per repo and ask which are this session's (via structured question or plain text).
2. **Cross-check per repo** with `git -C <repo> status --short` and `git -C <repo> diff --stat`. Classify each dirty path:
   - **Mine and changed:** candidate to commit.
   - **Mine but clean:** already committed or reverted; ignore.
   - **Not mine:** never stage; report as "left untouched".
   - **Mixed:** in the list, but the diff has hunks this session did not write. Inspect `git diff <file>` and commit only this session's hunks via `git apply --cached <patch>`; if the split is not clean, ask the user. Never include foreign hunks silently.
3. **Group into logical commits** by purpose (feature, fix, refactor, docs, test), not by directory. Tests that belong to a code change go in the same commit. Keep each repo separate.
4. **Execute per repo, sequentially:**
   ```bash
   bash "${CLAUDE_SKILL_DIR}/scripts/lint-message.sh" "<message>"
   git -C <repo> add -- <path1> <path2>
   git -C <repo> diff --cached --stat
   git -C <repo> commit -m "<message>"
   ```
   Finish with `git -C <repo> status --short` to confirm only not-mine changes remain.
5. **Report** per repo: each commit (short SHA, subject), then "left untouched" (other work still pending), then skipped files with the reason.

Never commit, stash, revert, restore, reset or clean changes this session did not make.

## Multi-repo mode: every dirty repo, matched to tasks

Use when the user wants everything across a workspace committed. Multiple commits per repo (one per task group) is the normal result.

1. **Resolve tasks.** Fetch every named issue/task id from the project's issue tracker (or ask the user for a one-line summary per id if unavailable) and build a keyword index from title, description, and project name.
2. **Scan repos** with `${CLAUDE_SKILL_DIR}/scripts/repos-dirty.sh --root <workspace-root>`. Skip clean repos silently.
3. **Map each file to one task** by matching path tokens (directory names and file stems) against each task's keywords. Unmatched files go in a leftover group committed last without a task id.
4. **Plan the commits per repo**, largest task group first, leftovers last. Merge tiny 1 to 2 file groups into the nearest related group when appropriate.
5. **Show the plan and confirm** before committing (skip confirmation only when invoked non-interactively from another skill).
6. **Execute** sequentially within each repo, staging only each group's explicit paths with `git add -- <files>`.
7. **Report** per repo (commits with short SHA and subject), totals, and any skipped secret or scratch files.

## Boundaries

- To commit, push the current non-main branch over HTTPS, and open a PR to `main`: `commit-pr`.
