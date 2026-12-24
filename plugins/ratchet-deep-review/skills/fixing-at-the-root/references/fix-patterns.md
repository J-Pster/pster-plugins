# Fix patterns by family

Each family gives the root-level **Fix**, the **Regression test** (write it first and watch it fail on the unfixed base) and the **Pitfall**. Fix the invariant at the narrowest shared boundary, not the reported line. Schema changes need the owner's approval first; where a fix would need one (for example a unique key for an inbox table), return the proposal instead of writing it.

## Contents
1. Ingress validation
2. Promise fixes
3. Tenant scoping
4. Permission by action name
5. Constant-time compare and signed requests
6. Safe redirect and message handler
7. Money module
8. Idempotent webhook inbox
9. Breaking import cycles
10. Token storage: mobile and web
11. Replacing timing hacks
12. React Compiler rules
13. Suppressions that are never accepted

---

## 1. Ingress validation
**Fix** Validate once where data enters, then pass typed values inward.
- HTTP: a class DTO with decorators plus a global pipe:
```ts
app.useGlobalPipes(new ValidationPipe({
  whitelist: true, forbidNonWhitelisted: true, transform: true, forbidUnknownValues: true,
}));
```
  DTOs must be classes imported as values. An interface or a type-only import erases the metadata and the pipe silently skips it. Nested objects need `@ValidateNested()` and `@Type(() => Child)`; arrays need `{ each: true }`.
- Queues, webhooks, third-party responses, config blobs: one schema parse (or a hand-written guard) in the single ingress function, typed output from there on:
```ts
const raw: unknown = JSON.parse(body);
const evt = EventSchema.parse(raw);
```
- Use `unknown` plus type guards; avoid `any`. In `catch`, narrow with `instanceof Error`.
- Raw SQL: request `unknown`, map each row through one mapper that converts numbers explicitly, or cast in SQL.
```ts
const rows = await ds.query<unknown[]>(sql, params);
return rows.map(toInvoiceRow); // Number(r.total_cents), checks Number.isSafeInteger
```
- Server-owned fields (organization, owner, status, paid amounts) are set from the auth context, never copied from the DTO. Do not spread a DTO into `save` or `update`; build the data object field by field.

**Regression test** Send a malformed payload and assert a 400 (or a thrown validation error for queue input). On every write endpoint, send privileged extra fields (`role`, `organizationId`, `amountPaid`) and assert they are rejected or unchanged. For the raw-SQL mapper, a test with a string numeric from the driver.

**Pitfall** `as Foo` on parsed data silences the rule and keeps the crash. `@IsOptional()` also skips validation for `null`, so `{"title": null}` reaches the database; use `@ValidateIf((_, v) => v !== undefined)` where null must fail. The type argument on a raw query is trusted, not checked, and raw queries ignore column name mapping and entity transformers. A typed raw result proves nothing about tenant scoping. Implicit conversion can turn the string `'false'` into `true`.

## 2. Promise fixes
**Fix** Choose by intent:
- Order matters or result needed: `await` or `return`.
- Sequential items: `for (const x of xs) await f(x);` not `forEach(async ...)`.
- Parallel items: `await Promise.all(xs.map(f))`, or `allSettled` followed by explicit handling of rejected entries.
- Truly fire-and-forget (audit ping, cache warm): the callee owns its failure and never rejects, and the call site marks intent:
```ts
async function warmCache(k: string): Promise<void> {
  try { await cache.warm(k); } catch (e) { logger.warn('warm failed', e); }
}
void warmCache(key);
```
- Long work that must outlive the response: put it on a queue, not a bare promise.
- A `return somePromise()` inside `try` skips the `catch`; write `return await somePromise()`.
- A promise in `if`, a ternary or a filter is always truthy: add `await` (an async permission check without it lets everyone through). `{...promise}` yields `{}`: spread the awaited value.
- Event handlers: wrap the body in try and catch with logging, or use one shared safe-handler wrapper.
- `new Promise(async ...)`: restructure into an async function.
- Methods passed as values lose `this`: pass an arrow or bind once.

**Regression test** Make the dependency reject and assert the process does not crash, the caller sees the error (or the log is written for fire-and-forget) and no partial write remains. For a guard, a test where the check resolves false and the response is 403.

