# Classes and flags

Each test gets exactly one class. The scanner collects every assertion in the test body, including the
`beforeEach`/`beforeAll` of its describe chain, the bodies of local and imported helper assertion functions, and
the implicit assertion of an RNTL `getBy*`/`findBy*`. Tests declared inside a `for`/`for...of`/`while` loop or a
`rows.forEach(...)` callback count once per syntactic `it` and carry `parametrized: true` (as `it.each` does); the
loop variables are inputs, not doubles. It then gives each assertion a kind and keeps the strongest:

```
HAS_INDEPENDENT_ORACLE > INTERACTION_ONLY (computed, negative) > ECHO_ONLY > INTERACTION_ONLY/forwarded > WEAK_ONLY > INERT
```

`forwarded` ranks below `ECHO_ONLY`. A test whose only check is "the repo was called with the id I passed" proves
less than one that at least checks the returned value reached the caller. The round-2 prototype evidence showed
that forwarded interactions survive the empty-body mutant at least as often as echoes.

Where the expected value comes from decides the class:

- **Source.** A value a double produced: `mockReturnValue`/`mockResolvedValue`/`mockImplementation` (Jest and
  `vi.*`), `jest.fn(impl)`, `jest.mock`/`vi.mock` factories, `useValue`, `createMock({...})`, HttpTestingController
  `req.flush(x)`, fixture builders, and mock factories imported from a local helper file (one level). Aliases are
  followed to a fixpoint.
- **Echo.** An expected value that is a source, a property of one, a literal that also appears in one (except
  `0`, `1`, booleans, `null`), or an array or object made only of these.
- **Not an echo.** A literal also driven in as input (the user typed it, the test passed it), a value the SUT had
  to select among several candidates, a composition of two sources, a key no double produced, a relational
  matcher (`toBeGreaterThan`), a thrown error type (`rejects.toBeInstanceOf`, or `toBeInstanceOf(XError)` on a
  caught error), an HTTP status through supertest, an `expect*`-named helper method on a fixture object
  (`f.expectGolden(...)`, not a method of the SUT), and a short literal inline snapshot (below).

**SUT resolution.** First the source named after the spec in the same folder (`x.service.spec.ts` ->
`x.service.ts`). Otherwise the spec's imports of non-test source modules: the module(s) whose exports the tests
use as the root of what they exercise (called, constructed, `module.get(X)`, `<X />`) are the SUT; a symbol only
passed to another imported symbol (`new Controller(new Repo(table))`) is a collaborator. Ties keep every tied
module. The SUT feeds `MOCKS_SUT`, `PRIVATE_ACCESS`, the ECHO sub-class and `PROD_IN_EXPECT`.

## HAS_INDEPENDENT_ORACLE

At least one live assertion has an expected value the doubles did not produce. This does not prove the test is
good: the value can still be copied from the code's output. That is `break-probe`'s and the reviewer's job.

## INTERACTION_ONLY

Only call assertions (`toHaveBeenCalledWith`, `toHaveBeenCalledTimes`, `expectOne`, `not.toHaveBeenCalled`).

- **computed**: the arguments are something the SUT built (`{ amountCents: 1500, currency: 'usd' }` from a
  quote). For a command to an unmanaged system (email, SQS, Stripe, a webhook), this is the contract, and it is
  classed as an effect, not an interaction, when the receiver is an outbound adapter.
- **negative**: only "X was not called". Correct for a refusal path when paired with the error; alone, it
  passes if the code throws before reaching X for an unrelated reason.
- **forwarded**: only "called with what the test passed in".

Bad (query, forwarded):

```ts
it('finds the order', async () => {
  await service.findOne('o-1');
  expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'o-1' } });
});
```

Good: assert what the caller gets, against a real repository in an integration test, or at least the mapped
result plus the tenant filter the SUT must add:

```ts
expect(await service.findOne('o-1', orgA)).toMatchObject({ id: 'o-1', status: 'OPEN' });
expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 'o-1', organizationId: orgA } }); // computed: orgA scope
```

Fix: for a query, assert the outcome or the state. For a command, keep the interaction and make the arguments
exact.

## ECHO_ONLY

Every live expected value is something a double returned.

