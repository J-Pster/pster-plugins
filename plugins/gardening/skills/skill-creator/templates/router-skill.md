---
name: my-domain-router
description: Handle <domain> workflows (<mode1>, <mode2>, <mode3>) with script-first validation and scoped references.
---

# <Domain> Router

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On non-Claude harnesses, resolve `references/`, `scripts/`, and `templates/` relative to this file.

Single entry-point skill for `<domain>`. Keeps startup metadata compact while loading mode-specific references on demand.

## Hard Rule: Script First

Run the deterministic check before judging or editing target files:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/domain-lint.mjs" --target . --json
```

## Mode Router

Select one mode and read ONLY its matching L3 reference(s):

| Mode | When to Use | Read First (L3) |
|---|---|---|
| **`<mode1>`** | <clear trigger condition> | `references/<mode1>.md` |
| **`<mode2>`** | <clear trigger condition> | `references/<mode2>.md`, `templates/<tpl>.md` |
| **`<mode3>`** | <clear trigger condition> | `references/<mode3>.md` |

## Execution Workflows

### 1. `<mode1>`
1. Run `domain-lint.mjs` to gather baseline facts.
2. Read `references/<mode1>.md`.
3. Execute the procedure and capture evidence.
4. Re-run `domain-lint.mjs` to confirm zero regressions.

### 2. `<mode2>`
1. Inspect target config and read `references/<mode2>.md`.
2. Scaffold from `templates/<tpl>.md`.
3. Apply minimal edits within scope.
4. Verify with `domain-lint.mjs --strict`.

### 3. `<mode3>`
1. Read `references/<mode3>.md`.
2. Run verification checks and report ranked findings.
3. Fix confirmed issues or report blockers.
4. Re-verify end to end.

## Verification Before Finishing

1. `domain-lint.mjs --strict` exits `0`.
2. Every edited path, link, and command is verified on disk.
3. **Escape hatch:** If scope or prerequisites are missing, stop and list `### Blockers`.
