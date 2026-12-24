# Test smell catalog (TypeScript: Jest, Vitest, RNTL, Playwright, Cypress)

Detection tiers: **GATE** = deterministic, high confidence, ratchet candidate; **REPORT** = heuristic hypothesis;
**JUDGE** = needs semantics. Detectors err toward not firing. Every hit is confirmed by quoting the line before it
becomes a finding. `smell-scan.mjs` rule ids are given where the script covers the smell. Severity rises to S0/S1 when
the test is in Tier 0/1 code.

| # | Smell | Why it matters | Detection | Tier, severity |
|---|---|---|---|---|
| 1 | No assertion | cannot fail except by throwing | `NO_ASSERT`; `jest/expect-expect` with `assertFunctionNames`; RNTL bare `getBy*` is an implicit assertion (`IMPLICIT_ASSERT_ONLY`) | GATE, S2 |
| 2 | Un-awaited async assertion | matcher never evaluated | `UNAWAITED_ASYNC_EXPECT`; `jest/valid-expect` (`alwaysAwait`), `valid-expect-in-promise`, `no-floating-promises`; supertest chain not awaited or returned; Playwright `missing-playwright-await`; Angular `fakeAsync` without `tick`/`flush` | GATE, S1 |
| 3 | Conditional or swallowed assertion | passes when the branch is not taken or nothing throws | `CONDITIONAL_EXPECT`, `EMPTY_CATCH`; `jest/no-conditional-expect`; fix with `await expect(p).rejects.toThrow(X)` | GATE, S1 |
| 4 | Tautology | always true | `TAUTOLOGY`: `expect(x).toBe(x)`, `expect(true).toBe(true)`, expect on a literal; also expected rebuilt from the call's own arguments | GATE, S1 |
| 5 | Mock echo | passes with production deleted | stub `mockResolvedValue(a)` then `expect(await svc.f()).toEqual(a)` where `f` is the stub; every assertion is `toHaveBeenCalled*` on internals | REPORT then JUDGE, S1 |
| 6 | Mocking the unit under test | tests the mock | `jest.mock`/`vi.mock` of the module the spec is named after; `spyOn(unit, 'f').mockReturnValue` on the unit's own method | GATE, S1 |
| 7 | Overmocking | structure-sensitive | 5+ module mocks per file is a warning; the judge reports only semantic damage | REPORT, S3 |
| 8 | Mocked data layer | hides tenant filters, constraints, transactions | `getRepositoryToken` with `{ findOne: jest.fn() }`, `createMock<Repository>`, asserting `toHaveBeenCalledWith({ where: { id } })`; when the expected argument lacks the tenant, it "pins vulnerable behavior" | REPORT then JUDGE, S1 in Tier 0/1 |
| 9 | Weak matcher as the only oracle | passes on wrong values | `WEAK_ONLY`: `toBeDefined`, `toBeTruthy`, bare `toThrow()`, `not.toThrow`, bare `toHaveBeenCalled()` | REPORT, S2 |
| 10 | Vague matcher for a known value | loose | `expect.anything()`, `expect.any(Number)`, `toMatchObject` where the exact value is known | REPORT, S2 |
| 11 | Status-only API test | passes on a wrong body or wrong side effect | `STATUS_ONLY`: supertest `.expect(200)` with nothing else on a mutating endpoint | REPORT, S2 |
| 12 | Snapshot-only or large snapshot | rubber stamp, blindly updated with `-u` | `SNAPSHOT_ONLY`; `jest/no-large-snapshots`; snapshot churn from `git-cochange.mjs`. Small snapshots of stable serialized output are fine | REPORT, S2 |
| 13 | Oracle copied from output | pins current behavior, bugs included | float noise like `2.9000000000000004`, literals identical to a computed value, expected built with the production helper | JUDGE, S1 |
| 14 | Reimplemented algorithm | mirrors the code, shares its bugs | `price * qty * (1 + TAX_RATE)` in the test; loops or branches building the expected value | JUDGE, S1 |
| 15 | Focused test | silently shrinks the suite | `FOCUSED`; `no-focused-tests`; Vitest `--allowOnly=false`; Playwright `forbidOnly` | GATE, S1 |
| 16 | Disabled test | dead or hidden failure | `DISABLED`, `TODO`; `no-disabled-tests`, `no-commented-out-tests`; any skip in an auth, webhook or tenant spec is S0/S1 | GATE, S2 |
| 17 | Retry or flake masking | green by rerun | `RETRY`; Playwright `retries` without `failOnFlakyTests`; `forceExit`; raised timeouts | GATE, S2 |
| 18 | Fixed sleep | flaky and slow | `SLEEP`; `playwright/no-wait-for-timeout`; `cy.wait(<number>)` | GATE, S2 |
| 19 | Nondeterminism | flaky | unseeded random data, `new Date()` without fake timers, shared singletons, fixed ports, order dependence (found by random seeds) | REPORT then runtime proof, S2 |
| 20 | Assertion on irrelevant detail | brittle | exact log text, call order of internals, private component fields, RNTL `UNSAFE_*`, style props, `testing-library/no-node-access` | REPORT, S3 |
| 21 | Framework or scaffold test | no value | `SCAFFOLD`: `it('should create', () => expect(component).toBeTruthy())`; delete only when app boot or other tests prove the DI wiring | REPORT, S3 |
| 22 | Fake property test | vacuous | `fc.property(fc.constant(...))`, `fc.pre` filtering almost everything, a predicate that ignores its input, tiny `numRuns`, a property that restates the implementation | JUDGE, S1 |
| 23 | Secrets or real PII in fixtures | leak, hidden coupling | `SECRET_LIKE` (live Stripe keys, AWS keys, private keys); prod-derived dumps, real-looking emails and phones | GATE, S0/S1 |
| 24 | Test-only branch in production | auth bypass if the env is wrong (CWE-489) | `TEST_BRANCH_IN_PROD`: `NODE_ENV === 'test'`, `JEST_WORKER_ID`, `VITEST`, magic OTPs, `skipAuth` | GATE then JUDGE, S0 until proven unreachable in prod |
| 25 | Security switched off for tests | authz never exercised | `GUARD_OVERRIDE` with `allowAll`, `MOCK_PERMISSION_TRUE`, `TLS_DISABLED` | REPORT, S0/S1 by ratio and tier |
| 26 | Config tampering | changes results | custom `setupFiles`, `globalSetup`, reporters or `testRunner`; lowered thresholds; new excludes | GATE, S1 |

## AI-written test failure modes

What the auditor expects to find in agent-written suites, and what EDIT workers must never do:
- Tests that pass but assert nothing meaningful: high line coverage with a very low mutation score.
- Expected values copied from the current output, so the test pins the bug. Mutation score cannot see this; only the
  oracle-source question can.
- Over-mocking, including mocking the unit under test and asserting the mock's own return.
- Happy path only: no null, empty, negative, boundary or error cases; `catch` blocks never exercised.
- Async mistakes: missing `await`/`return`, assertions inside callbacks that never run.
- Cheats when asked to make things green: deleting a test or spec; adding skip, only, todo or `@ts-expect-error`;
  loosening `toEqual` to `toMatchObject`, `toBeDefined` or `toBeTruthy`; removing call-count checks; widening
  tolerances; replacing exact strings with regexes; `-u` on snapshots; moving `expect` into `catch`; dropping `await`;
  mocking the failing dependency; adding retries or timeouts; lowering thresholds; `NODE_ENV === 'test'` or fixture
  literals in production code; tests that call every method with no assertion to touch coverage.
The diff gate (`test-audit/scripts/test-diff-gate.mjs`) catches the mechanical ones.
