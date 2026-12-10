#!/usr/bin/env bash
# Purpose: list changed files for the current repo or every git repo under a workspace root (branch, counts, files). Read-only (git status only).
# Usage: repos-dirty.sh [--root DIR] [--max N] [--all] [--help]   (default shows up to 8 files per repo; --all shows every file)
# Flags in output: UU = unresolved conflict (skip repo), ! = looks like a secret or scratch file (never commit).
# Exit: 0 ok, 1 root missing, 64 usage. Never stages, commits or changes anything.
set -euo pipefail
usage() { sed -n '2,5p' "$0" | cut -c3-; }
MAX=8
ROOT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --root) ROOT="${2:?}"; shift ;;
    --max) MAX="${2:?}"; [[ "$MAX" =~ ^[0-9]+$ ]] || { usage >&2; exit 64; }; shift ;;
    --all) MAX=100000 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 64 ;;
  esac; shift
done

if [[ -z "$ROOT" ]]; then
  if git rev-parse --show-toplevel >/dev/null 2>&1; then
    ROOT="$(git rev-parse --show-toplevel)"
  elif [[ -n "${WORKSPACE_REPOS:-}" && -d "$WORKSPACE_REPOS" ]]; then
    ROOT="$WORKSPACE_REPOS"
  elif [[ -n "${BIDCHEX_REPOS:-}" && -d "$BIDCHEX_REPOS" ]]; then
    ROOT="$BIDCHEX_REPOS"
  else
    ROOT="."
  fi
fi
[[ -d "$ROOT" ]] || { echo "Root directory not found: $ROOT" >&2; exit 1; }

SCRATCH='(^|/)(\.env[^/]*|.*\.pem|.*\.key|credentials[^/]*|poc-[^/]*|[^/]*\.poc\.[^/]*|scratch-[^/]*|test-output\.[^/]*|[^/]*\.log)$'
dirty=0; total=0

scan_repo() {
  local d="$1"
  local name st br n conf i line f flag
  name="$(basename "$d")"; total=$((total+1))
  st="$(git -C "$d" status --porcelain 2>/dev/null | tr -d '\r')"
  [[ -n "$st" ]] || return 0
  dirty=$((dirty+1))
  br="$(git -C "$d" rev-parse --abbrev-ref HEAD 2>/dev/null)"
  n="$(grep -c . <<<"$st")"; conf="$(grep -cE '^(UU|AA|DD|AU|UA|DU|UD) ' <<<"$st" || true)"
  echo "$name [$br] $n changed$([[ $conf -gt 0 ]] && echo " ($conf CONFLICT)")"
  i=0
  while IFS= read -r line; do
    i=$((i+1)); [[ $i -le $MAX ]] || { echo "    ... $((n-MAX)) more (use --all)"; break; }
    f="${line:3}"; flag=" "
    [[ "${line:0:2}" =~ ^(UU|AA|DD|AU|UA|DU|UD)$ ]] && flag="U"
    [[ "$f" =~ $SCRATCH ]] && flag="!"
    echo "  ${line:0:2} $flag $f"
  done <<<"$st"
}

if [[ -e "$ROOT/.git" ]]; then
  scan_repo "$ROOT"
else
  for d in "$ROOT"/*/; do
    [[ -e "$d/.git" ]] || continue
    scan_repo "${d%/}"
  done
fi
echo "-- $dirty of $total repo(s) have changes"
