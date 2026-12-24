# Survivor triage: <spec> (<test name or "whole file">)

Command: `node $P probe ...` (paste it; `P` as defined in `SKILL.md`)
Result: <mutants> mutants, KILLED <n>, KILLED_RUNTIME <n>, KILLED_SNAPSHOT <n>, SURVIVED <n>, NO_COVERAGE <n>, INVALID <n>, TIMEOUT <n>; targetNotCovered <true|false>
Refactor check: `node $P refactor ...` -> <STAYED_GREEN all | CHANGE_DETECTOR: list>

| Mutant | Where | Mutation | Label | Evidence or argument | Action |
|---|---|---|---|---|---|
| M3 | `src/x.ts:37` | `<` -> `<=` | RELEVANT | the 30-day boundary is in the spec, no test sits on it | add the 29/30 pair to the table test |
| M7 | `src/x.ts:52` | statement removed: `this.statsd.increment('fees')` | ARID | metrics only | propose `arid: \bstatsd\.` for the owner to add to `.test-quality/break-probe.json` |
| M9 | `src/x.ts:60` | `return value replaced by 0` | EQUIVALENT proposed | value is always 0 here because ... | for the separate reviewer (A4) |

Labels: RELEVANT, EQUIVALENT (proposed only; decided by a reviewer who did not write the test), SUPERFLUOUS,
UNREACHABLE, ARID. STOP after three failed attempts on one survivor: `STOP: <reason>`.
