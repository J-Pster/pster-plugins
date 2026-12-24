# Rule families: what each frozen entry can hide

Use this file after you have a frozen baseline entry (rule id, file, line). Find the family, run the "How to triage fast" steps, then pick a verdict: TRUE_BUG, LATENT_RISK, HARMLESS, or ROUTE (mechanical burn-down or schema proposal). Every fix is a code fix. Never fix an entry by adding a disable comment, loosening a rule, or editing the baseline by hand.

## Contents

1. Triage method in one page
2. typescript no-unsafe-* family
3. no-unnecessary-type-assertion and `as T` laundering
4. Promise rules (misused, floating, require-await, await-thenable, reject/throw)
5. unbound-method, no-base-to-string, no-misused-spread, no-unsafe-enum-comparison
6. no-deprecated, no-require-imports, disable-directive, no-restricted-imports
7. React Compiler rules
8. Circular imports, forwardRef, layer boundaries
9. Custom security rules
10. Money rules
11. Schema-design rules (proposal only)
12. Style rules (mechanical burn-down)
13. Sources

## 1. Triage method in one page

| Step | Action |
|---|---|
| 1 | Read the flagged line plus the whole function. Name the value that triggers the rule. |
| 2 | Find where that value originates. External origin (request, webhook, queue message, DB raw row, SDK, storage, deep link, push payload) makes it a candidate. Pure internal glue makes it harmless unless step 3 says otherwise. |
| 3 | Find the sink. Does the value reach authorization, a tenant filter, a query, money math, a cache key, an id, HTML, a URL, or a log of secrets? No sink means LATENT_RISK at most. |
| 4 | Try to write the failing input in one sentence ("tenant B sends X, tenant A row changes"). If you can, it is TRUE_BUG; write the regression test first and watch it fail. |
| 5 | If you cannot, record why (what guard stops it) so the next reviewer does not redo the work. A guard you cite must be a file and line you read. |
| 6 | Hunt variants: grep the same call shape, same helper, same decorator across the repo. One true bug usually has siblings. |

Severity floor: anything touching authorization, tenant isolation, money, or credentials starts at "candidate, high priority" until step 4 clears it.

## 2. typescript no-unsafe-member-access / assignment / argument / call / return / function-type

- **Bug class it hides**: an `any` crossed a trust boundary, so the compiler stopped checking shape. Typical results: missing validation, wrong field name that returns `undefined` silently, prototype-style keys accepted, a number that is really a string, a call on something that is not a function.
- **True-bug trigger**: the `any` comes from outside AND the code uses a property of it in a decision (authorization, tenant id, amount, status, redirect target, SQL fragment, file path) without a schema check on the same path. You can show an input shape that changes behavior (missing field treated as allowed, string where number expected, extra field persisted).
- **Harmless pattern**: `any` born from internal glue (test double, a library with bad typings returning a stable shape, a mapped config object built in the same file). Stops being harmless when: the value later comes from an env var, a DB JSON column, or a request; or when the same helper is reused by an external-facing caller.
- **How to triage fast** (by where the any enters):

| Entry point | Grep or trace | External? |
|---|---|---|
| `JSON.parse(` | `rg "JSON\.parse\("` then check the source string (header, body, queue record, DB column, localStorage) | Yes unless the string is a literal |
| Request body typed as an interface | `rg "@Body\(\)"` and check the param type is a class with validators, not an `interface` or `type` (interfaces vanish at runtime, so nothing is validated) | Yes |
| Raw query rows | `rg "getRawMany\|getRawOne\|\.query\("` and see what is read off the rows (counts come back as strings, tenant columns may be missing) | Yes (DB is a boundary) |
| `catch (e)` | `e` is unknown or any; check for `e.message`, `e.code`, `e.response.status` driving control flow | Sometimes: error shape from an SDK or HTTP client |
| SDK results | payment, auth, storage, email SDK calls whose result is read untyped | Yes |
| Third-party webhooks | handler reads fields off the payload before signature verification or schema check | Yes, and higher severity |
| Queue messages | `JSON.parse(record.body)` in a consumer | Yes |
| `any` function type | callback passed through and invoked; who supplies it? | Depends |

