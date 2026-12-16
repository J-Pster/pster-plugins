---
name: my-atomic-skill
description: Perform <specific action> on <target domain>. Use when <primary trigger>; avoid for <near-miss exclusion>.
# Add for side-effect or manual-only workflows (deploy, commit, prod DB, messaging):
# disable-model-invocation: true
---

# <Skill Title>

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On non-Claude harnesses, resolve `references/`, `scripts/`, and `assets/` relative to this file.

One-sentence summary of what this skill does and its exact scope boundary.

## Hard Rules

- **Always:** Run `<exact deterministic check>` before declaring completion.
- **Ask First:** Confirm before <destructive or external side effect>.
- **Never:** <anti-pattern>; instead <preferred deterministic path> (because <reason>).

## Workflow

1. **Inspect:** Run `node "${CLAUDE_SKILL_DIR}/scripts/check.mjs" --target . --json` (or inspect target state deterministically).
2. **Consult (only if needed):** Read `references/domain-rules.md` when handling <edge case>.
3. **Execute:** Apply the minimal change following the chosen freedom tier (exact command, parameterized template, or heuristic checklist).
4. **Verify:** Re-run the check script and confirm exit code `0`.

## Verification Before Finishing

1. Deterministic check passes with 0 errors.
2. Output matches expected schema/format with no unintended side effects.
3. **Escape hatch:** If required credentials, files, or decisions are missing, stop and report `### Blockers`.
