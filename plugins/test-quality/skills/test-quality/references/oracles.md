# Stronger oracles: property, model, metamorphic, differential, golden

When a literal expected value is not enough, or not known. Versions checked 2026-12; re-check with Context7 before adding a dependency (owner decision).

## Property-based testing with fast-check

- Versions (npm registry, checked 2026-12-12): `latest` is **fast-check 4.11.0** (2026-11-21); `next` is **5.0.0-beta.2** (2026-12-11). BidChex already depends on it: backend `4.11.0`, frontend and mobile `^4.11.0` (`package.json`); a new dependency is still an owner decision.
- v5 changes, checked with Context7 against the fast-check codemod README (still a beta, so check with Context7 again before use): `fc.check` is removed (codemod `v5/checkToAssert` replaces it with `fc.assert(prop, { noDefaultPlugins: true })`, which reports without throwing), and `property` is renamed to `asyncProperty` (codemod `v5/propertyToAsyncProperty`, available from 4.11.0, which also makes the asserting test `async`). Run a codemod with `npx @fast-check/codemod@latest <transform> <path>` (Node 22.12+; `--dry --print` to preview). Other 4.11 additions (global plugins `'pre'`/`'post'`, sync predicates on `asyncProperty`) come from the 4.11 release post (https://fast-check.dev/blog/2026/12/09/whats-new-in-fast-check-4-11-0/) and were not re-verified.
- Integrations (npm registry, 2026-12-12): `@fast-check/vitest` 0.6.2 (`test.prop([...])`) has the peer range `vitest ^4.1.0 || ^5.0.0`, so it does **not** fit the BidChex frontend's Vitest 3.2.7; there, call `fc.assert(fc.property(...))` inside a plain `it`. `@fast-check/jest` 3.0.1 (peer `@jest/globals >=25.5.2`) fits backend and mobile Jest.
- Determinism: each failure prints `{ seed, path, endOnFailure }`. Pasting it into `fc.assert(prop, { seed, path, endOnFailure: true })` replays the **shrunk** counterexample. `numRuns` defaults to 100 (https://github.com/dubzzz/fast-check/blob/main/website/docs/tutorials/quick-start/read-test-reports.md). For gates, fix the `seed` in CI, or log it and convert every found counterexample into a pinned example test.
- Property families that catch real bugs: **round-trip** (`parse(format(x)) == x`, encrypt/decrypt, DTO serialize/deserialize), **invariants/postconditions** (a total is never negative, the output is sorted, the length is preserved), **idempotence** (`f(f(x)) == f(x)`: webhook and SQS handlers, which the workspace rules require to be idempotent), **commutativity/associativity** of money aggregation, and **oracle comparison** (below).

```ts
// @fast-check/vitest form (Vitest 4.1+); on the frontend's Vitest 3.2 use fc.assert(fc.property(...)) in an it()
import { test, fc } from '@fast-check/vitest';
test.prop([fc.array(fc.integer({ min: 0, max: 1_000_000 }))])(
  'splitting a payout never creates or loses cents',
  (cents) => {
    const parts = splitPayout(cents.reduce((a, b) => a + b, 0), 3);
    return parts.reduce((a, b) => a + b, 0) === cents.reduce((a, b) => a + b, 0);
  },
);
```

## Model-based (stateful) testing

`fc.commands([...])` plus `fc.modelRun(setup, cmds)` (or `fc.asyncModelRun` for async systems) generates random **sequences** of operations. Each command has `check(model)` (is it allowed in this state?), `run(model, real)` (apply it to both and assert they agree) and `toString()` for reports. Failing sequences shrink to a minimal reproduction (https://github.com/dubzzz/fast-check/blob/main/website/docs/advanced/model-based-testing.md). This is the strongest affordable oracle for state machines: invoice and payment status, bid workflows, carts, permissions caches. Cost: one simple in-memory model per system. It complements the inventory's "state fields with transitions" row: the model *is* the transition table, executed.

## Metamorphic testing

When the exact expected output is unknown (search ranking, report aggregation, ML or LLM outputs, geometry, pricing with many inputs), assert a **relation** between runs: adding a filter never adds results; reordering the input rows gives the same totals; doubling all prices doubles the total; a no-op edit leaves the output unchanged (Hillel Wayne, https://www.hillelwayne.com/post/metamorphic-testing/; Chen et al., ACM CSUR, https://dl.acm.org/doi/10.1145/3143561, which notes MT also works when an oracle exists). Combined with fast-check generators, the inputs come for free.

## Differential testing

Run two implementations on the same generated inputs and require equal outputs: the old versus the new implementation during a refactor, a slow obvious reference versus a fast optimized one, the TS SDK versus the backend validator for a shared format (this is also the "contract test where two repos share a format" rule). Under fast-check: `fc.property(arb, x => deepEqual(oldImpl(x), newImpl(x)))`. For refactors this is the cheapest strong oracle, because the oracle is free.

## Approval / golden / snapshot testing done right

Snapshots detect change, not wrongness. If a bug existed when the snapshot was recorded, the snapshot enshrines it. Rules that keep them load-bearing (Jest's snapshot docs, "Best Practices" and "Property Matchers", https://jestjs.io/docs/snapshot-testing; Kent C. Dodds, https://kentcdodds.com/blog/effective-snapshot-testing):
- small and **inline** (`toMatchInlineSnapshot`), reviewable in the PR diff;
- volatile fields replaced by property matchers (`expect.any(Date)`) or a pinned clock and ID;
- never the only test of computed logic;
- run `--ci` in CI so new snapshots fail instead of being written silently (Jest `--ci`, https://jestjs.io/docs/cli);
- lint: `no-large-snapshots`, `no-interpolation-in-snapshots`, `prefer-snapshot-hint` (rules in https://github.com/jest-community/eslint-plugin-jest/blob/main/README.md).

A blindly updated snapshot (`-u` with no source change to the asserted code) is a detectable event: a hook can flag a commit that touches `.snap` files or inline snapshots without touching the code under test.

## When each oracle is worth it

| Oracle | Worth it when | Not worth it when |
|---|---|---|
| Explicit example assertions | Always the baseline; business rules with known values | n/a |
| Property (invariant, round-trip, idempotence) | Parsers, serializers, money math, collections, handlers that must be idempotent | Thin glue code, UI layout |
| Model-based | Stateful domain objects, caches, workflows with more than 3 states | Stateless functions |
| Metamorphic | No precise oracle (search, ranking, aggregation, AI output) | A precise oracle is cheap |
| Differential | Refactors, optimizations, two implementations of one format | Only one implementation exists |
| Golden / snapshot | Stable generated text: emails, SQL, CLI output, config | Logic computing values; large UI trees |

---
