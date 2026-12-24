# Survivor triage

Every surviving or uncovered mutant ends in exactly one state:

| State | Meaning | Record |
|---|---|---|
| KILL | a new or strengthened test now kills it | test id, red-green proof |
| EQUIVALENT | no input can tell the mutant from the original | mutant id and a one-line argument |
| ARID | killable but not worth it (logging, metrics, message text, retry constants) | the node kind and the behavior left unasserted |
| DEFER | needs a named human decision | who decides |
| UNRESOLVED | equivalence uncertain | neither equivalent nor a gap; revisit |

## Before calling a mutant EQUIVALENT (all five)

1. Type context: what values can the expression hold, per the types?
2. Reachability from types and control flow, not from test coverage.
3. Downstream consumption: does any consumer observe the difference?
4. Semantic comparison over all inputs, not just the tested ones.
5. Try to write a distinguishing input. If you find one, that input is the test to write.

In TypeScript, `>` vs `>=` is never equivalent unless unreachability is proven from types; unsigned-integer arguments
(`x > 0` equals `x != 0`) do not apply to JS numbers. Common true equivalents: logger-gated conditionals, unreachable
loop bounds, optional chaining on values guaranteed non-null, identity operations, idempotent clamps. Promote to
"likely equivalent" only after two targeted kill attempts failed. When an LLM judges equivalence, treat "unsure" as
not equivalent.

## Killing a survivor

- Kill with a boundary example (exactly the limit, the same millisecond, the empty list, the last index), taken from
  the requirement, never from the mutated operator itself.
- Confirm with a scoped rerun (`--mutate file:line-range`) that the mutant flips from Survived to Killed and nothing else
  regresses.
- Cluster first: one boundary test often kills several mutants on the same line or function.
- Survivors in Tier 0 code are investigated immediately as potential bugs: confirmed (write the PoC test), likely,
  dead code (goes to cleanup), or weak test only. A defect introduced by a mutant is not proof the original code is
  vulnerable.
