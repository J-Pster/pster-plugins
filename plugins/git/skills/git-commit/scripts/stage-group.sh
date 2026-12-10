#!/usr/bin/env bash
# Purpose: stage ONE commit group by explicit paths and show what is staged, so "explicit paths only" is enforced mechanically.
# Usage: stage-group.sh <repo-path> [--apply] <path>...   (paths relative to the repo; DRY-RUN by default, --apply stages)
# Refuses: -A/. /directories/globs, secret or scratch files (.env*, keys, poc-*, scratch-*, logs), conflicted files, paths outside the repo.
# Exit: 0 ok, 1 refused, 64 usage. Only runs `git add -- <files>` with --apply and `git diff --cached --stat`. Never commits, resets or touches other files.
set -euo pipefail
usage() { sed -n '2,5p' "$0" | cut -c3-; }
APPLY=0; REPO=""; FILES=()
for a in "$@"; do
  case "$a" in
    --help|-h) usage; exit 0 ;;
    --apply) APPLY=1 ;;
    *) if [[ -z "$REPO" ]]; then REPO="$a"; else FILES+=("$a"); fi ;;
  esac
done
[[ -n "$REPO" && ${#FILES[@]} -gt 0 ]] || { usage >&2; exit 64; }
if [[ ! -d "$REPO" && -n "${WORKSPACE_REPOS:-}" && -d "$WORKSPACE_REPOS/$REPO" ]]; then REPO="$WORKSPACE_REPOS/$REPO"; fi
if [[ ! -d "$REPO" && -n "${BIDCHEX_REPOS:-}" && -d "$BIDCHEX_REPOS/$REPO" ]]; then REPO="$BIDCHEX_REPOS/$REPO"; fi
REPO="$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null)" || { echo "not a git repo: $REPO" >&2; exit 64; }
SCRATCH='(^|/)(\.env[^/]*|.*\.pem|.*\.key|credentials[^/]*|poc-[^/]*|[^/]*\.poc\.[^/]*|scratch-[^/]*|test-output\.[^/]*|[^/]*\.log)$'
bad=0
ST="$(git -C "$REPO" status --porcelain | tr -d '\r')"
for f in "${FILES[@]}"; do
  case "$f" in
    .|..|-A|-a|-u|--all|*'*'*|*'?'*|*/) echo "REFUSED $f: explicit file paths only (no ., globs or directories)"; bad=1; continue ;;
    /*|*..*) echo "REFUSED $f: path must be relative and inside the repo"; bad=1; continue ;;
  esac
  [[ "$f" =~ $SCRATCH ]] && { echo "REFUSED $f: looks like a secret or scratch file"; bad=1; continue; }
  line="$(grep -F -- " $f" <<<"$ST" | head -1 || true)"
  [[ -n "$line" ]] || { echo "REFUSED $f: no pending change (clean, ignored or misspelled)"; bad=1; continue; }
  [[ "${line:0:2}" =~ ^(UU|AA|DD|AU|UA|DU|UD)$ ]] && { echo "REFUSED $f: unresolved conflict"; bad=1; continue; }
  echo "$([[ $APPLY -eq 1 ]] && echo stage || echo would-stage) ${line:0:2} $f"
done
[[ $bad -eq 0 ]] || { echo "nothing staged"; exit 1; }
if [[ $APPLY -eq 0 ]]; then echo "DRY-RUN: rerun with --apply to stage."; exit 0; fi
git -C "$REPO" add -- "${FILES[@]}"
echo "--- staged now (must be only this group):"
git -C "$REPO" diff --cached --stat | tail -n 25
OTHER="$(git -C "$REPO" diff --cached --name-only | grep -vxF -f <(printf '%s\n' "${FILES[@]}") || true)"
[[ -z "$OTHER" ]] || { echo "WARNING: other files were already staged before this call:"; echo "$OTHER" | head -10; exit 1; }
