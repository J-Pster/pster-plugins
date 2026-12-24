# fail-to-pass and refactor

## fail-to-pass (rule A11)

A test written for a bug fix or a feature must fail on the code before the change, on an assertion, and pass after.
A test that passes on both is unrelated to the change (SWE-bench calls it pass-to-pass).

```bash
node $P fail-to-pass --root . --test src/x/x.service.spec.ts --name 'charges 10% at 30 days' --base origin/main
```

1. Changed source files: `git diff --name-only --relative <base> -- .` plus untracked files, minus specs, test and
   fixture folders and `.d.ts`. `--sources a.ts b.ts` overrides the list. **Test files are never reverted.**
2. The selected tests must be green on the current code (else exit 3).
3. Every changed source file is swapped for `git show <base>:./<path>` (journaled, all at once), the tests run, the
   files are restored and checked byte-identical.
4. The tests run again on the restored code and must be green.

`--base` takes a commit, a branch or a **tree id**: a harness can build a base with `git add -A && git write-tree`
without committing. Git is used only to read the base; restores never use git.

| Verdict | Meaning | Exit |
|---|---|---|
| `FAIL_TO_PASS_PROVEN` | red on an assertion on the base code, green after | 0 |
| `PASSES_WITHOUT_CHANGE` | green on the base code: the test does not test the change | 1 |
| `RED_FOR_WRONG_REASON:<verdict>` | red on the base code, but by a missing export, a compile error, a crash or a timeout | 1 |
| `NOT_GREEN_AFTER` | red again after the restore: flaky or order-dependent | 1 |
| `UNPROVABLE_BY_REVERT` | every changed source file is new; reverting means a missing module | 1 |

A test of a new function or a new file cannot get a right-reason red by revert: the import fails first. Prove it
with `probe` on the new functions instead (`--function <new>`: `EMPTY_BODY` plus per-line mutants), which is the
"revert the feature" idea at function granularity.

## refactor (rule A2)

A kill counts only when the test also survives behavior-preserving changes. `refactor` applies "anti-mutants" and
requires the selected tests to **stay green**. A red means the test checks structure: a change detector. Its kills
are void until it asserts behavior.

```bash
node $P refactor --root . --test src/x/x.service.spec.ts --file src/x/x.service.ts [--function name] [--transforms RENAME_PRIVATE,REORDER_KEYS]
```

| Transform | Example | Catches tests that |
|---|---|---|
| `RENAME_LOCAL` | `const cents = ...` to `const centsBp = ...`; shorthand `{ cents }` becomes `{ cents: centsBp }`, destructuring `{ org }` becomes `{ org: orgBp }` | depend on local names (rare; mostly validates the transform set) |
| `RENAME_PRIVATE` | `private centsOf()` to `centsOfBp()`, every `this.x` and `this['x']` in the file; private constructor parameter properties too; decorated members skipped | reach into privates: `(svc as any).centsOf`, `svc['repo']` (A5) |
| `REORDER_KEYS` | `{ id, status, cents }` to `{ cents, status, id }` when every value is free of side effects; never under `order`, `orderBy`, `sort`, `select`, `columns`, `fields`, `headers`, nor inside `Object.keys/values/entries` or `JSON.stringify` | compare serialized JSON or key order (A5) |
| `GUARD_FORM` | `if (c) return x; rest` to `if (!(c)) { rest } else { return x; }` | assert call order or depend on control-flow shape |
| `LOG_TEXT` | `logger.log('paid invoice 1')` to `'paid invoice 1 [refactor]'` (arid calls only; `audit` calls excluded) | pin exact log text that is not a contract |

How it runs: the baseline must be green (exit 3 otherwise); each candidate is type-checked alone (`INVALID` rows
are skipped); then one run per transform kind with all its non-overlapping edits together. A green group marks
every member `STAYED_GREEN`; a red group is split and each member runs alone to name the culprit, within `--max`
runs (`NOT_RUN` past the budget). Each `CHANGE_DETECTOR` row has `reason` (`assertion`, `runtime`, `wrong-reason`)
and the failing test names; the summary lists `changeDetectorTests`. Exit 1 when any is found.

Limits:
- A transform is behavior-preserving for the file's own semantics. If production code serializes a whole object
  whose key order is observable to a real consumer (a CSV export, a signed payload), a `REORDER_KEYS` red is a real
  dependency: triage it, and keep such literals out with `--lines`/`--function` or `--transforms`.
- Angular templates cannot reference private members (strict templates reject it), so `RENAME_PRIVATE` is safe for
  components; a red there means a spec reaches into the component's privates.
- Extract/inline-helper transforms are not implemented.
- A log message that is a contract (an audit trail, a message a support process greps) is not arid: keep it out of
  `--arid` and it is never reworded.
