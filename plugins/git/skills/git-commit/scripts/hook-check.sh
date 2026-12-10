#!/usr/bin/env bash
# Purpose: before committing, show which git hooks will fire for `git commit` in a repo (pre-commit, commit-msg, ...) and what they run.
# Usage: hook-check.sh <repo-path> ["<message>"]   (with a message and a commit-msg hook present, that hook is run on a temp message file)
# Exit: 0 hooks ok or none, 1 commit-msg hook rejected the message, 64 usage. Does not run pre-commit (it may be slow or heavy) and never commits.
set -euo pipefail
usage() { sed -n '2,4p' "$0" | cut -c3-; }
case "${1:-}" in --help|-h) usage; exit 0 ;; "") usage >&2; exit 64 ;; esac
REPO="$1"; MSG="${2:-}"
if [[ ! -d "$REPO" && -n "${WORKSPACE_REPOS:-}" && -d "$WORKSPACE_REPOS/$REPO" ]]; then REPO="$WORKSPACE_REPOS/$REPO"; fi
if [[ ! -d "$REPO" && -n "${BIDCHEX_REPOS:-}" && -d "$BIDCHEX_REPOS/$REPO" ]]; then REPO="$BIDCHEX_REPOS/$REPO"; fi
REPO="$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null)" || { echo "not a git repo: $REPO" >&2; exit 64; }
HP="$(git -C "$REPO" config core.hooksPath || true)"
if [[ -z "$HP" ]]; then DIR="$(git -C "$REPO" rev-parse --git-path hooks | tr -d '\r')"; else DIR="$HP"; fi
[[ "$DIR" = /* || "$DIR" =~ ^[A-Za-z]: ]] || DIR="$REPO/$DIR"
DIR="$(cd "$DIR" 2>/dev/null && pwd || echo "$DIR")"
# husky: core.hooksPath points at .husky/_ (stubs); the real hooks live one level up
[[ "$DIR" == */.husky/_ ]] && DIR="${DIR%/_}"
echo "hooks dir: $DIR"
found=0
for h in pre-commit prepare-commit-msg commit-msg post-commit; do
  f="$DIR/$h"; [[ -f "$f" ]] || continue
  found=1; echo "  $h: $(grep -vE '^\s*(#|$)' "$f" | head -3 | tr '\n' ';' | cut -c1-110)"
done
[[ $found -eq 1 ]] || echo "  no commit-time hooks"
if [[ -n "$MSG" && -f "$DIR/commit-msg" ]]; then
  T="$(mktemp "${TMPDIR:-$HOME}/cmsg.XXXXXX")"; trap 'rm -f "$T"' EXIT; printf '%s\n' "$MSG" > "$T"
  ( cd "$REPO" && bash "$DIR/commit-msg" "$T" ) >/dev/null 2>&1 && echo "commit-msg hook: accepts the message" || { echo "commit-msg hook: REJECTS the message"; exit 1; }
elif [[ -n "$MSG" ]]; then echo "commit-msg hook: none, only scripts/lint-message.sh applies"; fi
exit 0
