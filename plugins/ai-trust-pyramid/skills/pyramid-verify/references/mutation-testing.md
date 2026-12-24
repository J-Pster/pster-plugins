# Mutation testing: the check of the checks

**When to read this.** Read it when you need evidence that tests (especially tests an agent wrote) fail when behavior
breaks, when coverage is high but you do not trust it, or before you rely on a new test as the protection for a rule.

## What it does

A mutation tool changes the source in small ways (flip `<` to `<=`, drop a condition, return a constant), runs the tests,
and reports each mutant as killed (a test failed, good) or survived (every test still passed, a gap). The kill percentage
measures how much the tests actually assert. High line coverage with a low kill rate means tests that execute code
without checking it, which is exactly what an agent produces when asked for "more tests".

## Tools per language (verify the exact options against the installed version, P94)

| Language | Tool |
|---|---|
| JavaScript, TypeScript | StrykerJS |
| C# | Stryker.NET |
| Scala | Stryker4s |
| Java, Kotlin | PIT (pitest) |
| Python | mutmut, cosmic-ray |
| Go | gremlins, go-mutesting |
| Rust | cargo-mutants |
| Ruby | Mutant |

## Use it where it pays

Full runs are slow. Use mutation testing selectively:

1. **Incremental on changed files.** Mutate only the files in the diff (Stryker's incremental mode, or a file list).
2. **A threshold with a `break` score on critical modules** only (money, authorization, ledger, parsers). Start at the
   current score, raise it as survivors are killed; a threshold that never moves is decoration.
3. **After an agent writes tests for a critical function**, run mutation on that file once. Survivors are the missing
   assertions; add them or delete the dead branch.
4. **Not on the whole repo on every push.**

## The cheapest version: prove every detector can fail

You do not need a tool to get most of the value for the checks this plugin produces. Every detector, lint rule, guard
and contract ships with a mutation proof:

- a synthetic violation in a temp directory that the detector must flag (the "check can fail" test);
- for a lint rule, run it against a real past mistake (a file that was once wrong) and require a failure;
- for a guard, a negative control that removes the guard and requires the protected property to fail
  (`stateful-and-negative-control.md`);
- for a model (TLA+), a mutant spec with one injected bug that the checker must reject (`formal-verification.md`).

## Reading survivors

| Survivor looks like | Usually means |
|---|---|
| a boundary mutant (`<` to `<=`) | no test at the boundary value; add the exact-boundary case |
| a removed guard clause | the guard is untested or dead; test it or delete it |
| a changed constant | the constant is not asserted; add an example that depends on it |
| an equivalent mutant (no behavior change) | ignore it; mark it so it does not return |
| a removed log or metrics call | only matters if the log is a contract; usually exclude such calls from mutation |

## Limits

Mutation testing checks the tests against the code's own behavior, not against the intent. A test suite can kill every
mutant and still assert the wrong rule. It also cannot see missing code. Pair it with properties derived from the
requirement (`property-testing.md`) and with review.

## CI shape

```yaml
mutation:
  if: github.event_name == 'pull_request'
  steps:
    - run: {{MUTATION_COMMAND}} --incremental --since {{BASE_REF}}      # changed files only
    # fail the job when the score on critical modules drops below the committed threshold
```

Keep the threshold in a committed config file so lowering it is a visible diff.
