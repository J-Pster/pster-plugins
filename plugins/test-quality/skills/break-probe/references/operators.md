# Operators

Every operator is a text edit at AST positions taken from the target repo's own TypeScript. Each one is built to
keep compiling under strict tsconfigs (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`; the
backend has all of them). The main trick: code that holds a reference is never deleted. It is made unreachable with
a condition the compiler cannot fold (`Date.now() < 0`, `Date.now() >= 0`), so every local, parameter and private
member stays used. When the primary form still fails the type check, the operator's fallback forms are tried in
order; when every form fails, the mutant is `INVALID` and never runs. In `.js`/`.mjs` targets no TypeScript syntax
(`as any`) is emitted.

Select operators with `--ops OP,OP` (`--operators` is an alias; `empty-body` and `EMPTY_BODY` are both accepted).

| Operator | Before | After | Bug class it stands for |
|---|---|---|---|
| `EMPTY_BODY` | `lateFee(a, d): number { ...body }` | `{ if (Date.now() >= 0) { return 0; } ...body }` | The whole function is wrong or skipped. A survivor means the function is **pseudo-tested**: covered, never checked. The value comes from the declared return type (Promise unwrapped), as a ladder the type checker walks in order: void a bare `return;`; a literal type its literal (`LedgerCurrency = 'USD'` returns `"USD"`, an enum `Kind.A`); a union `undefined`, then `null` when it holds them, then its first literal or primitive default; number `0`, string `''`, boolean `false`, array `[]`. Only an object type with no plain value gets `undefined as any`; a literal domain never does (it would return a value the type forbids). No rung type-checks: `INVALID`. Expression-bodied arrows: `(Date.now() >= 0 ? <value> : (expr))`. Constructors, setters and generators are skipped. |
| `RETURN_DEFAULT` | `return this.repo.save(i);` | `return (Date.now() >= 0 ? (undefined as any) : (this.repo.save(i)));` | A wrong or missing result. Boolean returns are negated instead: `return !(expr);`. Not generated when the return already is the default (`return 0;` in a number function): that mutant is the same program. |
| `PASSTHROUGH` | `return { id: row.id, name: row.name.trim() };` | `return (Date.now() >= 0 ? row : ({ id: row.id, ... }));` | A mapping replaced by pass-through: a DTO mapper, a normalizer, a `.map(...)` that returns its input unchanged. Only for a returned call, `new` or object literal (an expression-bodied arrow too) built from a parameter whose type is assignable to the return type, so the mutant needs no cast. An echo test (`toEqual(input)`) cannot see it. |
| `DROP_PROP` | `find({ where: { organizationId, status } })` | `find({ where: { status } })` | A missing filter, field or option: the tenant key dropped from a `where`, a payload field lost. Only literals that flow into a call, `new` or `return`. Innermost keys first. Fallbacks when the plain removal leaves a local unused: `(void (organizationId), { ... })`, then the same `as any`. |
| `CHAIN_DROP` | `qb.where(a).andWhere('o.org = :org', { org })` | `qb.where(a)` | A dropped query-builder link (`where`, `andWhere`, `orWhere`, `having`, joins, `orderBy`, `take`, `skip`, `limit`, `offset`, `withDeleted`) or a dropped `filter`. TypeORM QueryBuilder methods return `this`, so the mutant keeps its type. This is the mutant a mocked `mockReturnThis()` chain cannot see. Fallback when the dropped arguments held the only use of a local (TS6133 under `noUnusedLocals`): `(void ['o.org = :org', { org }], qb.where(a))`, then the same with `as any`. |
| `BOUNDARY` | `daysLate < 30` | `daysLate <= 30` | Off-by-one at a limit. `<` and `<=`, `>` and `>=`. |
| `EQUALITY` | `org !== actor` | `org === actor` | An inverted comparison. `===`/`!==`, `==`/`!=`. Often `INVALID` on a narrowing guard. |
| `LOGICAL` | `a && b` | `a \|\| b` | A wrong combination of conditions. `&&`/`\|\|`, `??` to `\|\|`. *Claim (not verified in r2-verification): Google rated these useful in 87% of reviews.* |
| `NEGATE` | `if (cond)`, `c ? a : b` | `if (!(cond))` | An inverted branch. Often `INVALID` where the branch narrows a type. |
| `REMOVE_THROW` | `throw new ForbiddenError(...)` | `if (Date.now() < 0) { throw ... }` | A guard that no longer refuses: the security-relevant survivor (authorization, tenant, validation). |
| `REMOVE_CALL` | `await this.audit.record(x);` | `if (Date.now() < 0) { await this.audit.record(x); }` | A lost side effect: an email, an event, an audit row, a cache invalidation. Expression statements only; `super()` and arid calls are skipped. |
| `REMOVE_ASSIGN` | `invoice.status = 'paid';` | wrapped the same way | A lost state change. Assignments, compound assignments, `++`/`--` statements. |
| `ARITH` | `a * 0.05` | `a / 0.05` | A wrong formula. `+`/`-`, `*`/`/`, `%` to `*`; only when the checker types the expression as a number (no string `+`). |

## What is never mutated, on purpose

- Module-level code: constants, decorators, DI wiring, class field initializers. It runs for every test; "static"
  mutants are better covered by contracts and e2e tests.
- Imports, types, interfaces, `declare` blocks.
- Loop conditions (`while`, `for`): their mutants mostly hang, and a timeout proves nothing. A loop can still hang
  through `REMOVE_ASSIGN` on the counter; that row reads `TIMEOUT`.
- String, regex and array literals, optional chaining: low value per the round-1 techniques report.

## Why unused-local diagnostics are not ignored (decision)

A deletion (`DROP_PROP`, `CHAIN_DROP`) can leave a local unused, which `noUnusedLocals` reports as TS6133. The probe
does not drop TS6133/TS6196 from its type check. It keeps the local referenced with a `void [...]` fallback form
instead. The reason: the Angular builder and a type-checking ts-jest treat TS6133 as an error, so a mutant that is
only valid with the diagnostic ignored would fail there at build time and read `KILLED_WRONG_REASON`. The `void`
form is valid under every runner and changes no behavior.

## Arid filter

Expression statements that match the arid filter are not mutated. The default is `console`, `logger`, `log`,
`debug`, `verbose`, `trace`, `metrics`, `telemetry`, `tracer`, `span`, `Sentry`, `analytics`, and
`.log(`/`.debug(`/`.info(`/`.warn(` calls. `--arid <regex>` replaces the default for one run. The repo file
`.test-quality/break-probe.json`, `{"arid": ["<regex>", ...]}` under `--root`, adds the repo's own logging sinks
to it, and the JSON result names it (`aridConfig`). Only the owner edits that file. An agent proposes a pattern
(the survivor-judge prints `arid: <regex>`) and never adds one to silence a relevant survivor (rule A13).
`--not-arid` (default `audit`, case-insensitive) wins over both: an audit trail is a published side effect, so
`this.audit.log(...)` is mutated.

## Selection (Google style)

Without `--all`:

1. Every `EMPTY_BODY` mutant first (one per function in scope).
2. Then rounds over **statements** (the innermost statement holding the mutated node, so a 10-line object literal
   is one statement, not ten lines). Round 1 takes the best mutant of every statement, round 2 the second best, and
   no statement gets more than 2. Priority: `DROP_PROP`, `CHAIN_DROP` 9; `BOUNDARY`, `LOGICAL` 8; `EQUALITY` 7;
   `NEGATE`, `REMOVE_THROW` 6; `REMOVE_CALL`, `REMOVE_ASSIGN`, `PASSTHROUGH` 5; `RETURN_DEFAULT` 4; `ARITH` 3.
3. When the budget cannot cover a round, the picks spread evenly over the statements (first, middle, last), not the
   first ones in the file.
4. The budget (`--max`, default 20, 6 for `ng`) counts **runs**. An `INVALID` mutant never runs and uses no budget:
   its statement draws the next candidate first, then selection goes on. Mutants on code the selected tests never
   execute are listed as `NO_COVERAGE` (up to the budget) without running.

A function is in scope when one of its **statements** is in the target lines, never only its braces: V8 marks the
closing brace of an unexecuted method as covered because the enclosing class ran. With `--function`, only the named
functions and the functions nested in them are in scope, never an enclosing one: `--function escapeHtml` on a local
arrow inside a method mutates the arrow, not the method. `Class.member` names a direct class member only.

## Equivalent mutants (expect 10-15%)

`RETURN_DEFAULT` on a value that already is the default, `BOUNDARY` where equality cannot happen, `LOGICAL` on two
conditions that are always equal. They survive every test. The probe never suppresses them; the person who wrote
the test may only propose `EQUIVALENT`, and a separate reviewer decides (rule A4).
