## Rule table

Paste this section into `{{INSTRUCTION_FILE}}` (CLAUDE.md or AGENTS.md). It pairs every rule with the thing that enforces it. A rule with no enforcement is a request, not a rule.

| Rule | Source (file:line) | Level | Enforcement (check id or path) | Status | Reason if prose |
|---|---|---|---|---|---|
| {{RULE_SHORT}} | {{SOURCE_FILE}}:{{LINE}} | {{L1_L2_L3_L4}} | {{CHECK_ID_OR_PATH}} | {{STATUS}} | {{REASON_OR_DASH}} |

### Status vocabulary

- `enforced`: a deterministic check fails when the rule is broken. The Enforcement cell names it, and a deliberate violation was shown to fail it.
- `partial`: a check covers part of the rule. Say the exact gap in the Enforcement cell ("catches direct calls, not wrappers").
- `none`: nothing enforces it yet. Every `none` row has an owner and a plan step.
- `prose-by-design`: only judgment can apply it (taste, product choice, tone, reasoning order). The last cell must say why no check can exist and name the cheap partial if there is one.

### Example rows (replace with the repo's own)

| Rule | Source | Level | Enforcement | Status | Reason if prose |
|---|---|---|---|---|---|
| Never push unless asked | CLAUDE.md:12 | L2 | agent-guard rule `git-push` | enforced | - |
| Money is integer cents, parsed once at the boundary | CLAUDE.md:30 | L1 + L2 | `parseCents()` plus lint rule `no-raw-cents-conversion` | enforced | - |
| Public routes must be open at the gateway | docs/api.md:8 | L3 | contract test `gateway-contract.spec` | enforced | - |
| Keep functions small and named by domain | CLAUDE.md:44 | L4 | review lens `design` of pyramid-reviewer | prose-by-design | Taste, no observable signature |
| Add a regression test for every bug fix | CONTRIBUTING.md:5 | L3 | none | none | Plan step 6.4 |

### Maintenance rules

1. When a correction happens twice, fix it at the highest level that works in the same change, and update the row. Do not add a prose line.
2. Drop a row, and its prose, once the mistake can no longer occur (the type forbids it, the dependency is gone).
3. A `prose-by-design` row without a reason is a bug. A row whose check id does not exist is a bug. Run `rule-table-check` from the `trust-audit` skill to find both.
4. Keep this table short. It lists rules, not explanations: the explanation lives next to the check (its message and its test).