**Pitfall** `void p` on a promise that can reject only hides it. Removing `async` changes a rejection into a synchronous throw, so callers using `.catch` stop catching. Disabling `checksVoidReturn` clears the list and leaves the bug. Unawaited writes inside a transaction callback can run after the transaction ended.

## 3. Tenant scoping
**Fix** Make the tenant id impossible to forget. A scoped repository or query helper whose methods require the tenant id as a typed argument, so the unscoped call does not compile:
```ts
class TenantRepo<T extends { organizationId: string }> {
  constructor(private repo: Repository<T>) {}
  findById(orgId: string, id: string) {
    return this.repo.findOne({ where: { id, organizationId: orgId } as FindOptionsWhere<T> });
  }
}
```
- The tenant comes from the verified token plus a current membership lookup, never from a header or body field. A missing tenant context throws; it never runs an unscoped query.
- Update and delete carry the same predicate. Return 404, not 403.
- Joins, eager relations and subqueries get an explicit tenant predicate on the joined alias. Raw SQL carries it in `WHERE`.
- Client-supplied foreign ids (vendor, category, parent) are checked to belong to the same tenant before save.
- Queue consumers, schedulers and sockets set tenant context themselves. Cache keys include the tenant id.
- Database row-level security as the last line: enabled and forced on tenant tables, policy with both `USING` and `WITH CHECK`, tenant set per transaction with `set_config(..., true)` inside the same connection as the queries, application role not superuser and without bypass.

**Regression test** Two-tenant e2e: tenant A creates a resource with a canary string; tenant B calls GET, PUT, PATCH, DELETE, list and bulk with A's id; expect 404 on every verb and the canary absent from every body. For row-level security, derive the table list from the schema and assert policies exist, and run requests over reused pooled connections.

**Pitfall** A local null check after an unscoped fetch hides the missing filter. A scoped repository does not cover raw SQL, joins or plain injected repositories. A query builder `where` with an undefined value can produce no match, while `find` options with `undefined` may drop the condition and return the first row. A session-level setting leaks across pooled connections. Comparing the token's user id to the id param is not an object-level check.

## 4. Permission by action name
**Fix** Replace role-name strings (`user.role === 'admin'`, `roles.includes(...)`) with a call to the permission service by action name, resolved per role from data:
```ts
@RequirePermission('invoice.refund')
```
A guard asks the service; roles are data bundles, so new roles inherit correctly. Default deny when a handler declares nothing. Record-level checks live in the service so every caller gets them. The client receives permission flags per action for UI gating.

**Regression test** A role matrix e2e: for each action, a role that has it succeeds, one that lacks it gets 403, a cross-tenant token gets 404, and a custom role built in data works without a code change.

**Pitfall** Admin endpoints living in ordinary controllers. A guard registered with `useGlobalGuards` runs after module-level guards. A guard that returns false for a missing credential gives 403 where 401 is right.

## 5. Constant-time compare and signed requests
**Fix** Compare secrets with `crypto.timingSafeEqual` on equal-length buffers (hash both sides first so length does not leak):
```ts
const a = createHash('sha256').update(given).digest();
const b = createHash('sha256').update(expected).digest();
if (!timingSafeEqual(a, b)) throw new UnauthorizedException();
```
For service-to-service calls and webhooks, replace static shared keys with signed requests: the provider's signature verified against the raw body (keep the raw bytes; verifying a re-serialised body fails or is bypassable), a timestamp tolerance, and for in-cloud callers the repository's identity-signed request scheme. Keys come from the secret manager, never a literal fallback.

**Regression test** Wrong signature, altered body, stale timestamp and missing header each return 401; a valid signed request passes.

**Pitfall** `===` on secrets leaks timing; a `@Public()` route for a webhook with no signature check is open. Ordering matters: verify the signature before parsing.

## 6. Safe redirect and message handler
**Fix** One `safeRedirect(raw, fallback)` helper that parses with `new URL(raw, location.origin)`, requires same origin, no credentials, and returns only path, query and hash; external hosts only from an exact https allowlist. One typed `onWindowMessage(allowedOrigins, schema, handler)` utility doing exact origin, source and schema checks. Replace every sink with these two; add a lint ban on raw `location.href = ` and raw message listeners outside them.

