# Slice comment template

Post one per slice, on the task or pull request that tracks the burn-down. Keep it short.

---

**Slice:** `{{SLICE_PATH}}` ({{N}} files)

**Automatic pass:** `burn-down.mjs` on {{N}} files, rules `{{SAFE_RULES}}`. Result: committed / rolled back ({{REASON}}).

**Hand sweep:** {{N}} hits in {{RULES}} fixed at the root cause. Real bugs found: {{NONE_OR_LIST}} (regression test: `{{TEST_FILE}}`).

| Rule | Before | After | Delta |
|---|---|---|---|
| {{RULE_1}} | {{B1}} | {{A1}} | {{D1}} |
| {{RULE_2}} | {{B2}} | {{A2}} | {{D2}} |
| **Total (like-for-like)** | {{TB}} | {{TA}} | {{TD}} |

**Commit:** `{{SHA}}` (or: not committed, owner has not asked).

**Verification:** typecheck ok, lint ok, `update` ok, touched tests ok, build ok, full suite ok (run alone).

**Left frozen on purpose:**

| Rule | Hits | Why |
|---|---|---|
| {{RULE}} | {{N}} | {{REASON}} |

**Next slice:** `{{NEXT_PATH}}` (safe-fix yield {{Y}}, churn {{C}}).
