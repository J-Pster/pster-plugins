# The canon: what a good test is, what a bad test is

Distilled from Beck (Test Desiderata, Canon TDD), Khorikov (*Unit Testing Principles, Practices, and Patterns*),
*Software Engineering at Google* ch. 11 to 14 and Testing on the Toilet, Fowler's bliki, Meszaros (*xUnit Test
Patterns*), Freeman and Pryce (*GOOS*), Rainsberger, Dodds, Spotify, and the test-oracle literature (Barr et al.).
URLs are in `sources.md`. Where the authors disagree, the resolution used by this plugin is stated in section 5.

## 1. The core rule

A test has value only when it does both of these:

1. **It fails when the behavior breaks** (sensitivity). Khorikov: protection against regressions. Beck: Behavioral.
   Google: fidelity. Meszaros names the failure mode *Neverfail Test*.
2. **It stays green when the behavior is intact** (resilience). Khorikov: resistance to refactoring. Beck:
   Structure-insensitive. Google: unchanging tests. Meszaros: *Fragile Test*.

Khorikov makes the pillars multiply: a test that scores zero on one of them is worth zero, however well it does on
the others. That is the published form of the owner's rule "a test that does not fail when the line it tests breaks
is useless".

The owner's second rule, "a test of a feature that does not test it completely is useless", is a property of the
**suite**, not of one test. It needs a different check: a list of the feature's behaviors, each mapped to a test that
fails without it (Beck's Test List, Google's "test behaviors, not methods" and Beyoncé rule, Meszaros's *Untested
Requirement*). Mutation cannot measure it: a requirement that was never implemented has no line to mutate.

Vocabulary used in this plugin, because the literature uses "false positive" in opposite senses:
- **missed bug**: the test passes while the behavior is broken.
- **false alarm**: the test fails while the behavior is correct.

## 2. Definition of a good test

A good test is an automated check of **one specified behavior**, exercised **through the interface its real
clients use**, whose **expected outcome comes from the specification, not from the implementation**, and which:

1. fails for every plausible defect in that behavior (sensitivity);
2. passes under every behavior-preserving change: refactor, rename, helper extraction, an equivalent query
   (resilience);
3. gives the same result every run, in any order, alone or in parallel (deterministic, isolated);
4. runs fast enough for its level;
5. on failure names the broken behavior with expected and actual (diagnosable);
6. costs less to keep than the risk it covers.

A **feature's suite** is good when every behavior in the feature's spec (rules, boundaries, error paths, permission
cases, tenant scope, idempotency, dependency failures) has at least one good test at the lowest level where that
behavior is fully observable, plus one test per integration seam proving the pieces are wired.

## 3. Definition of a bad test

A test is bad when it scores about zero on sensitivity **or** on resilience. Named forms:

| Form | What it looks like | Why it is zero |
|---|---|---|
| Neverfail / inert | no assertion, un-awaited assertion, assertion inside an `if` or `catch` that never runs | cannot fail |
| Existence-only oracle | only `toBeDefined`, `toBeTruthy`, `not.toThrow`, bare `toHaveBeenCalled()`, `status 200` | passes on almost every wrong value |
| Mock echo | the mock is told to return X, the test asserts X comes back | passes with the production logic deleted |
| Mocking the unit under test | `jest.mock` of the module the spec is named after; spying the SUT's own methods | tests the mock |
| Interaction-only on a query | `expect(repo.findOne).toHaveBeenCalledWith(...)` with no assertion on the result | checks wiring, not the outcome; breaks on refactor |
| Implementation mirror (change detector) | expected value computed with the SUT's formula or helper; call order between in-process classes; SQL text | zero resilience: fails on every refactor (Khorikov scores it high on catching regressions and zero on refactoring); and when the formula it copies is wrong, it confirms the bug |
| Pinned output | expected value pasted from a run (odd float tails, generated ids, current timestamps), snapshot accepted without review | locks the current behavior in, bugs included |
| Mocked world | a mocked repository, `HttpClient` or SDK returns shapes the real one never returns | passes only if the mock is right, which nobody checks |
| Partial feature test | happy path of a feature whose risk lives in rules, boundaries and refusals | the risky behavior has no test |
| Erratic | real clock, randomness, network, order dependence, fixed sleeps | its result carries no information |
| Obscure / Mystery Guest / Eager | expected value depends on setup the reader cannot see; many behaviors in one test | cannot be trusted or diagnosed |

