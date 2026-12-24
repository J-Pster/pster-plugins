# Property-based testing

**When to read this.** Read it before you write tests for math, parsing, allocation, ordering or any function with a
rule that holds for ALL inputs. It lists the library per language, the run-count convention, a catalogue of properties
that found real defects, and the refactor that makes code testable.

## When a property beats an example

Example tests check inputs someone thought of. A property states a rule and the library hunts for a counterexample, then
shrinks it to the smallest failing input. Use properties for: money and rounding, allocation and splitting, parsers and
formatters (round trips), state machines, ordering, idempotence, anything with a reference implementation. Keep example
tests for specific business cases and for documentation of one known edge.

## Libraries per language

| Language | Library | Notes (verify against the installed version, P94) |
|---|---|---|
| TypeScript, JavaScript | fast-check | `fc.assert(fc.property(...))`, model-based `fc.commands`, failure prints `seed` and `path` for replay |
| Python | Hypothesis | strategies, `RuleBasedStateMachine`, example database, `@seed`, profiles |
| Go | rapid (also gopter, native fuzzing) | `rapid.Check`, `-rapid.checks`, `-rapid.seed` |
| Rust | proptest (also quickcheck) | `PROPTEST_CASES`, regression files to commit |
| Java, Kotlin | jqwik, kotest-property | `@Property`, `jqwik.tries.default`, seed in the report |
| C# | FsCheck | |
| Ruby | rantly, propcheck | |
| Scala, Haskell | ScalaCheck, QuickCheck | |

Templates with one conservation property and one idempotence property each: `templates/property/`.

## Run counts and replay

Fast locally, thorough in CI:

```ts
export const PROPERTY_RUNS = process.env.CI ? 2000 : 200;
```

(`templates/property/property-runs.ts`). The pre-push hook stays fast; the CI job explores ten times more inputs. Always
print the seed and the shrunk counterexample on failure (the libraries do) and keep the replay command in the failure
message. A flaky property is a bug in the property or in the code, never a reason to lower the run count. Commit the
regression files the library writes (proptest) so a found case replays forever.

## Procedure

1. **Extract the pure logic first.** Late fee, interest, allocation and price math lived inside services next to database
   calls; nothing could be property-tested until the math moved to a pure module (two services shrank by 178 lines).
   Do that extraction before writing the property.
2. **Write an independent reference model.** A deliberately simple, obviously correct implementation (a loop over
   integers) that the property compares with the fast one. Never copy the production algorithm into the test.
3. **State properties, not examples** (catalogue below), with generators that cover the edges: zero, one, maximum,
   empty lists, duplicates, negative where legal.
4. **Run counts scale with CI**, the seed is printed.
5. **Add a negative control** when the property protects a guard: temporarily remove the guard and require the property
   to fail (`stateful-and-negative-control.md`).

## Property catalogue

| Property | Statement | Example |
|---|---|---|
| Conservation | what goes in equals what comes out | applied + overpayment equals the amount paid |
| Bounds | every output stays within its limits | no row receives more than its balance; a late fee is never negative |
| Monotonicity | more input never gives less output | the fee grows with the balance and with the rate |
| Order independence | the plan does not depend on input order | shuffle the open charges, same totals |
| Directed allocation | explicit instructions are honored | ticked rows are paid, exempt rows are skipped |
| Reference equality | the fast path equals the simple model | the fee equals the model for every input |
| Cap | a cap is the max or min of its arms | the cap is the larger of a flat and a percent arm |
| Exactness | integer math is exact | interest is the exact floor, never above the pooled interest |
| Idempotent replay | processing the same input twice equals once | the same webhook twice leaves the same journal |
| Round trip | parse then format returns the input | format cents then parse equals the cents, for every amount up to the cap |
| Agreement across types | equivalent representations agree | string, number and bigint inputs give the same cents |

## Strict parsers: a lesson in one defect

A property suite for money found that a lenient conversion (`BigInt(" 12 ")`, `"+1"`, `"0x10"`, `"0b11"`, `"0o7"`)
accepts junk strings. The fix was made ONCE in a shared parser that accepts only a bigint, a safe-integer number or a
string matching `^-?[0-9]+$`, then applies a minimum and a maximum cap, with an error factory so each feature keeps its
own error type. A lint rule then bans the raw conversion (`Number`, `parseInt`, `parseFloat`, `BigInt` on a value whose
name looks like an amount) everywhere outside the parser, with legacy hits frozen. The general pattern:

1. a property finds the defect;
2. fix it once, at the boundary ("parse, don't validate");
3. enforce by lint that nothing else converts;
4. keep the property as the regression test.

A second lesson: the first strict parse made zero invalid, which broke fields where zero is meaningful. Ship a
non-negative variant next to the positive one, and refuse decimal commas rather than guessing.

## Real defects these suites found

1. The lenient conversion above (junk strings accepted as money).
2. A ledger accepted a second reversal of the same entry under a new idempotency key (no unique constraint on the
   reversed entry). Found by the stateful suite; fixed by locking the target row inside the caller's transaction so two
   concurrent reversals serialize, protecting only original entries (reversing a reversal stays legal).

## Contract fixtures with properties

A shared contract file (test cases for `parse` and `format`) is copied into two repos with a pinned digest; each repo
runs the same cases plus a property suite with the same run-count convention. The fixture guarantees the two
implementations agree on the listed cases; the properties guarantee each is internally consistent.

## Anti-patterns

- A property that re-implements the function under test (always passes).
- Generators that never produce the edges (zero, maximum, empty).
- Filtering inputs with `assume` until nothing is left (the library gives up or the test is vacuous).
- Lowering run counts or pinning a lucky seed to get green.
- Properties over code that talks to the network or clock without a seam.

Origin: money paths of a payments backend and its two clients; the run-count constant, the strict parser and the
double-reversal fix are the reusable parts.
