# Stateful tests and the negative control

**When to read this.** Read it when the bug class is ordering, duplicate delivery, concurrency or a multi-step state
machine (webhooks, queues, ledgers, retries), and before you trust any test that protects a guard. It shows the
model-based pattern, the in-memory store rule, the negative control, and a real double-reversal bug.

## When example and property tests are not enough

A stateless property checks one call. Real defects live in sequences: post, reverse, reverse again; deliver an event,
deliver it again in a different order after a crash. A stateful (model-based) test generates sequences of commands,
runs them against the real code and a small model, and checks invariants after every step.

## The pattern

1. **Commands**: each is a small object with `check(model)` (is it legal now), `run(model, real)` (apply to both) and an
   assertion. In fast-check: `fc.commands([...])` with `fc.modelRun`. In Hypothesis: `RuleBasedStateMachine` with
   `@rule` and `@invariant`. Other libraries have equivalents (jqwik `ActionSequence`, rapid `StateMachine` via
   `rapid.T` actions).
2. **Model**: a trivially correct description of expected state (a map and a counter).
3. **Real system**: the real service with a thin fake world around it.
4. **Invariants**: checked after every command.
5. **Replay**: the generator prints the failing command sequence and the seed; paste it into a plain example test when
   you fix the bug so it stays a regression.

## The in-memory store honors ONLY the constraints production has

Run the real service over an in-memory store. That store must enforce exactly the constraints the production database
enforces and the code relies on (a unique key on the idempotency column, a not-null) and NOTHING else. If it enforces
more, you test a database the code does not have; if it enforces less, you miss the race the unique key prevents.
Write the store from the schema, list the constraints it enforces in the test header, and when the schema changes
update the store in the same change.

Do not mock the service under test. Fake only the edges (clock, network, the database driver).

## Negative control

A test that protects a guard must prove it can fail. Add one case that removes the guard and requires the property to
fail:

```ts
it('NEGATIVE CONTROL: without the already-reversed guard the property fails', () => {
  const service = makeService({ guard: 'disabled' });          // stub the guard out
  expect(() => fc.assert(reversalProperty(service), { numRuns: 500 })).toThrow();
});
```

If this control passes (the property still holds with the guard removed), the property is vacuous: the generator never
reached the dangerous sequence, or the invariant is too weak. Fix the test before trusting any green run. In a Python
project the same control is a fixture that monkeypatches the guard to a no-op and asserts the state machine run raises.

The same idea applies to every detector in this plugin: feed it a synthetic violation and assert it fails (D5).

## Duplicate and out-of-order delivery

For handlers fed by webhooks, queues or retried calls:

1. Build a small stateful world (an in-memory store with the production unique constraints, a recording outbox).
2. Generate events, deliver EVERY event twice, in random order, with random "handler throws, will be redelivered".
3. Assert: the final state and the side effects (journal entries, emails sent) equal the single-delivery result in
   canonical order; the final status is the same; refunds never exceed the charge; no entry is created twice.
4. Make the handler idempotent by construction, not by checking: let the database pick the winner.

```ts
// claim a delivery by inserting a row whose key is the delivery's natural key
async function claimByUniqueInsert(insert: () => Promise<unknown>): Promise<boolean> {
  try { await insert(); return true; }
  catch (error) { if (isUniqueViolation(error)) return false; throw error; }   // anything else: rethrow so the provider retries
}
```

`isUniqueViolation` must look at both the error and its wrapped driver error (ORMs wrap the database error; Postgres code
`23505`, MySQL 1062, SQLite `SQLITE_CONSTRAINT_UNIQUE`). There is no read-then-write race and no new table needed.

## The real bug: double reversal

A ledger exposed `reverse(entryId, idempotencyKey)`. Idempotency protected replays of the SAME key. A stateful suite
generated `PostEntry`, `ReverseEntry` (by void, return and correction) and `ReplayReverse` and checked:

- at most one reversal exists per original entry;
- an entry plus its reversal nets to zero per account;
- the guard refuses exactly the second reversal under a new key;
- replaying with the same key returns the existing entry.

It failed: a second reversal under a NEW key was accepted, because nothing in the schema made the reversed entry unique.
The fix: assert inside `post` that the original is not already reversed, taking a row lock (`SELECT ... FOR UPDATE`)
on the target inside the caller's transaction so two concurrent reversals serialize; protect only ORIGINAL entries
(reversing a reversal stays legal because refund-failed flows post several entries against one reversal); raise a typed
error. The suite contains the negative control above. The decision to protect only originals was an owner decision and is
recorded in the spec header; behavior decisions belong to a person, not to the test author.

## Cost and placement

Stateful suites are slower than property tests. Keep them in the unit job with a modest run count locally and the CI
count in CI (`property-testing.md`), and keep world setup in one helper so adding a command is ten lines.

Origin: ledger reversal, card-payment webhook replay and provider event-store suites in one payments backend.
