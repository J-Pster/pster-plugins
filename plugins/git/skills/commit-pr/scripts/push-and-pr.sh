#!/usr/bin/env bash
# Purpose: push ONE repo/worktree's current non-main branch to origin over HTTPS via gh credential helper and open (or reuse) a PR to main.
# Usage:   push-and-pr.sh <repo-path> [--apply] [--title "..."] [--body "..."] [--ready] | --help
# Default is DRY-RUN: runs all safety refusals and prints the exact commands. Pushes and creates PR only with --apply.
# Refuses: (exit 3) detached HEAD, protected/default branch (main, master, production, prod, or origin/HEAD),
#          dirty tracked files, behind remote branch, or already up to date with an open PR. Never merges, forces, or uses --no-verify.
# Exit:    0 ok (or dry-run ready), 1 push/PR failed, 2 gh missing or not logged in, 3 refused by a guard, 64 usage.
set -euo pipefail

usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; }

repo_path=""
apply=0
ready=0
pr_title=""
pr_body=""

while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --apply) apply=1 ;;
    --ready) ready=1 ;;
    --title) shift; [ $# -gt 0 ] || { usage >&2; exit 64; }; pr_title="$1" ;;
    --body) shift; [ $# -gt 0 ] || { usage >&2; exit 64; }; pr_body="$1" ;;
    -*) usage >&2; exit 64 ;;
    *)
      if [ -z "$repo_path" ]; then
        repo_path="$1"
      else
        usage >&2; exit 64
      fi
      ;;
  esac
  shift
done

[ -n "$repo_path" ] || { usage >&2; exit 64; }
d="$(git -C "$repo_path" rev-parse --show-toplevel 2>/dev/null)" || {
  echo "REFUSED: not a git repository or worktree: $repo_path" >&2
  exit 3
}

{ command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; } || {
  echo "ERROR: gh CLI missing or not logged in (run gh auth login)" >&2
  exit 2
}

br="$(git -C "$d" branch --show-current)"
[ -n "$br" ] || { echo "REFUSED: detached HEAD in $d" >&2; exit 3; }

case "$br" in
  main|master|production|prod)
    echo "REFUSED: current branch '$br' is protected. commit-pr NEVER pushes to or merges into main/master." >&2
    exit 3
    ;;
esac

default_ref="$(git -C "$d" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)"
base_br="${default_ref#origin/}"
if [ -n "$base_br" ] && [ "$br" = "$base_br" ]; then
  echo "REFUSED: current branch '$br' is origin's default branch ($default_ref)." >&2
  exit 3
fi
if [ -z "$base_br" ]; then
  if git -C "$d" rev-parse --verify --quiet refs/remotes/origin/main >/dev/null 2>&1; then
    base_br="main"
  elif git -C "$d" rev-parse --verify --quiet refs/remotes/origin/master >/dev/null 2>&1; then
    base_br="master"
  else
    base_br="main"
  fi
fi

dirty="$(git -C "$d" status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
[ "$dirty" -eq 0 ] || {
  echo "REFUSED: $dirty dirty tracked file(s) in $d. Commit them first with git-commit." >&2
  exit 3
}

origin_url="$(git -C "$d" remote get-url origin 2>/dev/null || true)"
[ -n "$origin_url" ] || { echo "REFUSED: no 'origin' remote configured in $d" >&2; exit 3; }

case "$origin_url" in
  https://github.com/*)
    https_url="$origin_url"
    gh_repo="${origin_url#https://github.com/}"
    ;;
  git@github.com:*)
    gh_repo="${origin_url#git@github.com:}"
    https_url="https://github.com/$gh_repo"
    ;;
  ssh://git@github.com/*)
    gh_repo="${origin_url#ssh://git@github.com/}"
    https_url="https://github.com/$gh_repo"
    ;;
  *)
    echo "REFUSED: unsupported origin URL format (expected GitHub HTTPS or SSH): $origin_url" >&2
    exit 3
    ;;
esac
gh_repo="${gh_repo%.git}"

H=(-c credential.helper= -c "credential.helper=!gh auth git-credential")

# Refresh remote branch ref if it already exists
remote_exists=0
needs_push=1
if GIT_TERMINAL_PROMPT=0 git -C "$d" "${H[@]}" ls-remote --exit-code --heads "$https_url" "$br" >/dev/null 2>&1; then
  remote_exists=1
  GIT_TERMINAL_PROMPT=0 git -C "$d" "${H[@]}" fetch "$https_url" "+refs/heads/$br:refs/remotes/origin/$br" >/dev/null 2>&1 || true
fi

head_sha="$(git -C "$d" rev-parse --short HEAD)"
old_sha=""
if [ "$remote_exists" -eq 1 ] && git -C "$d" rev-parse --verify "refs/remotes/origin/$br" >/dev/null 2>&1; then
  read -r behind ahead < <(git -C "$d" rev-list --left-right --count "refs/remotes/origin/$br...HEAD")
  [ "$behind" -eq 0 ] || {
    echo "REFUSED: branch '$br' is $behind commit(s) behind origin/$br. Pull/merge your branch first; never force-push." >&2
    exit 3
  }
  old_sha="$(git -C "$d" rev-parse --short "refs/remotes/origin/$br")"
  if [ "$ahead" -eq 0 ]; then
    needs_push=0
  fi
