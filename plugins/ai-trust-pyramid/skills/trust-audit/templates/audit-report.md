# Audit report: {{AREA}}

Auditor: {{AUDITOR_NAME}} | Date: {{DATE}} | Row prefix: {{ROW_PREFIX}} | Scope: {{PATHS_OR_REPOS_READ}}

Not verified by the orchestrator except where noted. Read-only: nothing in the repository was changed.

## Measurements

| Probe | Result |
|---|---|
| Prose sources read | {{SOURCE_COUNT}} ({{SOURCE_LIST_OR_POINTER}}) |
| Candidate rule lines (inventory-prose) | {{CANDIDATE_COUNT}} |
| Rules after atomizing | {{RULE_COUNT}} |
| Mechanisms found (detect-enforcement) | {{MECHANISM_COUNT}} |
| Frozen violations already in a baseline | {{FROZEN_TOTAL_OR_NONE}} |

## Rules

Status is `none`, `partial: <exact gap>`, `enforced: <mechanism>` or `prose-by-design: <reason>`. Every row has a real `file:line` source.

| # | Rule | Source (file:line) | Status | Best enforcement | Effort (S/M/L) | Risk if violated (H/M/L) |
|---|---|---|---|---|---|---|
| {{ROW_PREFIX}}1 | {{RULE_SHORT}} | {{FILE}}:{{LINE}} | {{STATUS}} | {{LEVEL_AND_MECHANISM}} | {{EFFORT}} | {{RISK}} |

## Hooks and checks that exist today, and what each enforces

| Mechanism | Path | Matches | Does NOT match | Wired where |
|---|---|---|---|---|
| {{MECHANISM}} | {{PATH}} | {{WHAT_IT_CATCHES}} | {{WHAT_IT_MISSES}} | {{HOOK_CI_OR_NOWHERE}} |

## Rules confirmed enforced (do not recheck)

| Rule | Mechanism | Wired where | Evidence |
|---|---|---|---|
| {{RULE_SHORT}} | {{MECHANISM_NAME}} | {{WHERE}} | {{CONFIG_LINE_OR_FAILING_RUN}} |

## Notes for the orchestrator

- Stale or dead pieces: {{ORPHAN_HOOKS_UNUSED_ALLOWLIST_ENTRIES_OR_NONE}}
- Contradictions between sources: {{ROW_IDS_AND_SOURCES_OR_NONE}}
- Out-of-scope observations: {{OBSERVATIONS_OR_NONE}}
- Not seen (repos or folders this audit could not read): {{LIST_OR_NONE}}
