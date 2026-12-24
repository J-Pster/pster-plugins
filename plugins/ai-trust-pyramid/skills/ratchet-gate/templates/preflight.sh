#!/usr/bin/env bash
# Deploy-time preflight. Source it from every script that uploads code, before its first call that
# changes production:   source "$(dirname "${BASH_SOURCE[0]}")/preflight.sh" || exit 1
# Also runnable alone:  bash scripts/preflight.sh
#
# This file is identical in every repo except the REPO CONFIGURATION block.
# Honest limit: it stops stale or accidental reuse, NOT a deliberate bypass (whoever can run a deploy
# script can run the cloud commands directly). The CI Lint job and the IaC wrapper are separate layers.

# ---- REPO CONFIGURATION ------------------------------------------------------------------------
TRUST_PREFLIGHT_DEP_DIRS="{{DEP_DIRS}}"     # space-separated dirs that must hold node_modules (or a .deps-installed marker file for other ecosystems)
TRUST_PREFLIGHT_BUILD_CMDS="{{BUILD_COMMANDS}}"  # optional, separated by ';;' (empty string skips)
TRUST_PREFLIGHT_TEST_CMDS="{{TEST_COMMAND}}"     # separated by ';;'
TRUST_PREFLIGHT_BASE_REF="{{BASE_REF}}"     # branch the baseline guard compares against
TRUST_PREFLIGHT_KIT_DIR="tools/trust-kit"
# ---- END REPO CONFIGURATION --------------------------------------------------------------------

trust_preflight_fail() {
  echo "preflight: $*" >&2
  return 1 2>/dev/null || exit 1
}

trust_tree_hash() {
  {
    git rev-parse HEAD
    git status --porcelain=v1 -uall
    git diff HEAD
  } | node -e "const c=require('node:crypto');const d=[];process.stdin.on('data',x=>d.push(x)).on('end',()=>console.log(c.createHash('sha256').update(Buffer.concat(d)).digest('hex')))"
}

trust_preflight_main() {
  local root
  root="$(git rev-parse --show-toplevel 2>/dev/null)" || { trust_preflight_fail "not inside a git repository"; return 1; }
  cd "$root" || return 1

  local current
  current="$(trust_tree_hash)" || { trust_preflight_fail "could not hash the working tree"; return 1; }

  # Skip only when a previous run in this shell succeeded on exactly this tree state.
  if [ -n "${TRUST_PREFLIGHT_DONE:-}" ] && [ "$TRUST_PREFLIGHT_DONE" = "$current" ]; then
    return 0
  fi
  # A nested call with a non-matching hash while checks run would recurse: fail loud instead.
  if [ "${TRUST_PREFLIGHT_RUNNING:-}" = "1" ]; then
    trust_preflight_fail "nested preflight call while checks are running; the tree state does not match"
    return 1
  fi
  export TRUST_PREFLIGHT_RUNNING=1

  local out dir cmd status=0
  out="$(mktemp)"
  step() {
    local label="$1"
    shift
    if ! "$@" >"$out" 2>&1; then
      echo "preflight: step failed: $label" >&2
      cat "$out" >&2
      status=1
    fi
  }

  for dir in $TRUST_PREFLIGHT_DEP_DIRS; do
    [ -d "$dir/node_modules" ] || [ -f "$dir/.deps-installed" ] || step "dependencies installed in $dir" false
  done

  step "verify vendored kit" node "$TRUST_PREFLIGHT_KIT_DIR/verify-vendor.mjs"

  if ! git rev-parse --verify --quiet "$TRUST_PREFLIGHT_BASE_REF" >/dev/null; then
    trust_preflight_fail "base ref $TRUST_PREFLIGHT_BASE_REF is missing (fetch it); refusing to skip the baseline guard"
    unset TRUST_PREFLIGHT_RUNNING
    rm -f "$out"
    return 1
  fi
  step "baseline guard and ratchet" sh scripts/lint/run.sh check

  local IFS_SAVE="$IFS"
  IFS=$'\n'
  for cmd in $(printf '%s' "$TRUST_PREFLIGHT_BUILD_CMDS" | sed 's/;;/\n/g'); do
    [ -n "$cmd" ] && step "build: $cmd" sh -c "$cmd"
  done
  for cmd in $(printf '%s' "$TRUST_PREFLIGHT_TEST_CMDS" | sed 's/;;/\n/g'); do
    [ -n "$cmd" ] && step "test: $cmd" sh -c "$cmd"
  done
  IFS="$IFS_SAVE"
  rm -f "$out"
  unset TRUST_PREFLIGHT_RUNNING

  if [ "$status" -ne 0 ]; then
    trust_preflight_fail "checks failed; nothing was deployed"
    return 1
  fi

  # The checks must not have changed what is about to be deployed.
  local after
  after="$(trust_tree_hash)" || return 1
  if [ "$after" != "$current" ]; then
    trust_preflight_fail "the checks changed the working tree; the result does not describe what would be deployed"
    return 1
  fi
  export TRUST_PREFLIGHT_DONE="$after"
  return 0
}

trust_preflight_main || { trust_preflight_fail "failed"; return 1 2>/dev/null || exit 1; }
