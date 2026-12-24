# Formal verification with agents (TLA+, Lean and friends)

**When to read this.** Read it when someone proposes a TLA+ spec, a Lean proof or a model checker, or when an ordering
or multi-actor bug keeps coming back after tests. It says what formal methods give an agent, why a passing model proves
nothing about the code, and the conditions under which to start.

## Start only with a real ordering bug

Formal verification is a bug finder for narrow flows: retries, idempotency, ordering, multi-device state, exactly-once
claims. It is not a general quality layer. Do not start it as part of a rollout. Start it when an ordering or
concurrency bug shows up that stateful tests could not pin down, and keep each spec small and tied to one flow.

## What the research agrees on

Recent work on agents writing TLA+ specs (benchmarks of spec generation, trace-based repair, proof benchmarks) agrees on
three points. (1) The model checker TLC is a fast, cheap counterexample generator, which suits an agent loop. (2) The
open problem is CONFORMANCE: showing the spec matches the code. (3) A spec an agent writes often mirrors the textbook
protocol and omits implementation details; one agent-written consensus spec passed the checker while lacking the
details of the real implementation. Treat any specific paper identifier you find as unverified until you open it
(pitfall P94); this file deliberately cites none.

## Rule: a passing model is not evidence

A TLC pass says the MODEL satisfies the invariant. It says nothing about the code until one of these holds:

1. **Trace validation.** The code logs its transitions in the model's vocabulary; a script replays a recorded trace
   against the spec and fails if the spec cannot produce it.
2. **Mirrored checks.** Each model invariant has a named test in the code (a stateful or property test) asserting the
   same sentence; the test name sits next to the invariant in the spec.
3. **Injected-bug proof.** At minimum, the spec ships a MUTANT with one known bug injected, and the CI job requires TLC
   to FAIL on the mutant (the spec mutation). A model that cannot fail proves nothing (D5).

If none exists, label the spec a design note at its top. `templates/tla-spec-runner.md` ships the layout, a minimal spec,
the runner that runs the model (must pass) and the mutant (must fail), a CI job, and a `CONFORMANCE.md` stub.

## Workflow

1. Write down the invariant in one plain sentence first ("an event is applied at most once"). If you cannot, stop.
2. Model only the state that matters; keep constants small (2 to 3 actors, 3 deliveries). State space explodes.
3. Let the agent draft the spec; YOU review the actions against the code, not the syntax.
4. Run TLC; read the counterexample trace; reproduce it as a test in the real code. A found bug becomes a regression test.
5. Inject a known bug into a copy and confirm TLC finds it. Commit both.
6. Add the runner and the CI job. Keep specs in the repo, versioned with the code.
7. Record conformance (trace validation or mirrored checks) in `CONFORMANCE.md`; keep it true.

## Lean (and other proof assistants)

Use Lean for pure algorithms where a proof is cheaper than exhaustive testing: a layout or virtualization algorithm
that must never flicker, a bounded-integer routine, a data-structure invariant. The agent drafts, the proof checker is
the judge (a proof that compiles is checked mechanically, unlike a model that passes). Keep proofs next to the code they
describe and rebuild them in CI. The gap is the same: the proof is about the Lean definition, so keep the definition
close to the code (or extract the code from the definition).

## Alternatives

| Tool | Use when |
|---|---|
| TLA+ with TLC | an ordering, retry or multi-actor flow; the standard choice |
| Apalache | symbolic checking of larger or unbounded integer models in the TLA+ family |
| Quint | a TLA+-style model in a TypeScript-like syntax (easier for agents and teams) |
| Alloy | relational structure and constraints, small scope hypothesis |
| P language | distributed systems modeled as communicating state machines with systematic testing |
| Property-based and stateful tests | the same bug class when a model is more than you need; try these first |

## Cost and honesty

Specs rot unless CI runs them. A spec nobody runs is worse than none because it reads as assurance. Budget: one flow, one
spec, one owner, one CI job. State in the README what each spec covers and does NOT cover.

## What not to do

- Do not start formal verification before the foundations (lint, types, property and stateful tests) exist.
- Do not accept "the model checks out" as an answer to "is the code correct".
- Do not let the agent both write the spec and judge conformance.
- Do not model the whole system; model one flow.

Origin: the practice is borrowed from large client codebases that model notification and sync flows across devices in TLA+
and prove a rendering algorithm in Lean, using them as one more layer that "already found quite a few bugs".