Decision: external origin means candidate; then require the sink check. Internal glue means HARMLESS with a one-line reason.

- **Canonical fix**: parse at the boundary into a validated type (class-validator DTO with the global validation pipe, or a schema parser), type the result, and delete the `any`. For `catch`, narrow with `instanceof` or a type guard before reading fields.

## 3. no-unnecessary-type-assertion and `as T` laundering

- **Bug class it hides**: an assertion that does nothing is noise, but a nearby `as T` on external data is a cast that turns "unchecked" into "trusted". Laundering sequence: `any` or `unknown` -> `as Dto` -> rest of the code believes it.
- **True-bug trigger**: an `as T` (or `as unknown as T`, or non-null `!`) applied to data from outside, where later code depends on a field the cast promised but nothing verified. Also: a `!` on a lookup that can legitimately be missing (tenant mismatch returns null, then crash or wrong row).
- **Harmless pattern**: the flagged assertion is redundant (type already is `T`) and the value is internal. Stops being harmless if removing it reveals an `any` underneath, which means the assertion was masking a no-unsafe-* case. Always remove it and recompile to see.
- **How to triage fast**: remove the assertion locally and run the type check. If new errors appear, treat the entry as a no-unsafe-* case at that origin. Grep `rg " as unknown as "` and `rg "as [A-Z]\w+\b" -g "*controller*"` for variants. Non-null: `rg "\w!\.\w"` near repository lookups.
- **Canonical fix**: delete the assertion; where a shape is needed, add a runtime check (DTO validation, type guard, schema parse). For lookups, handle the not-found branch explicitly (404 or tenant-safe empty).

## 4. Promise rules

### 4a. no-misused-promises

Three sub-checks. Identify which one fired first.

| Sub-check | Bug class | True-bug trigger | Harmless pattern |
|---|---|---|---|
| conditional (promise in `if`, `&&`, ternary) | A Promise is always truthy, so the branch always runs. An async permission, ownership, or validation function used as `if (this.canEdit(user))` without `await` is an authorization bypass | The function is async and its resolved value gates access, validation, or a tenant check | Condition is a deliberate existence check on a promise (rare); confirm by reading the name and body |
| void-return (async fn passed where void is expected: event handlers, `forEach`, `setTimeout`, Nest lifecycle hooks, `.on()`) | Rejections become unhandled; the caller does not wait, so ordering and transaction scope break | Callback does writes or sends mail/charges and a failure or race changes data; `forEach(async)` over writes | Callback does only logging and has its own try/catch |
| spread (spreading a promise) | Object loses all fields | Always a real bug if reached | None |

- **How to triage fast**: for conditional entries, open the called function and check `async`/return type. Then grep every other call of it: `rg "canAccess|hasPermission|isOwner|belongsTo" -n` and look for any not awaited. Treat conditionals near guards, services named `*Permission*`, `*Access*`, `*Policy*` as P0 candidates. For void-return: is the call inside a DB transaction callback or request scope? A promise left running after the transaction commits or the request ends is a real bug.
- **Canonical fix**: `await` it (and make the enclosing function async); for batches use `await Promise.all(items.map(...))` or a sequential loop when order or transaction matters; for event handlers wrap the async body so it catches and reports errors.

### 4b. no-floating-promises

