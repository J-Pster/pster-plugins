# Integration testing playbook: vocabulary, blind spots of mocks, levels per layer

> Code skeletons in the layer files are illustrations with placeholder names (`configureApp`, factories,
> `seedTwoTenants`). Compile them in the target repo before relying on them. Versions marked "installed" were read
> from the repos' `package.json` and `node_modules` on 2026-12-12; check anything else with Context7 before use.
> Adding a dependency is an owner decision.

Contents: 1. Vocabulary. 2. What only an integration test can catch. 3. Levels per layer (backend, Lambdas, web,
mobile). 4. Anti-patterns. 5. Possible gates (owner decision).

## 1. Vocabulary: the boundary matters more than the label

| Source | Definition | What it implies for BidChex |
|---|---|---|
| Fowler, *IntegrationTest* (2018) | **Narrow** integration test: exercises only the code that talks to a separate service, using test doubles of that service (in-process or over the wire); many small tests run by the unit framework. **Broad**: needs live versions of all services. Fowler prefers "system test / end-to-end" for broad. Narrow tests plus **contract tests** for the doubles give confidence without running the real service. https://www.martinfowler.com/bliki/IntegrationTest.html | The default "integration test" is narrow: real Postgres + real Nest pipeline, fake Stripe/SQS/Twilio, with contract checks on the fakes. |
| Google test sizes (Simon Stewart, 2010) | Small: no network, no DB, no FS, 60 s. **Medium: localhost network, DB, FS allowed, external systems discouraged, 300 s.** Large: everything, 900 s+. Sizes are enforceable by the harness; tests must be order-independent. https://testing.googleblog.com/2010/12/test-sizes.html | A checkable rule: a medium test may open localhost Postgres; it may not reach the internet. |
| Khorikov (*Unit Testing Principles*, blog) | An integration test touches at least one out-of-process dependency. **Managed** dependencies (only your app can observe them, e.g. the app database) should be real in tests; **unmanaged** ones (state observable by other systems: SMTP, message bus, payment provider) may be mocked, because the communication pattern with them *is* observable behavior. https://enterprisecraftsmanship.com/posts/when-to-mock/ ; "the single differentiating factor is whether the state is observable externally": https://khorikov.org/posts/2021-11-29-unmanaged-dependencies-explained/ ; "you can (but don't have to) mock unmanaged deps; running them in Docker doesn't change the category": https://khorikov.org/posts/2021-12-06-unmanaged-dependencies-docker/ | The rule to apply mechanically: Postgres is managed, so real. Stripe, SQS (consumed by Lambdas), Twilio, Cognito, S3 shared with other systems are unmanaged, so fake them at an adapter you own and assert the outgoing message. |
| Kent C. Dodds, Testing Trophy | "Write tests. Not too many. Mostly integration." The biggest lever is "stop mocking so much stuff. When you mock something you're removing all confidence in the integration between what you're testing and what's being mocked." https://kentcdodds.com/blog/write-tests ; classifications: https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications | Front-end framing: render the real component tree, fake only the network. |

## 2. What only an integration test can catch

Each row is a bug that a unit test with a mocked repository, mocked `HttpClient` or mocked guard **cannot** fail on.

