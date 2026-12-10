#!/usr/bin/env bash
# Purpose: validate a commit message: "[TASK-ID] <emoji> <type>(<scope>): <description>" (task id optional), gitmoji matches type,
#          subject <= 72 chars, imperative-ish lowercase start, no trailing period, no AI attribution or Co-Authored-By.
# Usage: lint-message.sh "<message>"   (subject plus optional body; or pass the message on stdin with "-")   [--help]
# Only AI-attribution lines are blocked (Co-Authored-By naming an AI, "Generated with ..." footers); the words claude/anthropic elsewhere are fine.
# Exit: 0 valid, 1 invalid (reasons printed), 64 usage. Read-only: never touches git.
set -euo pipefail
usage() { sed -n '2,6p' "$0" | cut -c3-; }
case "${1:-}" in --help|-h) usage; exit 0 ;; "") usage >&2; exit 64 ;; esac
[[ $# -eq 1 ]] || { usage >&2; exit 64; }
export LC_ALL=C.UTF-8
if [[ "$1" == "-" ]]; then MSG="$(cat)"; else MSG="$1"; fi
SUBJECT="$(head -1 <<<"$MSG" | tr -d '\r')"
VS16="$(printf '\xef\xb8\x8f')"
declare -A EMOJI=( [✨]=feat [🐛]=fix [♻]=refactor [⚡]=perf [✅]=test [📝]=docs [💄]=style [🔧]=chore [📦]=build [👷]=ci
  [🔒]=security [🔥]=remove [🚚]=move [⬆]=deps [⬇]=deps [⏪]=revert [💥]=breaking [🎉]=init [🚧]=wip )
errs=()
rest="$SUBJECT"
[[ "$rest" =~ ^\[[A-Z]+-[0-9]+\]\  ]] && rest="${rest#* }"
emoji="${rest%% *}"; after="${rest#* }"; emoji="${emoji//$VS16/}"
if [[ -z "${EMOJI[$emoji]:-}" ]]; then errs+=("missing or unknown gitmoji at start (after optional [TASK-123])")
else
  want="${EMOJI[$emoji]}"
  if [[ "$after" =~ ^([a-z]+)(\(([a-z0-9._/-]+)\))?!?:\ (.+)$ ]]; then
    type="${BASH_REMATCH[1]}"; desc="${BASH_REMATCH[4]}"
    [[ "$type" == "$want" ]] || errs+=("emoji $emoji means '$want' but type is '$type'")
    [[ "$desc" != *. ]] || errs+=("description must not end with a period")
    [[ "$desc" =~ ^[A-Z] ]] && errs+=("description should start lowercase (imperative)")
  else errs+=("expected '<type>(<scope>): <description>' after the emoji"); fi
fi
len="${#SUBJECT}"; [[ $len -le 72 ]] || errs+=("subject is $len chars (max 72)")
# Block ONLY AI-attribution lines (trailers and footers), never the words claude/anthropic in the subject or prose.
AI_NAMES='claude|anthropic|copilot|chatgpt|openai|\bgpt\b|gemini|codex|cursor|devin|\bai\b|\bllm\b|noreply@anthropic\.com'
if grep -qiE "^[[:space:]]*co-authored-by:.*($AI_NAMES)" <<<"$MSG" \
  || grep -qiE '^[[:space:]]*(🤖[[:space:]]*)?(generated|created|written|authored|assisted)[[:space:]]+(with|by)[[:space:]]+\[?(claude|anthropic|copilot|chatgpt|gpt|gemini|codex|cursor|an? (ai|llm)|ai\b)' <<<"$MSG" \
  || grep -qE '^[[:space:]]*🤖' <<<"$MSG"; then
  errs+=("AI attribution line (Co-Authored-By naming an AI, 'Generated with ...') is forbidden")
fi
if [[ ${#errs[@]} -eq 0 ]]; then echo "OK ($len chars): $SUBJECT"; exit 0; fi
echo "INVALID: $SUBJECT"; for e in "${errs[@]}"; do echo "  - $e"; done; exit 1