- **Bug class**: unawaited work whose failure is lost (process crash on unhandled rejection in some Node setups, or silent loss), or work that is not finished when the response returns (email, charge, audit write, cache invalidation).
- **True-bug trigger**: the floating call mutates data, charges money, writes an audit row, or invalidates a cache that a following read relies on; or `void` is used on a callee that can reject.
- **Harmless pattern**: explicit fire-and-forget of idempotent telemetry with an attached `.catch` that reports. A bare `void` is not enough if the callee can reject; check the callee.
- **How to triage fast**: read the callee; does it throw? Is the result needed by the next statement? Grep for the same callee elsewhere to see if other sites await it.
- **Canonical fix**: `await` it; or move to a queue with retries and idempotency when it must be decoupled; or attach a `.catch` that logs through the app logger.

### 4c. require-await

- **Bug class**: an `async` function with no `await` usually means an `await` was forgotten inside, often on a call returning a promise (the function returns a promise from a try block, so the catch never fires).
- **True-bug trigger**: the body calls a promise-returning function and returns it inside `try/catch` without `await` (error escapes the catch), or the body was meant to await a permission or DB call.
- **Harmless pattern**: a method that must be async to satisfy an interface or decorator and truly does synchronous work. Do not strip `async` blindly: callers may rely on a returned promise, and removing it changes thrown-versus-rejected behavior.
- **How to triage fast**: list calls inside the body; any returning a promise? Is it inside `try`? Check the interface it implements.
- **Canonical fix**: add the missing `await`; if the function really is synchronous and has no async callers depending on it, make it sync and update callers in the same change.

### 4d. await-thenable

- **Bug class**: `await` on a non-promise means the author thinks a call is async but it is sync (or the reverse, a changed signature), so error handling or ordering assumptions are wrong.
- **True-bug trigger**: the awaited value is the result of a function that used to be async, and code after it assumes a completed side effect that now never happens.
- **Harmless pattern**: leftover await on a sync value. Remove it.
- **How to triage fast**: inspect the callee's return type and git history of its signature.
- **Canonical fix**: remove the `await` or restore the intended async call.

### 4e. prefer-promise-reject-errors / only-throw-error

- **Bug class**: rejecting or throwing a string or object loses the stack trace and breaks `instanceof` filters, so Nest exception filters, error mappers, and logging treat it as an unknown 500, or leak raw objects to clients.
- **True-bug trigger**: a thrown non-Error object passes through an exception filter that serializes it into the response (leak), or is matched by shape somewhere that decides a status code.
- **Harmless pattern**: throwing a framework exception class that the rule fails to recognize (check the class extends Error).
- **How to triage fast**: look at the throw argument and every catch/filter that handles it.
- **Canonical fix**: throw an Error subclass (framework HttpException or a domain error) with the message the client may see.

## 5. unbound-method, no-base-to-string, no-misused-spread, no-unsafe-enum-comparison

### unbound-method

- **Bug class it hides**: a method passed as a callback loses `this`, so a service reference becomes undefined at call time (works in tests with mocks, fails in production under a specific path).
- **True-bug trigger**: the method body reads `this` (injected repository, logger, config) and it is passed without `.bind` or an arrow wrapper.
- **Harmless pattern**: the method never reads `this`, or it is a static or arrow-function property. Stops being harmless as soon as someone adds a `this` use.
- **How to triage fast**: open the method body and search for `this.`.
- **Canonical fix**: wrap in an arrow function at the call site, or declare the method as an arrow property if it is passed around by design.

### no-base-to-string