## 4. Sixteen properties, each with a concrete check

An agent checks these on one concrete test (1 to 7, 9 to 16) or on a feature's suite (8).

| # | Property | How to check it on a real test |
|---|---|---|
| 1 | **Sensitive** | Break the production lines the test claims to cover (flip a condition, move a boundary, return a default, delete a side effect, drop the tenant key from a `where`). The test must go red **with an assertion failure**. `break-probe` does this mechanically. A surviving, non-equivalent mutant is a finding. |
| 2 | **Has a real oracle** | At least one assertion on an outcome the client cares about: return value, HTTP status **and** body, the row read back, the emitted message, the rendered text. `hollow-test-scan` classifies the oracle. |
| 3 | **Independent oracle** | Each expected value is a literal or comes from the spec, a ticket, a DB constraint, a domain rule or a hand computation. Flag expected values built with the SUT's helper or formula, loops that rebuild the answer, and literals that look pasted from a run. |
| 4 | **Resilient** | Run the refactor thought experiment: rename a private member, extract a helper, replace `save` with `insert`, reorder independent calls. Would the test fail? Flag `(service as any)`, `component['x']`, spies on the SUT's own methods, call-order assertions between your own classes, SQL-string assertions. |
| 5 | **Observes at the right boundary** | Name the unit's client (HTTP caller, component user, another module). Every input the test uses and every assertion it makes must be something that client can do or see. |
| 6 | **Doubles used correctly** | Classify each double. Managed dependency (our own Postgres): real. Unmanaged (Stripe, SES, SQS, Cognito, KMS, Twilio, another repo's API): fake or mock, on an adapter we own. In-process collaborators: real. Never assert on a stub (a query). Interaction assertions only for outgoing, state-changing calls to unmanaged dependencies, or where count or order is the requirement. |
| 7 | **Faithful doubles** | Each fake or stubbed response is backed by a contract test, a recorded real response, or the real type. Flag stubs returning shapes the real dependency cannot return. |
| 8 | **Feature-complete** (suite) | Build the behavior list from the spec and from the code (`feature-completeness`). Map each item to a test. Unmapped items are gaps even at 100% line coverage. |
| 9 | **One behavior per test** | The title states one behavior and its expected outcome. No "and". All assertions belong to that outcome. A title that mirrors a method name (`process()`) is a smell. |
| 10 | **Deterministic** | No real clock, random, network or sleep; time and ids injected. **Admission rule for a new or changed test (the single source; other files point here):** 10 runs with retries off, plus 3 runs each with a different shuffle seed; one outcome in all 13. Per-runner commands: `flakiness.md`. |
| 11 | **Isolated** | Same result alone, shuffled and in parallel. No dependence on rows or objects another test created. |
| 12 | **Diagnosable** | Force a failure with a mutant and read the message: does it say which behavior broke, expected vs actual, without opening the test? |
| 13 | **Readable** | Everything that drives the expected value is visible in the test body; irrelevant setup sits behind builders with defaults; no `if`, `for` or `try/catch` logic. DAMP over DRY. |
| 14 | **Right level** | Pure logic without I/O; SQL behavior against real Postgres; a higher-level test only for what lower levels cannot observe (wiring, serialization, guards, config). |
| 15 | **Worth keeping** | The code is non-trivial or business-critical, the test is not a duplicate, the upkeep is proportional to the risk. Trivial getters, DTO mapping and pure pass-through need no dedicated unit test. |
| 16 | **Seen failing** | There is evidence it was red for the right reason: written before the fix (it fails on the pre-fix commit), or a mutant kills it. |

## 5. Where the authors disagree, and the resolution used here

**London (mockist) vs classical.** Resolution: classical by default. Mock only (a) outgoing, state-changing calls to
unmanaged dependencies, on an adapter we own, or (b) where count or order is the requirement ("send exactly one
email"). Never mock in-process collaborators we own just to isolate a class. Never assert on queries. GOOS itself
says "only mock types you own"; Google allows interaction tests for state changes; Khorikov allows mocks for
unmanaged dependencies. The camps converge there.

**Pyramid vs trophy vs honeycomb.** Resolution: no ratio. A placement rule: test each behavior at the lowest level
where it is fully observable, with real managed dependencies. A NestJS service that is mostly orchestration over
Postgres gets many service-level tests against a real database (honeycomb-shaped); a domain-heavy module gets many
pure unit tests (pyramid-shaped). Few end-to-end tests, for configuration, wiring and cross-repo journeys.

**Is a database test a unit test?** Irrelevant. Classify by size (resources used) and scope (code verified); the
quality rules apply to both. Anything whose correctness depends on SQL, constraints, transactions, JSON columns,
migrations or TypeORM mapping is tested against real Postgres. pg-mem and SQLite are fakes whose fidelity must be
proven; they are not integration tests of SQL.

**Test everything vs test as little as possible.** Compatible. Beyoncé ("if you liked it, put a test on it") is
about behaviors we care about; Beck and Khorikov are about not writing tests that add no signal. Completeness is
measured against the behavior list, not against lines or methods.

**Coverage targets.** Coverage is a negative indicator only: uncovered changed lines must be explained. It never
proves a test checks anything. Sensitivity is shown by mutants killed; completeness by the behavior list.

**Testing private code.** If internal logic is complex enough to need direct tests, extract it into a unit with its
own public API (functional core, humble object) and test that API by output. Never reach into privates.

**Precision vs realism.** Prefer realism. Recover defect localization with small, behavior-named tests and clear
failure messages, not with mocks.

**Hyrum's Law vs structure-insensitive tests.** Inside a module, do not pin incidental behavior. At cross-repo
boundaries (backend DTOs read by Angular, Expo and the Lambdas, SQS message formats, webhook payloads), pin what
consumers actually read with a contract test. This matches the workspace rule "add a contract test wherever two
repos depend on one format".

## 6. Oracle provenance

Every expected value has a source. Record it when it is not obvious.

| Source | Strength | Note |
|---|---|---|
| Spec, ticket acceptance criterion, regulation, payment-rail rule | strongest | cite it in the title or a comment |
| DB constraint, enum, permission table | strong | the test should hit the real constraint |
| Hand computation, worked example | strong | show the arithmetic in the test when it is not obvious |
| Metamorphic relation or property (round trip, idempotence, invariant) | strong where no single value is known | see `oracles.md` |
| Another independent implementation (differential) | medium | both can share a misunderstanding |
| The code's own output (characterization) | **pins, does not verify** | allowed only for legacy code before a refactor, labelled `characterization`, never for money, auth or tenancy |

A test whose expected value was read off the current output is a regression oracle: it locks in whatever the code
does today, bugs included. When an LLM writes tests by reading the implementation, this is the dominant failure:
the tests agree with the code because they were copied from it.

## 7. The test-double decision

| Dependency | Example in BidChex | In the test |
|---|---|---|
| In-process collaborator we own | a mapper, a domain service, a validator | real |
| Managed out-of-process dependency (only our app touches it) | our Postgres, our private S3 prefix read only by us | real (Testcontainers or a per-worker database) |
| Unmanaged dependency (other systems observe it) | Stripe, SES, SQS queues read by the Lambdas, Twilio, Cognito, KMS, QuickBooks, UniFi, another repo's HTTP API | fake or mock **at our adapter**, assert the outgoing message, and prove the adapter against the real protocol with a contract test |
| Non-deterministic input | clock, random, uuid | injected and controlled |
| Native module (mobile) | camera, secure storage, push | mocked at the module boundary |

"Don't mock what you don't own": mocking `Repository<T>`, `DataSource`, `HttpClient` internals or an SDK's methods
couples the test to an API we do not control and hides the bugs that live in it.

## 8. Choosing the oracle style

| Code shape | Oracle | Example |
|---|---|---|
| Pure function, clear input to output | output-based, literal expected values | fee calculation with a hand-computed total |
| Rule with partitions and bounds | boundary value table (`it.each`) | `@Max(100)`: 100 passes, 101 fails |
| Compound condition | one row per condition flipping the outcome (MC/DC style, N+1 rows) | `isOwner || (isManager && sameOrg)` |
| State machine | transition table, or a fast-check model-based test | bid status flow |
| Invariant over many inputs | property-based (fast-check) | parse(format(x)) equals x; totals never negative |
| Persistence | state-based: act, then read the row back through another path | save, reload, compare |
| Outgoing side effect on an unmanaged system | communication-based: assert the message sent to our adapter, exactly once | one Stripe transfer per payout |
| UI | the rendered DOM / accessibility tree after a user event | the error text appears, the button is disabled |
| Large serialized output reviewed by a human | small inline snapshot, reviewed in the diff | an email template |