| Bug class | Why mocks are blind | Minimal integration test that catches it |
|---|---|---|
| Invalid SQL from QueryBuilder or a raw query | The mock returns rows whatever the SQL text. BidChex evidence (ai-memory): `gotchas/bidchex-mailbox-ingest-references-sql-syntax-regression-2026-06-10.md`, a literal SQL syntax error in a Postgres `INSERT` shipped to production; "a single smoke INSERT against a real DB (or an integration test) would" have caught it. Also `concepts/bidchex-vendor-reports-feature.md`: "Unit tests that mock the QueryBuilder cannot catch invalid generated SQL." | Run the repository method against real Postgres with one row. |
| ORM mapping (column names, enum values, `numeric` as string, `timestamptz`, JSONB shape, relations and eager loading) | The mock returns a hand-built entity. | Save through the repository, reload through a *different* query path, compare. |
| Tenant scoping (`WHERE organization_id = :orgId`) | The mock ignores the filter. | Seed two tenants; query as tenant A; assert B's rows are absent **and** that B's rows exist (non-vacuous). |
| Constraints (unique, FK, check, NOT NULL), `ON CONFLICT` | The mock never raises `23505`. | Insert a duplicate; assert the mapped error or HTTP 409. |
| Transactions, isolation, locking (`FOR UPDATE`, partial-failure rollback) | The mock has no transaction. | Force a failure mid unit of work; assert nothing committed. Concurrency needs two connections (rollback caveats: `backend-nest.md` 2.3). |
| Migrations (column exists, default, index, data backfill) | Mock entities never meet the database. | Build the test database *from migrations*, never `synchronize: true`; add a drift check (`backend-nest.md` 2.2). |
| Serialization (`class-transformer` `@Exclude`, Date to ISO, BigInt, `toJSON`) | Controller unit tests return the object, not the HTTP body. | supertest asserts the JSON body, including that secrets are absent. |
| DI wiring (missing provider, circular import, wrong `useExisting`, request-scoped provider) | `Test.createTestingModule` with hand-listed mocks hides the real module graph. | Compile the real feature module (or `AppModule`) with only unmanaged providers overridden. |
| Guard, pipe, interceptor and filter order; global enhancers (`APP_GUARD`) | Unit-testing a guard alone proves nothing about whether it is applied to the route. | supertest call without a token gives 401; with the wrong role gives 403. |
| `class-validator` and `ValidationPipe` options (`whitelist`, `forbidNonWhitelisted`, `transform`) | Unit tests call the service with typed objects. | supertest with a bad body gives 400. Needs the *same* global setup as `main.ts` (`backend-nest.md` 1.3). |
| Config (env parsing, feature flags, raw body for webhooks) | Mocked `ConfigService`. | Boot the app with the real config module and a test env. |
| HTTP or message contract (field names, status codes, SQS payloads between repos) | Both sides mock each other; both pass; production breaks. | Contract test or schema-validated fakes (`contracts.md`). |
| Lambda event handling (event shape, partial batch failures, redelivery) | A hand-typed event in the test matches the handler, not what the producer sends. | Handler test with a fixture validated against the producer's schema, delivered twice (`lambdas.md`). |

## 3. Levels per layer

### 3.1 Backend (NestJS + TypeORM + Postgres + Jest)

Installed: Jest 30.2, ts-jest, supertest 7.1, TypeORM 0.3.27, stripe 20.3, `aws-sdk-client-mock` and
`aws-sdk-client-mock-jest` 4.1. Not installed: Testcontainers, msw, nock, Pact, fishery, Faker.

| Level | What to test | Real | Fake | Tool |
|---|---|---|---|---|
| Unit (small) | Pure domain logic: money math, state machines, date rules, mappers, permission *decision* functions | everything in-process | nothing or trivial stubs | Jest |
| Repository/service integration (medium) | Every hand-written query and QueryBuilder; tenant filters; constraints; transactions; migration-built schema | Postgres, TypeORM, real module graph | unmanaged adapters | today: the workspace database (`SKILL.md`, "Which database a test may use"); option for the owner: `@testcontainers/postgresql` with a template database per worker (`backend-nest.md` 2.1 to 2.5) |
| HTTP integration (medium) | Route, guard, pipe, controller, service, database, serializer; 400/401/403/404/409; authorization matrix; tenant isolation; DTO validation; webhook signature and idempotency | whole `AppModule` + the `main.ts` setup | Cognito verifier (test key, real checks), Stripe/Twilio/AWS adapters | supertest |
| Adapter contract (medium) | Each vendor adapter against its protocol; fake and real share one suite | adapter | SDK transport | `aws-sdk-client-mock`, stripe-mock or the Stripe sandbox, Twilio test credentials; LocalStack only with owner approval (`backend-nest.md` 3.3) |
| Cross-repo contract | API shape consumed by web, mobile and Lambdas | provider app | consumers | committed OpenAPI plus fixture validation (`contracts.md`) |

### 3.2 Lambdas

Handler-as-unit with a real event fixture, `aws-sdk-client-mock` at the client, two deliveries for idempotency, the
authorizer allow/deny matrix. How each repo runs its tests, and the voice-live `dist` pitfall: `lambdas.md`.

### 3.3 Web (Angular 20, Vitest through the unit-test builder)

Installed: Angular 20.3, `@angular/build` 20.3, Vitest and `@vitest/browser` 3.2.7, jsdom 26, Playwright 1.57.0,
Cypress 15.9.0. Not installed: Angular Testing Library, msw.