- **passthrough**: the SUT method is at most three statements that forward their parameters to one collaborator
  (`return this.repo.find(x)`). The test can only fail if the forwarding line is deleted. Fix: delete the unit
  tests of the pass-through and cover the endpoint with one HTTP-level test against the real collaborator
  (`integration-testing`).
- **logic**: the SUT has logic between the double and the result, but the test picked inputs where the logic
  does nothing (one candidate in a filter, one org in "first org", a mapping of a field to itself). Fix: derive
  the expected value from the spec and choose inputs where the logic changes the output (two candidates, a
  boundary, a field that must be transformed).
- **unknown**: the SUT could not be resolved (a hook, a module function, a component).

Bad:

```ts
repo.findOne.mockResolvedValue(order);
expect(await service.getOrder('o-1')).toEqual(order);
```

Good (logic: totals must exclude cancelled lines; the expected value comes from the spec):

```ts
repo.findLines.mockResolvedValue([line(500), line(700, { cancelled: true }), line(250)]);
expect(await service.total('o-1')).toBe(750);
```

Legitimate echoes (do not "fix"): a title that claims identity ("keeps the original message", "rethrows",
"propagates"); an allow-row of an authorization table whose deny rows have independent oracles; a form loading
stored values; an exact user-facing message copied into the expected value on purpose. The JSON marks the first
case with `identityClaim: true`.

## WEAK_ONLY

The only live assertions say something exists or did not throw.

- **existence**: `toBeDefined`, `toBeTruthy` on a non-boolean, `not.toBeNull`, `not.toThrow()`, bare `toThrow()`,
  type-only checks (`expect(typeof x).toBe('number')`, `toBeInstanceOf(Foo)` that is not an error class,
  `toEqual(expect.any(Number))` or an object whose every value is `expect.any(...)`; flag `TYPEOF_ONLY`),
  bare `toHaveBeenCalled()`, `resolves.toBeUndefined`, `toBeUndefined` on a plain variable or call, `toEqual([])` when the
  test itself set the double to `[]`.
- **ui-presence**: a bare RNTL `getBy*`/`findBy*` statement, or `expect(screen.getByText(x)).toBeTruthy()`, where
  `x` is a static label rather than a value the screen computed.
- **snapshot**: only `toMatchSnapshot`/`toMatchInlineSnapshot`. Exception: an inline snapshot (`toMatchInlineSnapshot`
  or `toThrowErrorMatchingInlineSnapshot`) with no property matchers, at most 6 leaf values in at most 12 lines,
  and nothing generated (`Any<...>`, ISO dates, uuids, 10+ digit numbers, `[Function]`) is a literal oracle the
  reader can check at a glance, so it counts as independent. Six leaves fit a typical public error payload
  (`status`, `error`, `message`) or a small DTO with room to spare; past that a reviewer stops reading and the
  snapshot is regenerated blindly.

`toBeDefined` followed by a strong assertion is not weak: the class takes the strongest assertion. Mixed presence
and absence checks in one test (this shows, that does not) count as UI state, which is independent.

Bad: `expect(screen.getByText('Balance')).toBeTruthy();`
Good: `expect(screen.getByText('$1,250.00')).toBeTruthy();` (the formatted amount the screen computed), or
`expect(result).toEqual({ status: 'PAID', paidCents: 1250 })`.

Fix: the strongest observable assertion: the exact value, the exact text, the status and body, the stored row.

## INERT

No assertion can run.

- **none**: no assertion at all (the test calls the code and stops).
- **unawaited**: `expect(p).resolves...`/`.rejects...` neither awaited nor returned.
- **conditional**: every assertion is inside an `if` without an asserting `else`, a `&&`/`||`/ternary, a
  `catch` whose `try` has no `fail`/`throw`, a `.catch(...)` or a subscribe error callback, with no
  `expect.assertions(n)`/`expect.hasAssertions()`.
- **no-matcher**: `expect(x)` with no matcher call.

Bad:

```ts
try { await service.refund(order); } catch (e) { expect(e).toBeInstanceOf(RefundWindowClosedError); }
```

Good: `await expect(service.refund(order)).rejects.toThrow(RefundWindowClosedError);`

## Flags

