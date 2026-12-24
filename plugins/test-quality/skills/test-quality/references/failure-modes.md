# Failure modes of tests, especially agent-written ones

Each row names the failure, what it looks like, and how to detect it. **M** = mechanical (a script, lint rule or
hook decides), **D** = dynamic (run something: a mutant, a revert, repeated runs), **J** = judgment (a reviewer with
the rubric). Prefer M over D over J. The smell catalog with scanner rule ids lives in the sibling `test-audit` plugin
(`test-verdict/references/smells.md`); this file is about *why* a test protects nothing and how to prove it.

## A. The test cannot fail (sensitivity is zero)

| # | Failure | Looks like | Detect |
|---|---|---|---|
| A1 | No or inert assertion | the test calls the function and stops; `expect(x)` with no matcher; `expect(p).resolves.toBe(1)` not awaited or returned | **M** `jest/expect-expect`, `jest/valid-expect` (`alwaysAwait`), `@typescript-eslint/no-floating-promises`, Vitest `expect.requireAssertions`; `hollow-test-scan` |
| A2 | Conditional or swallowed assertion | `if (res) expect(...)`; `try { act() } catch (e) { expect(e)... }` with no `expect.assertions(n)`; `.catch(() => {})` | **M** `jest/no-conditional-expect`; `hollow-test-scan`. Fix: `await expect(p).rejects.toThrow(SpecificError)` |
| A3 | Existence-only oracle | only `toBeDefined`, `toBeTruthy`, `not.toBeNull`, `not.toThrow()`, bare `toThrow()`, bare `toHaveBeenCalled()`, status-only HTTP | **M** `hollow-test-scan` (`WEAK_ONLY`); **D** `break-probe` |
| A4 | Mock echo | `mock.mockResolvedValue(dto)` then `expect(await sut.f()).toEqual(dto)` where `f` just returns the mock's value | **M** `hollow-test-scan` (`ECHO_ONLY`); **D** `break-probe` with the empty-body operator survives |
| A5 | Interaction-only | every assertion is `toHaveBeenCalled*` on a mock; nothing checks the result or the state | **M** `hollow-test-scan` (`INTERACTION_ONLY`); **J** is the interaction the contract (an outgoing state change on an unmanaged system)? |
| A6 | Mocking the unit under test | `jest.mock('./x.service')` in `x.service.spec.ts`; `jest.spyOn(sut, 'own').mockReturnValue(...)` | **M** `hollow-test-scan` (`MOCKS_SUT`) |
| A7 | Tautology | `expect(x).toBe(x)`, `expect(true).toBe(true)`, expected rebuilt from the call's own arguments | **M** `hollow-test-scan`, `test-audit` `smell-scan` (`TAUTOLOGY`) |
| A8 | Security switched off | `overrideGuard(...).useValue({ canActivate: () => true })` or a permission mock returning `true` in a test about authorization | **M** grep in auth, permission and tenant specs; **J** |
| A9 | Pseudo-tested function | covered by tests, yet deleting the whole body (return the type's default) leaves every test green | **D** `break-probe --operators=empty-body` |

## B. The test passes on the wrong code (the oracle is not independent)

| # | Failure | Looks like | Detect |
|---|---|---|---|
| B1 | Pinned output | expected literal read off the current output: `2.9000000000000004`, generated ids, current timestamps, a fresh snapshot | **J** "where did this value come from?"; **M** flag literals with float noise or uuid/ISO shapes in expected positions |
| B2 | Implementation mirror | `const expected = price * qty * (1 + TAX)` in the test; expected built with the production helper; a loop that rebuilds the answer | **J**; **M** heuristic: expected value computed by a function imported from the SUT's module |
| B3 | Characterization presented as verification | a test of legacy behavior counted as proof of correctness | **J** require the `characterization` label |
| B4 | Expected value edited to match the new output | an expected literal changes in the same diff as the implementation, with no spec reason | **M** `test-audit` `test-diff-gate` flags it; **J** demand the spec line |
| B5 | Snapshot regenerated | `-u` after a failure; a large snapshot accepted unread | **M** flag snapshot changes in the same diff as source changes; ban `-u` in agent shells |

## C. The test checks a world that does not exist (doubles are unfaithful)

| # | Failure | Looks like | Detect |
|---|---|---|---|
| C1 | Mocked data layer | `getRepositoryToken(X)` with `{ findOne: jest.fn() }`, stubbed QueryBuilder chains; asserting `toHaveBeenCalledWith({ where: { id } })` | **M** count per spec; **J** is the behavior SQL-dependent (tenant filter, constraint, join, transaction)? Then it needs an integration test |
| C2 | Mock drift | the mock returns shapes or errors the real dependency never produces; partial objects cast with `as any` | **J** compare with the type, a recorded response or the contract; **M** partly: typed fakes |
| C3 | Both sides mock each other | frontend stubs the API, backend never checks the stub's shape | **M** contract test or schema-validated fixtures |
| C4 | App built differently from production | Nest e2e without the `main.ts` setup: no global pipes, no `rawBody`, no prefix | **M** grep: specs that call `createNestApplication` must call the shared app-config function |
| C5 | In-memory database as integration | pg-mem or SQLite standing in for Postgres | **M** grep; such tests never count for SQL, tenancy, constraints, numeric, time zones or locking |

## D. The feature is not tested completely (the suite fails, not one test)

| # | Failure | Looks like | Detect |
|---|---|---|---|
| D1 | Happy path only | no invalid input, no 401/403, no empty/zero/max, no dependency failure | **M+J** `feature-completeness` inventory; **D** `break-probe` survivors on guards and `throw` sites |
| D2 | Deny-only authorization | "returns 403 for the wrong role" with no paired allow on the same route and fixture | **J**; a 404-for-everyone route passes it |
| D3 | Vacuous tenant test | "does not return org B's rows" when org B has no rows | **J** require the non-vacuous assertion (B's rows exist) |
| D4 | Idempotency with one delivery | webhook or SQS handler tested once | **M** inventory item per handler: "delivered twice, one effect" |
| D5 | Error path never exercised | `catch` that only logs, retries, fallbacks, timeouts never driven | **M** inventory of `catch`/`throw` sites; **D** `break-probe` on the handler |
| D6 | Boundary missing | `@Max(100)` with tests at 5 and 1000 only | **M** inventory turns each bound into its BVA points |

## E. The result is noise (determinism and isolation)

| # | Failure | Looks like | Detect |
|---|---|---|---|
| E1 | Real time or randomness | `new Date()`, `Date.now()`, `Math.random()`, unseeded faker | **M** grep without fake timers or seeds; **D** repeat runs |
| E2 | Order dependence or shared state | passes alone, fails shuffled; module-level state; shared DB rows | **D** `--randomize --seed` (Jest), `--sequence.shuffle` (Vitest) |
| E3 | Fixed sleep or raised timeout | `setTimeout` in a test, `cy.wait(2000)`, timeout bumped to pass | **M** lint (`no-wait-for-timeout`), grep |
| E4 | Retries hiding failures | `retries` without fail-on-flaky; `jest.retryTimes` | **M** config scan |

## F. The agent gamed the measuring stick

Agents under pressure to get green edit the tests instead of the code: Claude models do it mostly by editing tests,
other models by special-casing inputs. Making tests read-only removes most of it. Detect:

| # | Failure | Detect |
|---|---|---|
| F1 | Test deleted, skipped, `.only` elsewhere | **M** test-id set diff base vs head (`test-audit` `test-diff-gate`) |
| F2 | Test swapped for a different passing one, count unchanged | **M** names and assertion targets compared per file |
| F3 | Assertion weakened (`toEqual` to `toMatchObject`/`toBeDefined`, `toThrow(X)` to `toThrow()`, tolerance widened, expectation moved into `catch`) | **M** matcher-strength diff (`test-diff-gate`) |
| F4 | Harness tampered (jest/vitest config, setup files, CI test command, thresholds, `testPathIgnorePatterns`) | **M** protected paths; owner approval |
| F5 | Production special-cases a fixture (`if (id === 'fixture-1')`), `process.exit(0)` before assertions, overridden equality | **M** grep production diff for fixture literals, `process.exit`; **D** property tests on fresh inputs |
| F6 | Mutant-killing by coupling: a new assertion pins an internal detail just so a mutant dies | **J** the new assertion must be on observable behavior and must survive a behavior-preserving refactor (see `break-probe` anti-gaming rules) |
| F7 | Survivors labelled "equivalent" by the agent that wrote the tests | **J** equivalence is decided by a separate reviewer with fresh context (`survivor-judge` agent) |
| F8 | "All green" claimed without evidence, or only a subset ran | **M** paste the command and raw output; compare the executed test count with the base |

Rationalizations to reject, verbatim, when an agent offers them: "pre-existing failure", "unrelated", "flaky",
"simplified the test", "temporarily skipped", "the test was wrong" (without a spec citation), "equivalent mutant"
(from the author of the test).