| Level | What | Real | Fake | Tool |
|---|---|---|---|---|
| Unit | pure pipes, validators, signal stores without DOM, utils | all | none | Vitest via `@angular/build:unit-test` |
| Component integration | component + children + real service + real interceptors + router where relevant, through the DOM | Angular DI, template, services | HTTP only | `provideHttpClientTesting` + `HttpTestingController.verify()`; TestBed + DOM queries, or Angular Testing Library 18.x if the owner adds it (`web-angular.md` 1.2) |
| Browser-real component | layout, computed CSS, canvas | real Chromium | HTTP | Vitest browser mode (BidChex already runs these as a second phase) |
| Contract | fixtures match the backend OpenAPI | n/a | n/a | schema validation of fixtures (`contracts.md`) |
| E2E | few critical journeys | everything | third parties via `page.route` | Playwright (`e2e-and-data.md`) |

### 3.4 Mobile (Expo 54, jest-expo, RNTL 13)

Installed: Expo 54, React Native 0.81.5, React 19.1.0, jest-expo 54, `@testing-library/react-native` ^13. Not
installed: msw, Maestro, Detox (no mobile e2e today).

| Level | What | Real | Fake | Tool |
|---|---|---|---|---|
| Unit | hooks with logic, formatters, reducers | all | none | jest-expo |
| Screen integration | screen + real hooks + real API client + real query cache + navigation | app JS | network (msw if the owner adds it), native modules at the module boundary | RNTL (`userEvent`, `getByRole`); `msw/node` `setupServer` with `onUnhandledRequest: 'error'` (`mobile-rn.md`) |
| Contract | fixtures validated against OpenAPI | n/a | n/a | as web |
| E2E | install-to-pay journey, push and deep links | device | backend sandbox | none today; a tool choice is an owner decision |

## 4. Anti-patterns

Backend:
1. `*.integration.spec.ts` that mocks `Repository`, `DataSource` or `QueryBuilder`.
2. `useMocker(() => createMock())` in anything called integration.
3. `overrideGuard(...).useValue({ canActivate: () => true })` in a test whose name mentions auth, permission or tenant.
4. App built without the `main.ts` setup function (no global pipes, no `rawBody`).
5. `synchronize: true` or `dropSchema` to build the test schema.
6. pg-mem or SQLite in place of Postgres for SQL-semantic tests.
7. Deny-only authorization tests (no paired allow).
8. `expect(repo.save).toHaveBeenCalledWith(...)` instead of reading the row back.
9. Idempotency "tested" with a single delivery.
10. A shared mutable database across parallel workers; assertions on sequence ids; reliance on test order.
11. Running integration or e2e specs against the main `bidchex` database instead of the workspace's own.

Web: calling component methods directly; mocking your own services; `NO_ERRORS_SCHEMA`; `fakeAsync` in new tests (no
zone under Vitest); missing `verify()`; asserting on CSS classes instead of roles and text; hand-written response
objects that drift from the API.

Mobile: `fireEvent.press` on composite components (bypasses the disabled state); `getByTestId` when text or a role
exists; `waitFor(() => getBy...)` instead of `findBy...`; mocking the API client module; `jest.mock` of your own
hooks.

Lambdas: a hand-typed event instead of a fixture validated against the producer; one delivery for an SQS consumer;
`jest.mock` of the module under test; deny-only authorizer tests.

## 5. Possible gates (owner decision)

None of these exist today. Each is a proposal to present with its cost; the owner decides, and a new gate on legacy
code starts with a shrink-only baseline (`ratchet-gate`).

1. **Proof per integration test**: for files a PR touches, run `break-probe` on the changed lines and require the
   paired integration test to kill the "remove WHERE clause", "remove guard decorator" and "remove unique key"
   mutants. Needs `break-probe` to allow integration configs on a workspace database first.
2. Lint: forbid `jest.mock('typeorm')`, `getRepositoryToken` overrides and `useMocker` in `*.integration.spec.ts`.
3. Lint: an e2e or integration spec that calls `createNestApplication` must call the `main.ts` setup function.
4. Lint: `overrideGuard(...).useValue({ canActivate: () => true })` forbidden under `test/authorization/`.
5. Lint: authorization `it.each` tables must contain at least one 2xx row per route.
6. Lint (web): `afterEach` with `HttpTestingController.verify()` required when `provideHttpClientTesting` is used.
7. Lint (mobile): ban `fireEvent.press` and `fireEvent.changeText` where `userEvent` supports the interaction (233
   test files use `fireEvent` today, so a baseline first).
8. CI: run the integration suite on push against a Testcontainers Postgres (it runs by hand today).
9. Idempotency: every SQS and webhook handler has a "delivered twice gives one effect" spec (checkable by naming
   convention or a `behavior-contract` registry).
10. Integration and e2e runners refuse `DB_NAME=bidchex` when started from a workspace.