fi

# Check if an open PR already exists for this branch
existing_pr="$(gh pr list --repo "$gh_repo" --head "$br" --state open --json url --jq '.[0].url // empty' 2>/dev/null || true)"

if [ "$needs_push" -eq 0 ] && [ -n "$existing_pr" ]; then
  echo "UP_TO_DATE: branch '$br' is already synced at $head_sha and PR is already open: $existing_pr"
  exit 0
fi

# Verify branch has at least one commit ahead of base_br when creating a new PR
if [ -z "$existing_pr" ] && git -C "$d" rev-parse --verify --quiet "refs/remotes/origin/$base_br" >/dev/null 2>&1; then
  commits_over_base="$(git -C "$d" rev-list --count "refs/remotes/origin/$base_br..HEAD")"
  [ "$commits_over_base" -gt 0 ] || {
    echo "REFUSED: branch '$br' has 0 commits ahead of origin/$base_br; nothing to open a PR for." >&2
    exit 3
  }
fi

if [ -z "$pr_title" ]; then
  pr_title="$(git -C "$d" log -1 --pretty=%s)"
fi
if [ -z "$pr_body" ]; then
  if git -C "$d" rev-parse --verify --quiet "refs/remotes/origin/$base_br" >/dev/null 2>&1; then
    commit_list="$(git -C "$d" log --pretty='- %s (%h)' "refs/remotes/origin/$base_br..HEAD")"
  else
    commit_list="$(git -C "$d" log -n 10 --pretty='- %s (%h)')"
  fi
  pr_body="$(printf "Branch checkpoint saved from \`%s\`.\n\n## Commits\n%s\n" "$br" "$commit_list")"
fi

pr_mode="draft"
pr_flags=(--draft)
if [ "$ready" -eq 1 ]; then
  pr_mode="ready"
  pr_flags=()
fi

echo "repo=$gh_repo branch=$br base=$base_br head=$head_sha needs_push=$needs_push existing_pr=${existing_pr:-none} pr_mode=$pr_mode"
if [ "$needs_push" -eq 1 ]; then
  echo "1) GIT_TERMINAL_PROMPT=0 git -C $d ${H[*]} push $https_url refs/heads/$br:refs/heads/$br"
  echo "2) GIT_TERMINAL_PROMPT=0 git -C $d ${H[*]} fetch $https_url +refs/heads/$br:refs/remotes/origin/$br"
  echo "3) git -C $d branch --set-upstream-to=origin/$br $br"
fi
if [ -z "$existing_pr" ]; then
  echo "4) gh pr create --repo $gh_repo --base $base_br --head $br ${pr_flags[*]} --title \"$pr_title\""
else
  echo "4) reuse existing open PR: $existing_pr"
fi

if [ "$apply" -ne 1 ]; then
  echo "dry-run: rerun with --apply to push branch '$br' and create/update PR to '$base_br' (main/master is never merged)"
  exit 0
fi

if [ "$needs_push" -eq 1 ]; then
  GIT_TERMINAL_PROMPT=0 git -C "$d" "${H[@]}" push "$https_url" "refs/heads/$br:refs/heads/$br" || {
    echo "PUSH FAILED (report output; never retry with --force or --no-verify)" >&2
    exit 1
  }
  GIT_TERMINAL_PROMPT=0 git -C "$d" "${H[@]}" fetch "$https_url" "+refs/heads/$br:refs/remotes/origin/$br" >/dev/null 2>&1 || true
  git -C "$d" branch --set-upstream-to="origin/$br" "$br" >/dev/null 2>&1 || true

  read -r _ after_ahead < <(git -C "$d" rev-list --left-right --count "refs/remotes/origin/$br...HEAD")
  [ "$after_ahead" -eq 0 ] || {
    echo "ERROR: pushed but still ahead $after_ahead commit(s) relative to origin/$br" >&2
    exit 1
  }
fi

if [ -n "$existing_pr" ]; then
  pr_url="$existing_pr"
  pr_action="reused"
else
  pr_url="$(gh pr create --repo "$gh_repo" --base "$base_br" --head "$br" "${pr_flags[@]}" --title "$pr_title" --body "$pr_body")" || {
    echo "PR CREATION FAILED" >&2
    exit 1
  }
  pr_action="created ($pr_mode)"
fi

if [ "$needs_push" -eq 1 ] && [ "$remote_exists" -eq 1 ]; then
  echo "SAVED: pushed $old_sha..$head_sha to origin/$br and $pr_action PR: $pr_url ($base_br untouched)."
elif [ "$needs_push" -eq 1 ]; then
  echo "SAVED: published origin/$br at $head_sha and $pr_action PR: $pr_url ($base_br untouched)."
else
  echo "SAVED: branch origin/$br already at $head_sha; $pr_action PR: $pr_url ($base_br untouched)."
fi
