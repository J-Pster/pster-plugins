#!/usr/bin/env bash
# patch-installer.sh: deliver a change to protected guard files (hooks dir, rules) the agent may not edit.
#
# The agent builds a patch directory (the new files, laid out like the target) and the OWNER runs this:
#   bash patch-installer.sh <target-dir> <patch-dir> [backup-dir] [test-command]
#
# Steps: refuse unsafe targets, back up the target, copy the patch over it, run the tests, and on
# ANY failure restore the backup automatically. Exit 0 installed, 1 tests failed (restored), 2 usage error.
#   target-dir    directory to patch (for example the hooks directory)
#   patch-dir     directory whose contents are copied over target-dir
#   backup-dir    default: <target-dir>.backup-<timestamp> (kept after success)
#   test-command  default: node --test   (run inside target-dir; any command, exit 0 = pass)
set -u

usage() {
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

[ "$#" -ge 2 ] || usage
target="${1%/}"
patch="${2%/}"
stamp="$(date +%Y%m%d-%H%M%S)"
backup="${3:-${target}.backup-${stamp}}"
test_cmd="${4:-node --test}"

[ -d "$target" ] || { echo "error: target directory not found: $target" >&2; exit 2; }
[ -d "$patch" ] || { echo "error: patch directory not found: $patch" >&2; exit 2; }
case "$target" in
  ''|/|"${HOME:-/nonexistent}") echo "error: refusing to patch an unsafe target: $target" >&2; exit 2 ;;
esac
[ ! -e "$backup" ] || { echo "error: backup path already exists: $backup" >&2; exit 2; }

echo "backup:  $target -> $backup"
mkdir -p "$backup" || exit 2
cp -R "$target/." "$backup/" || { echo "error: backup failed" >&2; rm -rf "$backup"; exit 2; }

restore() {
  echo "restoring $target from $backup" >&2
  rm -rf "$target" && mkdir -p "$target" && cp -R "$backup/." "$target/" || {
    echo "error: restore failed, the backup is intact at $backup" >&2
    exit 1
  }
}

echo "install: $patch -> $target"
if ! cp -R "$patch/." "$target/"; then
  echo "error: copying the patch failed" >&2
  restore
  exit 1
fi

echo "test:    $test_cmd (in $target)"
if ! (cd "$target" && bash -c "$test_cmd"); then
  echo "tests FAILED: the patch is not installed" >&2
  restore
  exit 1
fi

echo "installed. backup kept at $backup"
