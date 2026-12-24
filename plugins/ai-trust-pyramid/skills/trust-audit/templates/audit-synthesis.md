# Trust audit synthesis: {{PROJECT_NAME}}

Date: {{DATE}} | Reports merged: {{REPORT_LIST}} | Total rules: {{RULE_TOTAL}} ({{ENFORCED}} enforced, {{PARTIAL}} partial, {{NONE}} none, {{PROSE}} prose-by-design)

Not verified by the orchestrator except where noted. Row ids are kept from the area reports (B#, C#, P#) so every line traces back to its source report.

## Headline

{{TWO_OR_THREE_SENTENCES_WHAT_IS_ENFORCED_WHAT_IS_ONLY_PROSE_AND_THE_BIGGEST_GAP}}

## Verified false alarms

Claims an auditor made that the orchestrator checked and found wrong, with the residual gap that remains. Keep this section even when it is empty ("none found") so the reader knows the discipline ran.

| Row | Claim | How verified | Result | Residual gap |
|---|---|---|---|---|
| {{ROW_ID}} | {{CLAIM}} | {{COMMAND_OR_FILE_CHECKED}} | {{WHAT_WAS_FOUND}} | {{WHAT_STILL_HAS_NO_CHECK}} |

## Waves

Order inside each wave: risk first, then effort. Each row keeps its original id.

### Wave A: agent guardrails (hooks and guard rules)

| Row | Rule | Level | Effort | Risk |
|---|---|---|---|---|
| {{ROW_ID}} | {{RULE_SHORT}} | {{LEVEL}} | {{EFFORT}} | {{RISK}} |

### Wave B: security and data invariants in code

| Row | Rule | Level | Effort | Risk |
|---|---|---|---|---|
| {{ROW_ID}} | {{RULE_SHORT}} | {{LEVEL}} | {{EFFORT}} | {{RISK}} |

### Wave C: product and UI consistency as ratchets

| Row | Rule | Level | Effort | Risk |
|---|---|---|---|---|
| {{ROW_ID}} | {{RULE_SHORT}} | {{LEVEL}} | {{EFFORT}} | {{RISK}} |

### Wave D: prose that contradicts code or other prose

| Row | Contradiction | Sources | Owner decision needed |
|---|---|---|---|
| {{ROW_ID}} | {{WHAT_DISAGREES}} | {{FILE_LINE_A}} vs {{FILE_LINE_B}} | {{DECISION_ID}} |

## Suggested order

1. Wave A ({{N}} items, about {{EFFORT_TOTAL}}): one hooks module, owner decides how hooks and settings are protected.
2. Wave B effort-S items ({{N}}).
3. Wave B effort-M contract tests ({{N}}).
4. Wave D decisions ({{N}}): cheap, and they unblock every worker that reads stale prose.
5. Wave C folded into burn-down ({{N}} rules): freeze, then shrink in measured slices.

The orchestrator confirms this order with the owner before the plan is written.

## Owner decisions

Listed in `owner-decisions.md` ({{DECISION_COUNT}} items). The auditors decided none of them. Items that block a wave: {{DECISION_IDS_AND_WAVES}}.

## Hooks and checks that exist today

{{MERGED_MECHANISM_MAP_FROM_ALL_REPORTS_WITH_ORPHANS_MARKED}}

## Not seen

Repositories, folders or stores no auditor could read: {{LIST_OR_NONE}}. Coverage only reports what it can see; these stay on the known-uncovered list.