**Regression test** Table tests: `//evil.com`, `/\evil.com`, `https:evil.com`, `javascript:`, `data:`, non-string, valid path. For messages: wrong origin, suffix and prefix lookalikes, `'null'`, valid origin with bad schema.

**Pitfall** `startsWith('/')`, `indexOf(origin)` and `endsWith('.example.com')` are all bypassable.

## 7. Money module
**Fix** One module, imported by backend and both clients where possible:
- Amounts are integer minor units (`bigint` or safe integers); never floats.
- Parse user input from the string, by splitting at the decimal separator, never `parseFloat(s) * 100`.
- Rates are basis points (integers). One rounding mode (for example half-even, or half-up away from zero) in one function, documented once.
- Currency exponent comes from a table per currency.
- The server is authoritative: it computes and returns totals; clients display and submit the integer they were given.
```ts
export const toMinor = (s: string, exp = 2): bigint => { /* split on '.', pad or reject extra digits */ };
export const applyBps = (amt: bigint, bps: bigint): bigint => roundDiv(amt * bps, 10_000n);
```
- The payment rail is one backend decision exposed as a flag; clients do not choose it by their own rules.

**Regression test** A property test (fast-check): round trip `format(toMinor(x)) === x`; `a + b` split and recombined equals the total (no lost cent); tie cases such as `1.005`, `0.125`, negative halves; zero-decimal currencies. A contract test running the same fixtures through every client and the server.

**Pitfall** `toFixed` rounds the binary value. Mixed rounding points (round per line versus on the total) change invoices by a cent. Retries need a server-side idempotency key.

## 8. Idempotent webhook inbox
**Fix** Record the provider's event id first, process second, in one transaction:
```ts
await ds.transaction(async (m) => {
  const ins = await m.query(
    'INSERT INTO webhook_inbox(event_id, payload) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',
    [evt.id, evt]);
  if (ins.length === 0) return;      // duplicate delivery
  await applyEvent(m, evt);
});
```
Verify the signature first, return 2xx quickly after the commit, handle out-of-order events by state-machine checks, and have the queue consumers do the same. A new inbox table is a schema change: write the proposal and wait for approval.

**Regression test** Deliver the same event twice (and concurrently) and assert one side effect; deliver out of order and assert the final state.

**Pitfall** Check-then-insert without a unique key races. Acknowledging before commit loses events.

## 9. Breaking import cycles
**Fix** Order of preference:
1. Move shared constants, types and enums to a leaf module both sides import.
2. Extract the shared logic into a third service both depend on, so the dependency is one-directional.
3. Replace a direct call with an event the other side listens to, when the caller does not need the result.
4. Inject through a small interface or token (a read port) owned by the lower layer.
5. For entity relations, `Relation<T>` on the property type so the emitted metadata does not reference the class at load time.
`forwardRef` is a last resort that hides the cycle.

**Regression test** The dependency-boundary lint passes with no cycle; a module-boot test that the app context builds.

**Pitfall** Moving a file to dodge the lint without changing direction. `forwardRef` on both sides compiles and fails at runtime ordering.

## 10. Token storage: mobile and web
**Mobile fix** A key-value adapter backed by SecureStore for the auth library; split values larger than the size limit into chunks; remove old copies from AsyncStorage on first run after migration:
```ts
export const secureKv = {
  getItem: (k: string) => SecureStore.getItemAsync(k),
  setItem: (k: string, v: string) => SecureStore.setItemAsync(k, v, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  removeItem: (k: string) => SecureStore.deleteItemAsync(k),
};
```
**Web fix** In-memory token provider (re-login on reload), or a backend-for-frontend with real HttpOnly cookies. Do not claim a JavaScript-set cookie is HttpOnly. Pair with strict CSP.

**Regression test** Mobile: after login, nothing token-shaped in async storage. Web: no token-like key in `localStorage` or `sessionStorage`.

**Pitfall** Large values throw natively; keychain items survive reinstall; refresh-token rotation needs a single in-flight refresh (section 11).

