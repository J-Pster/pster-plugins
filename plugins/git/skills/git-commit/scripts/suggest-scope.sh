#!/usr/bin/env bash
# Purpose: suggest the commit scope = deepest common module of the staged files (or of --files given paths).
# Usage: suggest-scope.sh <repo-path> [--files path...]   (default: staged files; prints scope plus the modules involved)
# Rules: leading src/ app/ lib/ is skipped; scope is the deepest shared directory (lowercase); files spread over modules give the
#        common parent or "mixed" with the module list (then consider splitting the commit). Exit: 0 ok, 1 nothing to analyse, 64 usage.
# Read-only: only `git diff --cached --name-only`.
set -euo pipefail
usage() { sed -n '2,5p' "$0" | cut -c3-; }
[[ "${1:-}" == --help || "${1:-}" == -h || -z "${1:-}" ]] && { usage; [[ -n "${1:-}" ]] && exit 0 || exit 64; }
REPO="$1"; shift
if [[ ! -d "$REPO" && -n "${WORKSPACE_REPOS:-}" && -d "$WORKSPACE_REPOS/$REPO" ]]; then REPO="$WORKSPACE_REPOS/$REPO"; fi
if [[ ! -d "$REPO" && -n "${BIDCHEX_REPOS:-}" && -d "$BIDCHEX_REPOS/$REPO" ]]; then REPO="$BIDCHEX_REPOS/$REPO"; fi
REPO="$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null)" || { echo "not a git repo: $REPO" >&2; exit 64; }
if [[ "${1:-}" == --files ]]; then shift; PATHS=("$@"); else mapfile -t PATHS < <(git -C "$REPO" diff --cached --name-only | tr -d '\r'); fi
[[ ${#PATHS[@]} -gt 0 ]] || { echo "no staged files (stage a group first, or pass --files)"; exit 1; }
printf '%s\n' "${PATHS[@]}" | awk '
  { p=$0; sub(/^(src|app|lib)\//, "", p); n=split(p, a, "/"); d=""; for (i=1;i<n;i++) d=d (i>1?"/":"") a[i]
    dirs[NR]=d; mods[(n>1? a[1] : "(root)")]++ }
  END { c=dirs[1]
        for (r=2;r<=NR;r++) { while (c != "" && index(dirs[r] "/", c "/") != 1) { s=c; sub(/\/?[^\/]*$/, "", s); c=s } }
        nm=0; for (m in mods) { nm++; list=list (list==""?"":", ") m }
        if (c == "") { if (nm==1) print "scope: " tolower(list) "\nmodules: " list; else print "scope: mixed (consider splitting the commit)\nmodules: " list }
        else { k=split(c, b, "/"); print "scope: " tolower(b[k]) "\nmodules: " list "\ncommon dir: " c } }'
