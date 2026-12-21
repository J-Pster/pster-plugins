#!/usr/bin/env bash
# Purpose: lint a folder of proof screenshots BEFORE uploading or attaching them.
# Usage:   check-shots.sh <dir> [--max-mb N]      (default max 10 MB per file)
# Checks:  name matches <scope>-NN-slug.png (lowercase, e.g. eng123-02-availability-grid.png or checkout-01-cart.png);
#          no login/switch/auth screens in the name (login, signin, sign-in, switch, dev-login, org-picker, password);
#          real PNG (magic bytes); under the size limit; numbering per scope starts at 01 and has no gaps or duplicates.
# Output:  one line per file (ok or the problem), then a summary. Exit 0 = clean, 3 = problems found, 2 = bad dir, 64 = usage.
# Never: modifies, renames, deletes or uploads anything. A name check cannot see the pixels: still eyeball each shot for login screens and PII.
set -uo pipefail
case "${1:-}" in -h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;; "") echo "usage: check-shots.sh <dir> [--max-mb N]" >&2; exit 64 ;; -*) echo "unknown arg: $1" >&2; exit 64 ;; esac
DIR="$1"; shift; MAXMB=10
while [ $# -gt 0 ]; do case "$1" in --max-mb) MAXMB="${2:?}"; shift 2 ;; *) echo "unknown arg: $1" >&2; exit 64 ;; esac; done
[[ "$MAXMB" =~ ^[0-9]+$ ]] || { echo "--max-mb must be an integer" >&2; exit 64; }
[ -d "$DIR" ] || { echo "not a directory: $DIR" >&2; exit 2; }
shopt -s nullglob; BAD=0; N=0; declare -A SEEN=()
for f in "$DIR"/*.png; do
  b="$(basename "$f")"; N=$((N+1)); P=()
  [[ "$b" =~ ^([a-z][a-z0-9]*)-([0-9]{2})-[a-z0-9]+(-[a-z0-9]+)*\.png$ ]] && { T="${BASH_REMATCH[1]}"; NUM=$((10#${BASH_REMATCH[2]})); } || { P+=("name must be <scope>-NN-slug.png"); T=""; NUM=0; }
  case "$b" in *login*|*signin*|*sign-in*|*switch*|*org-picker*|*password*) P+=("auth/switch screen in name: delete it, never attach") ;; esac
  [ "$(head -c 8 "$f" | od -An -tx1 | tr -d ' \n')" = "89504e470d0a1a0a" ] || P+=("not a real PNG")
  SZ="$(wc -c < "$f" | tr -d ' ')"; [ "$SZ" -le $((MAXMB*1024*1024)) ] || P+=("larger than ${MAXMB} MB ($SZ bytes)")
  if [ -n "$T" ]; then
    k="$T:$NUM"; [ -z "${SEEN[$k]:-}" ] || P+=("duplicate number $NUM for $T"); SEEN[$k]=1
  fi
  if [ ${#P[@]} -eq 0 ]; then printf '%-52s ok (%s KB)\n' "$b" $((SZ/1024)); else BAD=$((BAD+1)); printf '%-52s PROBLEM: %s\n' "$b" "$(IFS=';'; echo "${P[*]}")"; fi
done
[ "$N" -gt 0 ] || { echo "no .png files in $DIR"; exit 3; }
for t in $(printf '%s\n' "${!SEEN[@]}" | cut -d: -f1 | sort -u); do
  max=0; cnt=0; for k in "${!SEEN[@]}"; do [ "${k%%:*}" = "$t" ] && { cnt=$((cnt+1)); n="${k##*:}"; [ "$n" -gt "$max" ] && max="$n"; }; done
  [ "$max" -eq "$cnt" ] || { BAD=$((BAD+1)); echo "numbering gap for $t: $cnt files but highest number is $max (must run 01..$cnt)"; }
done
[ "$BAD" -eq 0 ] && { echo "SHOTS OK ($N files)"; exit 0; }
echo "$BAD problem(s) in $N files: fix before upload"; exit 3