- **Bug class**: an object turned into text becomes `[object Object]`. In a cache key, lock key, id, filename, or log correlation id, every object collapses to the same string, so different tenants or users share one key (cross-tenant cache poisoning, one tenant seeing another's cached result, lock contention).
- **True-bug trigger**: the stringified value is part of a cache key, queue dedupe key, id, path, or lookup where uniqueness or tenant separation matters.
- **Harmless pattern**: human-facing log text or error messages only. Stops being harmless if the text is parsed back or used as a key.
- **How to triage fast**: follow the resulting string to its use; `rg "cacheKey|lockKey|dedupe|\\$\\{.*\\}"` around the line, and check what the value's real type is.
- **Canonical fix**: build keys from explicit primitive fields (`tenantId`, entity id, a stable discriminator) through one key-builder helper.

### no-misused-spread

- **Bug class**: spreading a class or entity instance copies own enumerable fields only: getters, prototype methods, and class identity are dropped, and every loaded field is copied, including ones that must not leave (hashes, encrypted columns, internal flags). Spreading a string or Map/Set produces junk.
- **True-bug trigger**: a spread of an entity or class instance into a response, an update payload, or an audit record; or spread of a user-controlled object into an entity (mass assignment of fields such as tenant id or role).
- **Harmless pattern**: spreading a plain object literal built in the same function.
- **How to triage fast**: determine the static type of the spread target; if it is an entity or class, check what the receiver does with the result. For mass assignment, check whether the source is a validated DTO with an allowlist.
- **Canonical fix**: map explicit fields into a response DTO; for updates, assign an allowlisted set of fields; never spread request bodies into entities.

### no-unsafe-enum-comparison

- **Bug class**: comparing an enum to a literal or to a different enum. When the enum changed (value renamed, member added), the literal stays stale and the branch is dead: an "if role === 'admin'" that never matches means a permission check silently never fires, or always falls to the default.
- **True-bug trigger**: the literal no longer equals any current enum value, or the comparison sits in an authorization, status transition, or payment-state branch.
- **Harmless pattern**: literal matches a current value and the code is display-only. Still fix so the next enum change fails to compile.
- **How to triage fast**: compare the literal to the enum definition today; grep the old and new value across backend, web, and mobile (the same enum may be mirrored).
- **Canonical fix**: compare against the enum member, and make switches exhaustive (`never` check) so a new member breaks the build.

## 6. no-deprecated, no-require-imports, disable-directive, no-restricted-imports

### no-deprecated

- **Bug class it hides**: deprecated APIs are often deprecated because of a security or correctness flaw (weak crypto constructors, unsafe buffer creation, old URL parsing, insecure cookie or session options, old auth flows).
- **True-bug trigger**: the deprecated API is in crypto, hashing, random, token, URL or path handling, HTML or sanitizer, auth, or TLS code, and the deprecation note names a security reason. Review these first.
- **Harmless pattern**: deprecated for naming or ergonomics only, with identical behavior. Plan the migration mechanically.
- **How to triage fast**: read the deprecation message in the type definition (hover or open the declaration); sort entries into security-sensitive first, rest second.
- **Canonical fix**: move to the replacement the deprecation notice names, with a test that pins behavior.

### no-require-imports

- **Bug class**: `require()` bypasses static analysis and boundary rules (dependency-cruiser sees fewer edges), can load a path built from a variable (path traversal, arbitrary module load), and hides circular loads that resolve to partial objects.
- **True-bug trigger**: the argument is not a literal (built from input or config), or the require exists to dodge a circular import and returns an incomplete module at load time.
- **Harmless pattern**: literal path to an untyped legacy package, loaded once at startup.
- **How to triage fast**: check whether the argument is a literal; check whether the file is part of an import cycle.
- **Canonical fix**: use an ES import (or dynamic `import()` with a fixed specifier); add a type declaration for untyped packages.

### disable-directive (each one is a hidden suppression)

- **Bug class**: a directive silences a rule at one site. The frozen entry is the directive itself, so review what it hides: the underlying rule's family from this file applies to the line below.
- **True-bug trigger**: the suppressed line matches that rule's true-bug trigger. A directive with no reason, or an old reason that no longer holds, is a signal.
- **Harmless pattern**: a directive with a specific, still-true reason that you verified in code.
- **How to triage fast**: read the rule names in the directive, jump to that family, triage the next line as if the rule had fired. Check the reason text against current code.
- **Canonical fix**: fix the underlying finding and delete the directive. If the code is truly correct, restructure so the rule no longer fires; do not widen the directive.

### no-restricted-imports

- **Bug class**: the project banned that import for a reason (rate limiting only at the edge, raw SDK instead of the wrapper, HTTP client without timeouts, logging that can leak secrets).
- **True-bug trigger**: the restricted import bypasses the control the ban protects (for example direct SDK use that skips tenant scoping, retries, or redaction).
- **Harmless pattern**: a type-only import with no runtime effect.
- **How to triage fast**: read the rule message for the stated reason; check what the call site does with the import.
- **Canonical fix**: use the sanctioned wrapper or service; if none exists, propose one rather than importing around the ban.

## 7. React Compiler rules (eslint-plugin-react-hooks v6+)

These rules mark code the compiler cannot optimize safely, and each one points at a pattern that produces real runtime bugs. A frozen entry here means the component is skipped by the compiler or can misbehave.

| Rule | Real bug it catches | True-bug trigger | Canonical fix |
|---|---|---|---|
| purity | Impure work during render (`Date.now()`, `Math.random()`, reading mutable globals) gives different output per render; hydration mismatch; ids that change each render | Value is used in output, keys, or state initialization | Move to an effect, event handler, or state initializer; pass time/random as input |
| refs | Reading or writing `ref.current` during render; stale value shown, missed updates | Render output depends on `ref.current`, or render writes it | Read refs only in handlers and effects; use state when the UI must react |
| set-state-in-effect | Synchronous `setState` in an effect: extra render, flicker, loops, or state derived from props that drifts | Effect sets state from props or other state that could be computed | Compute during render, use `useMemo` only if needed, key the component to reset, or move logic to the event that caused the change |
| immutability | Mutating props, state, or hook results in place; the UI does not update, or shared objects are corrupted across components | Mutation of an array or object held in state or passed in | Copy then change (`[...]`, object copy, `toSorted`), or use an updater function |
| preserve-manual-memoization | The compiler cannot keep your `useMemo`/`useCallback` because dependencies differ from what the body reads; the memo can be stale or ineffective | Memo body reads a value missing from its deps and the result is user-visible | Make deps match what the body reads, or remove manual memo and let the compiler handle it |

- **How to triage fast**: find what the flagged value feeds. Display text only means LATENT_RISK. Auth state, tenant selection, request params, or navigation target means TRUE_BUG candidate: write a test that changes the dependency and checks the effect re-reads it. Also check mobile code that fetches data inside effects with a stale tenant or user id.
- **Harmless pattern**: render-time read of a value that is constant for the component lifetime (module constant). Stops being harmless when the value becomes configurable.

## 8. Circular imports, NestJS forwardRef, layer boundaries

### Circular imports and forwardRef

- **Bug class it hides**: module A imports B and B imports A; one side sees `undefined` while loading. In NestJS this shows up as a provider that is `undefined` in a constructor, an `@Inject` or decorator argument evaluated at import time as `undefined`, "cannot resolve dependency" at boot only in some orders, or a circular entity reference that breaks relations metadata.
- **True-bug trigger** (real init-order bug): a value from the cycle is read at module top level, in a decorator argument, in a `class extends`, in a constant, or in a constructor before the other side finished loading; or code reads an injected service inside a constructor while the cycle uses `forwardRef` (the instance may not be ready yet). Also enum or constant imported across a cycle used in a decorator.
- **Harmless pattern**: a type-only cycle (`import type`) or a cycle only used inside method bodies called after boot. Still a design smell, but low priority. `forwardRef` that works today still blocks tree-shaking, testing in isolation, and refactors.
- **How to triage fast**: list the cycle members from the boundary tool output; for each edge, ask "is the imported name used at load time, in a decorator, or only inside methods?" Check constructors for use of the forward-referenced service. Check whether entities use string or `Relation<T>` wrapper types.
- **How to break the cycle** (pick the first that fits):

| Technique | When |
|---|---|
| Extract a third service or module both depend on | Two services call each other for one shared capability |
| Replace direct call with an event (event emitter or queue) | One side only notifies the other |
| Move shared constants, enums, interfaces to a leaf file | Cycle exists only for a constant or type |
| `import type` / type-only import | Edge is only for typing |
| `Relation<T>` wrapper for entity relation property types (with lazy arrow in the decorator) | Entity A and B reference each other |
| Invert the dependency (inject an interface/token) | Lower layer calls a higher one |

- **Canonical fix**: break the cycle structurally; keep `forwardRef` only as a last, documented resort, never as the fix for a new cycle.

### Layer-boundary rules

| Rule intent | Bug class | True-bug trigger | Fix |
|---|---|---|---|
| common/shared must be a leaf (imports no feature code) | Hidden feature coupling; cycles; shared code reading tenant-specific state | Shared helper imports a feature service and uses it at load time or stores per-tenant state in a module-level variable | Move the feature-aware part into the feature; pass dependencies in as parameters |
| DTO must not import services | DTO loads business logic at import; validators that hit the DB per request; cycles | DTO decorator or transform calls a service (query inside validation) | Validate shape in DTO, do business checks in the service |
| Entity must not hold feature logic | Logic in entities bypasses tenant scoping and permission service; hard to test | Entity method queries or mutates other tables | Move to a domain service with the repository |
| Test code in production | Test helpers, mocks, or fixtures shipped; backdoors (login-as, seed endpoints) reachable in prod | A production file imports from a test/fixtures path, or a dev-only route is not guarded by environment | Move helper out of prod path; guard or delete the route; confirm the build excludes it |

- **How to triage fast**: for each entry open the offending import and ask "what does this import execute at load time and what does it expose at runtime?" Test-code-in-production and dev-only routes are always checked for reachability in production config.

## 9. Custom security rules

Each of these is a project-defined rule for a known vulnerability class. Treat every frozen entry as a security candidate and triage with a path trace, not by pattern alone.

| Rule intent | Bug class it hides | True-bug trigger | Harmless pattern | How to triage fast | Canonical fix |
|---|---|---|---|---|---|
| Tenant-scoped entity missing the tenant id column | Cross-tenant data access: rows are not attributable to a tenant, so queries cannot be scoped | A table holding tenant data is reachable by an endpoint that returns or changes rows by id alone | Global reference data (country list, plan catalog) with no tenant ownership | Read the entity; list every repository method and endpoint that reads it; check each filters by tenant. Also check joins from tenant tables | Schema proposal (column, backfill, index, FK) for owner approval, plus tenant-scoped query helper; never edit the schema without approval |
| Authorization by role-name string comparison instead of permission-by-action | Role renamed or custom role added, so check silently fails or passes; privilege escalation by role name collision across tenants | `user.role === 'admin'` or `roles.includes('x')` gates a mutation or data read | Display-only role label | `rg "role\s*===?\s*['\"]\|roles\.includes\("`; trace the branch to what it guards | Check through the permission service by action name; permissions live per role in the DB |
| Static API key / shared secret in a request header | One leaked value grants access to every tenant; no rotation, no attribution | Header value compared to an env var or constant to authorize service calls | Value is only an identifier, not a credential, and a real auth check follows | Find the comparator and what it unlocks; check for timing-safe compare and rotation | Use the signed-identity scheme for service-to-service calls (per-caller identity, short lived) |
| Token stored in web storage | Any XSS reads the token; persistent theft | Auth, refresh, or session token written to localStorage/sessionStorage | Non-sensitive UI preference | `rg "localStorage\|sessionStorage"` and read the key names and values | Keep tokens in the auth library's managed storage or httpOnly cookies per the project's chosen auth flow; store preferences only |
| Sanitizer bypass: bypassSecurityTrust* outside one audited helper | Stored or reflected XSS | The trusted value includes any user, tenant, or third-party content | Static developer-owned string or inline SVG constant, inside the audited helper | `rg "bypassSecurityTrust"`; trace the argument to its origin | Route through the single audited helper that sanitizes first (or render with safe bindings instead of HTML) |
| App URL-scheme string literal (deep link) instead of one config source | Scheme hijack and drift: a hardcoded scheme differs per build or environment; a malicious app can register the same scheme; links open the wrong app or leak tokens in the URL | A literal scheme is used in an auth redirect, payment return, or link containing a token | Documentation text or test fixture | `rg "[a-z]+://"` in app code; check what is placed in the link | Read the scheme from one config source; prefer verified app links; never put tokens in link query strings |
| Swallowed errors (empty catch, catch returning a default) | Failures vanish: a failed payment, auth, or write reports success; data loss; masked outages | The catch hides a failure on a write, money, auth, or permission path, or returns a default that grants access or shows a wrong amount | Best-effort cleanup where failure truly does not matter and is logged | Read the try block: what can throw, and what does the caller do with the default? | Narrow the catch to expected errors, log with context, rethrow or return an explicit failure result |
| Timing hacks (setTimeout/requestAnimationFrame to wait for state) and real sleeps in tests | Race conditions that pass on fast devices; flaky tests that hide regressions | App code waits an arbitrary delay for something that has an event or promise; test uses a real sleep to wait for an async result | Intentional debounce, animation timing, or documented user-visible delay | Find what the delay waits for; check if an event, promise, or state change exists | Await the real signal (promise, event, effect on state), and use fake timers or explicit waits in tests |

Variant hunt for this family: after any TRUE_BUG, grep the same shape in web, mobile, and backend, since the same author pattern repeats across layers.

## 10. Money rules

### Raw cents conversion (x*100, /100, Math.round on floats, toFixed)

- **Bug class it hides**: binary float error (for example 0.1 + 0.2 style drift), rounding differences between the client and the server, off-by-one-cent totals, double conversion (cents turned to cents again), different rounding on charge versus ledger so books do not balance. `toFixed` returns a string and rounds in surprising ways.
- **True-bug trigger**: the converted number is sent to a payment provider, stored in a column, summed into a total, or compared for equality, AND input can be a non-integer amount from a user, or arithmetic combines percentages and multiple items.
- **Harmless pattern**: display-only formatting of an amount that is already an integer number of cents, using a locale formatter; or a conversion on a value that is validated as an integer.
- **How to triage fast**: `rg "\* ?100|/ ?100|toFixed\(|Math\.round\("` in payment, billing, fines, and dues code; trace the unit (dollars or cents) of every input and output; check both client and server do the same conversion exactly once. Check the column type (float money columns are a schema issue, see section 11).
- **Canonical fix**: keep money as integer minor units end to end; convert once at the edge through a shared helper (decimal or integer arithmetic with an explicit rounding rule); add a property test across amounts to confirm the round trip.

### Legacy payment-rail literal used in a flow that must use a different rail

- **Bug class it hides**: money routed over the wrong rail (homeowner payments going through the vendor bank-transfer flow, or platform billing through the connected-account flow), which collects bank details in the wrong place, bypasses the gate that decides if card or ACH is available, and breaks reconciliation.
- **True-bug trigger**: a rail literal (enum value or string) from the legacy rail appears in a flow whose allowed rails are defined differently (resident payments, platform subscription), or a UI path shows the legacy bank-details prompt in a resident flow.
- **Harmless pattern**: the literal appears in the vendor payout flow, which is the legitimate home of that rail, or in a migration or historical-data mapper.
- **How to triage fast**: identify the flow (who pays whom) from the entry point; compare the literal to the rail allowed for that flow in the project's payment-rails table; check validators on the DTO enum and the backend availability gate.
- **Canonical fix**: use the flow's rail enum through the single gate; restrict the DTO enum to allowed rails; add a test that the wrong rail is rejected.

## 11. Schema-design rules (impact triage only, output is a proposal)

Rules: foreign key without index, timestamp without time zone, constraint naming, boolean naming and defaults, float money columns, data changes inside schema migrations.

**Process rule**: these are triaged for impact only. Their fix is a schema change, and every schema change needs the owner's explicit approval of the exact design before anything is written. So the output of triage is a written proposal (what changes, why, migration and rollback shape, lock and size risk), never an edit to an entity or migration. Subagents return the proposal and stop.

| Rule | Impact to assess | Becomes TRUE_BUG when | Proposal shape |
|---|---|---|---|
| FK without index | Slow joins and deletes; lock waits on parent delete; table scans per tenant | The FK column is used in tenant-scoped list queries or cascades on big tables | Add index (concurrent creation on large tables) |
| Timestamp without time zone | Wrong times across zones and daylight changes; due dates and fines off by hours | Values are compared to "now", used for deadlines, or written from different zones | Convert to a timezone-aware type with a stated assumption about the stored zone and a backfill plan |
| Constraint naming | Unclear errors; hard to drop or diff constraints | Never a runtime bug by itself; only matters when code matches constraint names to map errors | Rename in a later approved migration |
| Boolean naming and defaults | Nullable booleans give three states; wrong default flips behavior for old rows | A null is read as false in a permission, billing, or notification decision | Not-null with explicit default and backfill |
| Float money columns | Rounding drift in totals, ledger mismatch | Sums or comparisons run on the column, or values reach the payment provider | Move to integer minor units or exact decimal, with a data migration plan |
| Data changes inside schema migrations | Long locks, partial failure, irreversible edits, slow deploys | The migration touches large tables or cannot be rolled back | Split into a schema step and a separate backfill job |

Also check whether the code compensates for the schema flaw (for example rounds or null-coalesces); that compensation is where the bug leaks into runtime.

## 12. Style rules (design-token colors, units, spacing, text punctuation)

- **Bug class it hides**: none for runtime security or correctness. They affect visual consistency and copy quality.
- **True-bug trigger**: none. Only escalate if the entry is actually a different bug in disguise (for example a hardcoded color inside an accessibility contrast fix, or punctuation inside a legal or payment-confirmation string).
- **Harmless pattern**: any value that is not from the design tokens, or text with disallowed punctuation.
- **How to triage fast**: confirm the rule id is purely style; do not read each entry. Count entries per file for the burn-down queue.
- **Canonical fix**: route to mechanical burn-down (token replacement, auto-fix where safe, one batch per area) and check the result in the browser or app against the design document. No deep review budget is spent here.

## 13. Sources

- https://typescript-eslint.io/rules/no-unsafe-member-access/
- https://typescript-eslint.io/blog/avoiding-anys/
- https://typescript-eslint.io/rules/no-misused-promises/
- https://typescript-eslint.io/rules/no-floating-promises/
- https://typescript-eslint.io/rules/require-await/
- https://typescript-eslint.io/rules/unbound-method/
- https://typescript-eslint.io/rules/no-base-to-string/
- https://typescript-eslint.io/rules/no-misused-spread/
- https://typescript-eslint.io/rules/no-unsafe-enum-comparison/
- https://typescript-eslint.io/rules/no-deprecated/
- https://react.dev/reference/eslint-plugin-react-hooks
- https://react.dev/reference/eslint-plugin-react-hooks/lints/purity
- https://react.dev/reference/eslint-plugin-react-hooks/lints/refs
- https://react.dev/reference/eslint-plugin-react-hooks/lints/set-state-in-effect
- https://react.dev/reference/eslint-plugin-react-hooks/lints/preserve-manual-memoization
- https://docs.nestjs.com/fundamentals/circular-dependency
- https://docs.nestjs.com/application/validation
- https://www.hibug.me/javascript-floating-point-money-rounding
- https://zelsis.com/guides/stripe-amount-cents