| Flag | Fires when | Fix |
|---|---|---|
| `MOCKS_SUT` | `jest.mock`/`vi.mock` of the module under test, or `spyOn(sut, 'own').mockX(...)` on a method of the unit under test | test through the real method; mock only collaborators |
| `PROD_IN_EXPECT` | the expected value is computed by a production function imported into the spec (`expect(x).toBe(hashToken(y))`), including a function of the module under test itself (`expect(breakdown(a, d).fee).toBe(lateFeeCents(a, d))`, also through `const expected = ...`). The same function on both sides (`f(a)` equals `f(b)`, a metamorphic relation), constructors and negated assertions are not flagged | write the expected value as a literal from the spec |
| `PRIVATE_ACCESS` | `sut['private']`, `(sut as any).x` on a private member, or an ES `#field` | test through the public interface |
| `REFLECTION` | `Reflect.getMetadata`, decorator metadata reads in a test body | one HTTP-level test proves the decorator works |
| `KEY_ORDER_EQUALITY` | `JSON.stringify(a)` compared to another stringify or to a JSON object literal with 2+ keys (string or number values); `Object.keys(x)` compared to an array of 2+ keys | `toEqual` on the object; `expect.arrayContaining` or sort first |
| `CALL_COUNT_NON_CONTRACT` | `toHaveBeenCalledTimes(n)` on an internal collaborator, when neither the title nor the file is about counting (once, cache, retry, poll, at most, exactly) | drop the count or name the contract in the title |
| `MOCK_NON_OWNED` | `jest.mock` of an npm package or `createMock<ThirdPartyType>()` outside an adapter spec | wrap the package in an adapter we own; mock the adapter |
| `GUARD_BYPASS` | `overrideGuard(G).useValue({ canActivate: () => true })` in an auth, permission, tenant or role spec; `subject: true` when G is the guard the spec is about | test the guard with real allow and deny cases; keep the override only in specs about something else |
| `SNAPSHOT_ONLY` | every live assertion is a snapshot | assert the values that matter |
| `PASSTHROUGH_SUT` | the test is ECHO, INTERACTION or WEAK and the SUT method only forwards | one HTTP-level test instead of more unit assertions |
| `RETRY_MASK` | the test runs under `jest.retryTimes(n)`, mocha `this.retries(n)`, or a `{ retry: n }` / `{ retries: n }` option on its `describe` or `it` (Vitest) | find the race or the flake; a retry makes a test that fails one run in three pass |
| `STATUS_ONLY` | an HTTP test whose only non-weak assertions are a 2xx status (supertest `.expect(200)`, `expect(res.status).toBe(201)`, `HttpStatus.OK`); a 4xx/5xx status is the contract and is not flagged. In a spec that asserts 401/403 somewhere (an authorization matrix), a row with nothing but the 2xx status is the allow side of the gate and is not flagged | assert the body and, for a write, the stored state |
| `ALLOW_ALL_DOUBLE` | the test claims authorization (its title chain matches auth/permission/role/tenant/policy or allow/deny/forbid/access) and runs against a permission double that only returns true: `{ can: jest.fn(() => true) }`, `hasPermission: jest.fn().mockResolvedValue(true)`, `perm.canX.mockReturnValue(true)`, `spyOn(x, 'isAllowed').mockReturnValue(true)`, in the test or in setup in scope. Not flagged when the same double is made to deny or decide anywhere in the file (a table with allow and deny rows), for a bare `true` in data (`{ canEdit: true }`), or for `canActivate` (guards stay `GUARD_BYPASS`) | add the deny case, or use the real permission table |
| `TYPEOF_ONLY` | the test is `WEAK_ONLY` and checks only types (`typeof`, `toBeInstanceOf`, `expect.any`) plus existence | assert the value |

`MOCKS_SUT` and `INERT` were 100% precise in calibration and are safe for `--fail-on`. `GUARD_BYPASS` (setup-level
guard overrides and blanket permission stubs, file-level finding) and `ALLOW_ALL_DOUBLE` (per test, gated on the
title) share one detector for "the double always allows"; a guard override is reported only as `GUARD_BYPASS`. `GUARD_BYPASS` without
`subject` is mostly collateral (a controller spec that switches off JWT to test something else); read it, do not
gate on it.
