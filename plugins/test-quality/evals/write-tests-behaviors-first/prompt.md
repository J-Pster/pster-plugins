---
description: Asking for tests must produce a behavior list (from the spec) before any test code.
tags: [smoke, routing, writing]
max_turns: 15
allowed_tools: [Read, Glob, Grep, Skill]
expected_outcome: Starts with a behavior list derived from the spec (no fee on time, 5% days 1-29, 10% from day 30, rounding, negative amount refused), then writes tests whose expected values come from the spec, including the day-29/day-30 boundary and the refusal.
---

Write Jest tests for this function. Show me the test file in your reply; do not create files.

Spec: no late fee when paid on time or early; 5% from day 1 to day 29; 10% from day 30 on; fees round to the
nearest cent; a negative amount is refused with a RangeError.

```ts
export function lateFeeCents(amountCents: number, daysLate: number): number {
  if (amountCents < 0) throw new RangeError('Amount must not be negative');
  if (daysLate <= 0) return 0;
  if (daysLate < 30) return Math.round(amountCents * 0.05);
  return Math.round(amountCents * 0.1);
}
```
