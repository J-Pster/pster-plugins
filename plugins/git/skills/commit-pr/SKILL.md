---
name: commit-pr
description: Commits all session work on the current non-main feature/worktree branch, pushes that branch to origin over HTTPS, and opens (or reuses) a Pull Request targeting main without ever merging into main/master. Use when the user wants to save work on their branch remotely and track it with a PR, e.g. "/commit-pr", "commita e abre um PR", "salva a branch e cria PR", "commit and open PR", "save branch with PR", "sobe a branch e abre PR pra main".
---

# Commit, Push Branch, and Open PR (Never Merge to Main)

Commits this session's changes on the **current working branch**, pushes that branch to `origin` over HTTPS via the `gh` credential helper (avoiding SSH/YubiKey prompts), and opens (or reuses if already open) a **Draft Pull Request** pointing to `main` (or the repository's default branch), while **never merging into or pushing directly to `main`/`master`**.

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file. Agents that do not expand `${CLAUDE_SKILL_DIR}` should resolve paths relative to the folder this skill was loaded from.

## Hard rules (non-negotiable)

1. **NEVER push directly to or merge into `main`, `master`, `production`, or `prod`.**
   - Refuse immediately if the current branch is a protected/default branch or detached `HEAD`.
   - Never run `git merge`, `git checkout main`, `git switch main`, `git rebase`, `gh pr merge`, or any deploy/pipeline trigger from this skill.
2. **Current branch only.** Never create, rename, switch, or delete branches.
3. **Never force-push or bypass hooks.** Never use `--force`, `--force-with-lease`, `--amend`, or `--no-verify`. If a pre-commit or pre-push hook fails, report the output and stop.
4. **Explicit intent required.** Only invoke `--apply` when the user explicitly invoked `/commit-pr` or asked to commit/push/open a PR in their latest message.
5. **Safe committing.** Stage explicit paths only (never `git add -A` or `git add .`). Follow the repository's commit conventions (or the installed `git-commit` skill when present), never include AI attribution trailers (`Co-Authored-By` naming an AI or `Generated with ...`), never commit secrets or scratch files, and respect `.gitignore`.
6. **Clean PR text.** Write the PR title and short summary in plain language (concrete facts, no AI attribution, no filler). Default to `--draft` (pass `--ready` only when the user explicitly asks for a ready-for-review PR).

## Script (run it, do not rewrite its logic)

- `${CLAUDE_SKILL_DIR}/scripts/push-and-pr.sh <repo-path> [--apply] [--title "..."] [--body "..."] [--ready] | --help`:
  - Works on any git checkout or worktree path (absolute or relative).
  - Refuses (exit `3`) if: detached `HEAD`, current branch is `main` / `master` / `production` / `prod` (or matches `origin/HEAD`), dirty tracked files remain, local branch is behind `origin/<branch>`, or nothing is ahead of the base branch when creating a new PR.
  - Converts SSH `origin` URLs (`git@github.com:Org/Repo.git`) to HTTPS (`https://github.com/Org/Repo.git`) and authenticates via `gh auth git-credential`.
  - Dry-run by default: validates every guard and prints the exact push and `gh pr create` commands (or existing PR URL).
  - `--apply`: pushes `<branch>:<branch>` over HTTPS (when new or ahead), refreshes `refs/remotes/origin/<branch>`, sets upstream tracking, and opens a Draft PR (or ready PR with `--ready`) targeting the repo's default branch (`main`/`master`) if no open PR exists for that branch yet.
  - Exit codes: `0` ok, `1` push or PR creation failed, `2` `gh` missing or not logged in, `3` refused by guard, `64` usage.

## Workflow

1. **Identify target repo(s).** Resolve the git root(s) for the active worktree(s) touched in this session (`git -C <dir> rev-parse --show-toplevel`). Confirm each repo is on a non-main branch before doing anything.
2. **Commit pending session changes** on the current branch (explicit paths only, logical commits, no AI attribution; use `git-commit` if installed). If the working tree is already clean, skip straight to step 3.
3. **Draft a concise PR title and body** from the branch's commits relative to the base branch (`git log origin/main..HEAD --oneline`), including the issue/ticket ID when present.
4. **Dry-run safety check** on each target repo:
   ```bash
   bash "${CLAUDE_SKILL_DIR}/scripts/push-and-pr.sh" <repo-path> --title "<title>" --body "<body>"
   ```
   If it exits `3`, stop and report why. Never override a refusal.
5. **Push branch and create/reuse PR** (run in the background for repos with slow pre-push test suites when commits are ahead, and wait for completion):
   ```bash
   bash "${CLAUDE_SKILL_DIR}/scripts/push-and-pr.sh" <repo-path> --apply --title "<title>" --body "<body>"
   ```
   Run unpiped (never `| tail` or `| grep`, which hides a failed exit code).
6. **Report** per repo:
   - Branch name and commits created (if any)
   - Pushed range / `HEAD` SHA and remote branch (`origin/<branch>`)
   - PR URL (created or already open, Draft vs Ready, targeting `main`)
   - Explicit confirmation that `main`/`master` was not touched or merged
   - Any untouched/ignored files left out
