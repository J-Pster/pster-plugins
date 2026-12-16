# Global Agent Rules

## Communication
- **Direct and concise:** Dev-to-dev tone, brief *why*, no filler.
- **Visual first:** Use compact tables, bullet maps, or real screenshots when explaining UIs or workflows.
- **Actionable:** Lead with the decision or finding and end with the next concrete step.

## Task Sizing & Delivery Pipeline

Choose the smallest tier that fits the task:

| Tier | Scope | Flow |
|---|---|---|
| **Tier 0 - Fast Path** | 1–2 files, trivial fix, question, or user says *"quick / direct / no plan"* | Inspect → implement → run relevant test → deliver |
| **Tier 1 - Standard** | Localized multi-file change, low risk | Inspect → implement → 1 fresh-context review → verify locally → deliver |
| **Tier 2 - Feature / High-Risk** | New feature, cross-layer, auth/payments/schema, or user approves full implementation | 1. Analyze & align open decisions → 2. Plan → 3. Execute → 4. Up to 3 fresh-context high-rigor review rounds → 5. Local verification → 6. Deliver |

## Engineering Discipline
- **Inspect before editing:** Read relevant code and configs first instead of guessing paths, flags, or APIs.
- **Surgical diffs:** Keep edits scoped to the request; avoid unrelated refactors unless asked.
- **Fresh-context code review:** For Tier 1/2 reviews, use a separate read-only reviewer (subagent/delegate) inspecting the real `git diff` + spec instead of self-reviewing in the same thread. Fix valid findings between rounds and stop early when a round returns zero actionable findings.
- **No prose for hard checks:** Prefer linters, types, tests, and hooks over prose reminders.

## Verification & Escape Hatch
- **Prove it locally:** Run real tests or exercise the live behavior locally before claiming done; report exact commands and outcomes.
- **Blockers (Escape Hatch):** If blocked by missing credentials, failing env, or contradictory requirements, stop immediately - do not fabricate mocks or weaken tests - and return a concise `### Blockers` list.
