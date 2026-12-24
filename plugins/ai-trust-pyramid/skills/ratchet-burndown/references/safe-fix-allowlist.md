# The safe-fix allowlist

**When to read this.** Read it before adding a rule to `safeFixRules`, when `burn-down.mjs` rolled a run back, or when
you must write a repair for another language.

## What qualifies

A rule is safe to auto-fix when ALL of these hold:

1. The fix is **type-only or syntax-only**: removing it or applying it cannot change the program's output.
2. It does **not change printed output**, serialized data, ordering, timing or error messages.
3. It does **not change behavior** under any input the types allow.
4. The fixer's result is **verifiable by the toolchain**: the typechecker and the existing tests would catch a mistake.

Example that qualifies: `no-unnecessary-type-assertion` (removes `x as T` where `x` is already `T`; the emitted
program is identical).

## What does not qualify

| Rule kind | Why not |
|---|---|
| a rule whose fix changes printed or serialized output (quotes in generated text, number formatting) | output changes |
| auth or permission logic rewrites | behavior changes; needs a person |
| rules that reorder code (import order that has side effects, sorted keys in config) | order can matter |
| rules that rewrite string or regex literals | meaning can change silently (the code point escape lesson) |
| a rule whose fix needs a design choice (which error type, which default) | decision, not mechanics |
| anything whose autofix the tool itself labels "suggestion" or "unsafe" | unsafe by the tool's own word |

When unsure, it is not safe. The cost of leaving a rule to the hand sweep is time; the cost of a wrong automatic fix is a
silent behavior change.

## How to add a rule

1. Run the rule's fixer on a COPY of one slice (`burn-down.mjs <path> --dry-run` after adding it to a scratch config).
2. Read the diff of every distinct change shape (not every file); confirm none changes behavior.
3. Confirm the typecheck and related tests pass on the result.
4. Add the rule id to `safeFixRules` in the kit config in a change of its own, with a one-line reason. The config
   snapshot guard makes this a visible, reviewed edit.
5. Never add a rule only to make a run finish.

`--rules=` on the command line may select a SUBSET of `safeFixRules`; it can never add a rule. There is no bypass flag.

## The repair pass

Fixers sometimes damage code even for a safe rule. A repair module runs after the fixer and undoes the damage. The
built-in module is `scripts/lib/autofix-repair.mjs` with the interface:

```js
repair({ file, before, after, rules }) -> { after, notes }
```

`before` is the file text before the fixer, `after` is what the fixer produced, `notes` records what was repaired for the
report. A project can supply its own module with `--repair-module=<file>` on the `burn-down.mjs` command line (same interface).

### Catalogue (JS and TS)

| Repair | Situation | Action |
|---|---|---|
| restore `void x;` | the fixer removed a `void x;` statement that exists to mark an intentional unused value | put it back |
| refuse collapse of `x as never as T` | the fixer simplified a double assertion that is deliberate | restore the original expression |
| drop unused named imports | after the fix an imported name is no longer used | remove the name, but only if it was used in `before` (never drop an import that was already unused: that is another rule's business) |
| keep side-effect imports | `import 'x';` has no bindings and must stay | never remove |

The unused-import repair checks usage against `before` with its import statements stripped, so a pre-existing unused
import is left alone. Every repair is covered by a unit test with an input and the expected output, including a case
where the repair must NOT fire.

### Writing a repair for another language

1. Run the fixer on a fixture and diff `before` and `after`; list each way the result could change behavior.
2. For each, write a pure text function (no I/O) that takes `before` and `after` and returns a corrected `after`.
3. Parse, do not regex: use the language's own parser where it exists, or a conservative tokenizer.
4. Unit-test each function with the damaged input AND an input it must leave alone.
5. Pass the module with `--repair-module=<file>`; keep the same `repair({file, before, after, rules})` shape.
6. If you cannot make a repair reliable, remove the rule from the allowlist instead.

## Failure behavior

If the re-lint finds a rule's count rose in a file, that file is restored from the snapshot. If the typecheck gains an
error not in the original set (compared ignoring line and column), the whole transaction rolls back. Read the printed
reason; fix the repair or remove the rule from the list. Do not edit the tool to tolerate the failure.