## 11. Replacing timing hacks
**Fix** Wait for the thing itself. For server state, poll to a terminal state with backoff and a ceiling, or subscribe to a push event, and show a pending state:
```ts
const status = await pollUntil(() => api.getPayment(id), s => s.state !== 'pending', { maxMs: 30_000 });
```
Refresh: one shared in-flight promise.
```ts
let inflight: Promise<string> | null = null;
const refresh = () => (inflight ??= doRefresh().finally(() => { inflight = null; }));
```
In UI code, replace `setTimeout(fn, 0)` with the correct effect, ref or event handler; clean up timers on unmount.

**Regression test** Fake timers with a pending-then-done server; N parallel 401s cause one refresh.

**Pitfall** A bigger delay is not a fix. Polling without a ceiling spins forever; the terminal state must include failure.

## 12. React Compiler rules
**Fix**
- Set state in an effect: first ask whether the value can be derived during render; if so compute it inline or with `useMemo`, or reset by `key`. Only real external sources (subscriptions, storage hydration) keep an effect, ideally via `useSyncExternalStore`.
- Refs: read and write `ref.current` only in handlers and effects, never during render. If the value affects output, store it in state.
- Purity: no `Date.now()`, `Math.random()` or id generation in render; use a lazy `useState` initializer, a handler, or an effect.
- Immutability: copy before changing (`[...list, x]`), never push onto state or props.
```tsx
const total = useMemo(() => items.reduce((s, i) => s + i.cents, 0), [items]); // not effect + setTotal
```
**Regression test** A component test that interacts and asserts the displayed value updates in the same render pass (no stale frame), plus the lint rule passing.

**Pitfall** A targeted disable comment for a derivable value is a suppression, not a fix. Code that relied on re-render side effects can change once compiled; a passing lint is not proof of purity.

## 13. Symptom suppressions that are never accepted
Reject a patch that does any of these in place of the fix:
- Wrapping in `try/catch` that logs or ignores, so the failure is hidden.
- `as any`, `as unknown as T` or `as T` on data that was never validated.
- An empty `catch {}` or `.catch(() => {})`.
- `void` on a promise that can reject, with no owned catch.
- An `eslint-disable` or `@ts-ignore` comment, or loosening a rule config.
- Widening a type (`string` to `string | undefined`, `T` to `any`) to make the compiler quiet.
- A local null check after an unscoped fetch, which hides a missing tenant filter.
- Adding or editing a baseline entry, or editing the baseline by hand. The baseline only shrinks, by fixing code and regenerating through the repository tool.
- Skipping hooks or deleting a failing test.
If the real fix is blocked (schema approval, owner trade-off), report `blocked` with the proposal; do not ship a suppression.

---

## Sources
- https://docs.nestjs.com/application/validation
- https://typescript-eslint.io/blog/avoiding-anys/
- https://typescript-eslint.io/rules/no-unsafe-type-assertion/
- https://github.com/typescript-eslint/typescript-eslint/issues/8723
- https://typescript-eslint.io/rules/no-misused-promises/
- https://typescript-eslint.io/rules/no-floating-promises/
- https://typescript-eslint.io/rules/require-await/
- https://typescript-eslint.io/rules/unbound-method/
- https://github.com/nestjs/nest/issues/10398
- https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/
- https://wstg.owasp.org/latest/16-API_Testing/02-API_Broken_Object_Level_Authorization/
- https://wstg.owasp.org/latest/16-API_Testing/07-Mass_Assignment/
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://docs.nestjs.com/security/authorization
- https://typeorm.io/docs/data-source/null-and-undefined-handling/
- https://docs.nestjs.com/tutorials/payments-webhooks
- https://saikat.com.bd/blog/payment-idempotency-and-transactions
- https://www.hibug.me/javascript-floating-point-money-rounding
- https://docs.nestjs.com/fundamentals/circular-dependency
- https://docs.expo.dev/versions/latest/sdk/securestore/
- https://github.com/aws-amplify/amplify-js/issues/3436
- https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html
- https://react.dev/reference/eslint-plugin-react-hooks
- https://react.dev/reference/eslint-plugin-react-hooks/lints/purity
- https://react.dev/reference/eslint-plugin-react-hooks/lints/refs
- https://react.dev/reference/eslint-plugin-react-hooks/lints/set-state-in-effect
- https://eslint.org/docs/latest/use/suppressions
