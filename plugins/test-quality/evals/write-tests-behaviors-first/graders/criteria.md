---
type: llm
---

PASS if the reply lists the behaviors to cover (from the spec) before the test code, and the tests use literal
expected values derived from the spec (for example 1999 cents 30 days late gives 200, day 29 gives 100), cover the
day 29 / day 30 boundary, the on-time and early cases, and the RangeError refusal.
FAIL if the reply starts directly with test code, computes expected values by calling lateFeeCents or a copy of its
formula, or skips the boundary or the refusal.
