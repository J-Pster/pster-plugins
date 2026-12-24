# Backend: NestJS + TypeORM + Postgres + unmanaged dependencies

> Code skeletons are illustrations with placeholder names (`configureApp`, factories, `seedTwoTenants`). Compile them
> in the target repo before relying on them. "Installed" versions were read from `bidchex-backend` on 2026-12-12; check
> any other version with Context7. Adding a dependency is an owner decision. Where to run: the task workspace's own
> database (`SKILL.md`, "Which database a test may use").

Contents: 1. NestJS testing module. 2. TypeORM + Postgres. 3. Unmanaged external dependencies. 4. Skeleton B:
authorization and tenant-isolation matrix.

## 1. NestJS: testing module with real providers, override only unmanaged deps

### 1.1 What the docs give you

- `Test.createTestingModule()` "essentially mocks the full Nest runtime" and returns a builder; `compile()` bootstraps the
  module graph; `get()` for static, `resolve()` for scoped providers. https://docs.nestjs.com/fundamentals/testing
- Override methods: `overrideProvider`, `overrideModule`, `overrideGuard`, `overrideInterceptor`, `overrideFilter`,
  `overridePipe`, each with `useClass`/`useValue`/`useFactory`. Same page.
- `useMocker()` auto-mocks every missing dependency. Same page. **This is the main generator of useless tests**: a
  controller "test" where every collaborator is an auto-mock verifies wiring to nothing. Allow it only for true unit
  tests of logic-heavy classes, never in a file named `*.integration.spec.ts`.
- Global enhancers registered with `{ provide: APP_GUARD, useClass: X }` cannot be overridden; switch to
  `useExisting: X` plus `X` as a provider to make them overridable. Same page.
- `createNestApplication()` + `app.init()` + supertest `request(app.getHttpServer())` is the documented e2e pattern.
  Same page.
- 2026 docs: new Nest projects use Vitest (`vi.fn()` in examples); a `NodeAdapter` exists with `app.inject()`;
  without an adapter the testing module builds an Express app. Same page and https://docs.nestjs.com/migrating/spring-boot .
  BidChex backend is on Jest 30.2 + ts-jest + supertest 7.1 (installed), so nothing forces a runner change.

### 1.2 The rule for overrides

Override exactly the providers that wrap **unmanaged** dependencies, and nothing else:

| Provider | Real or fake in integration tests | Why |
|---|---|---|
| TypeORM `DataSource`, repositories | **Real** (the workspace database today; Testcontainers if the owner adopts it) | Managed dependency. |
| Domain services, permission service, guards, pipes, interceptors | **Real** | Your code; the point of the test. |
| `ConfigService` | Real module, test env file | Config parsing is a bug source. |
| Cognito JWT verifier | **Fake key, real checks**: sign RS256 tokens with a throwaway key and override only the verifier so expiry/issuer/audience are still enforced. BidChex already does this (`bidchex-backend/test/E2E-TESTING.md`: "overrides ONLY that provider ... expired, wrong-key, wrong-issuer and wrong-audience tokens still get 401 ... Everything else is real"). | Unmanaged (AWS), but the *verification logic* is yours. |
| Stripe client / Connect | Fake at your `PaymentsGateway` adapter, or stripe-mock for shape checks | Unmanaged; side effects visible to Stripe and the payer. |
| SQS / SNS / S3 / KMS clients | `aws-sdk-client-mock` at the SDK client, or a fake adapter; LocalStack for the few tests that need service-side validation | Unmanaged. |
| Twilio | Fake adapter; Twilio test credentials + magic numbers for a contract smoke | Unmanaged. |
| Clock | Injected `Clock` provider, fixed time | Determinism. |

Prefer an adapter you own over mocking the vendor SDK ("don't mock what you don't own": wrap it, fake the wrapper, test
the wrapper with integration tests).
https://github.com/testdouble/contributing-tests/wiki/Don%27t-mock-what-you-don%27t-own ;
https://www.cosmicpython.com/blog/2020-01-25-testing_external_api_calls ; GOOS summary: https://www.karam.io/blog/goos/

### 1.3 The #1 false-green in Nest e2e: `main.ts` never runs

`createNestApplication()` does not execute `main.ts`; global pipes, filters, prefix, versioning, CORS, raw-body and
cookie parsing configured there are absent, so "a bad body returns 201 in the test and 400 in production".
https://soundscode.com/nestjs/nest-test-e2e ; classic report: https://stackoverflow.com/questions/72047512 ;
fixes (one `configureApp(app)` used by both, or bind via `APP_PIPE` in a module):
https://stackoverflow.com/questions/59355841 ; https://github.com/nestjs/nest/issues/5995

Rule: **an e2e/integration spec that boots `AppModule` must call the same bootstrap/config function as
`main.ts`** (checkable by grep). BidChex `main.ts` passes `rawBody: true` to `NestFactory.create`;
a webhook test that builds the app without it tests a different body parser.

### 1.4 Guards and permissions "for real"

- Do not `overrideGuard(JwtAuthGuard).useValue({ canActivate: () => true })` in a test that claims to test
  authorization. That pattern (shown in https://soundscode.com/nestjs/nest-test-e2e) is fine only for tests about
  something else.
- Real authz test = real guard + real permission service + DB-backed role/permission rows + a signed test token per
  actor. Write it as a **matrix** (actor x endpoint x expected status) so adding an endpoint without a row is visible.
- Every "deny" case must be paired with an "allow" case for the same endpoint and fixture; otherwise a route that
  404s for everyone passes the deny test (vacuous pass).
- BidChex already has `test/authorization/*.http.e2e-spec.ts`, including `lane3-cross-tenant.http.e2e-spec.ts`. When
  you touch one, check it against the pairing rule.

### 1.5 Well-known references

- jmcdo29/testing-nestjs (examples of every Nest component type; check which Nest version it targets before copying):
  https://github.com/jmcdo29/testing-nestjs
- Pact for Nest: https://github.com/pact-foundation/nestjs-pact
- 2026 guides on real Postgres with Nest:
  https://blog.oneenv.io/articles/nestjs-testing-strategy-unit-integration-and-e2e-on-real-databases ;
  https://blog.oneenv.io/articles/nestjs-testcontainers-integration-tests-against-real-postgresql

---

## 2. TypeORM + Postgres

### 2.1 Testcontainers for Node, current API (late 2026)

- Package `@testcontainers/postgresql` (not installed in BidChex; 12.2.2 on npm in 2026-11, check the current version
  with Context7 before proposing it). https://www.npmjs.com/package/@testcontainers/postgresql
- `new PostgreSqlContainer(image).start()`; `getConnectionUri()`, `getHost()`, `getPort()` (mapped random port),
  `getDatabase()` (default `test`), `withDatabase/withUsername/withPassword`; supports `await using`.
  https://node.testcontainers.org/modules/postgresql/
- Default wait strategy: health check (`pg_isready`) **and** listening ports, 120 s startup timeout.
  https://github.com/testcontainers/testcontainers-node/blob/main/packages/modules/postgresql/src/postgresql-container.ts
- **Snapshots**: `snapshot(name = "migrated_template")` runs `CREATE DATABASE "<snap>" WITH TEMPLATE "<db>"` and marks
  it a template; `restoreSnapshot()` runs `DROP DATABASE "<db>" WITH (FORCE)` then recreates from the template. Must not
  use the `postgres` database; close client connections before snapshot/restore. Same source + docs page.
- Global setup pattern: start one container in Jest `globalSetup`, export coordinates via `process.env` (workers
  inherit), stop in `globalTeardown`; Ryuk reaps orphans if teardown is skipped.
  https://node.testcontainers.org/quickstart/global-setup/ ;
  https://blog.oneenv.io/articles/nestjs-testcontainers-integration-tests-against-real-postgresql
- Reuse for local dev: `.withReuse()` returns the running container with the same configuration instead of starting a
  new one; `TESTCONTAINERS_REUSE_ENABLE=false` turns it off globally (it is on when the variable is unset). Data
  persists between runs, so never in CI. https://node.testcontainers.org/features/containers/ ; secondary:
  https://qaskills.sh/blog/testcontainers-mysql-postgres-node-startedcontainer-reference
- Pin the image to production's major version; never `latest`. Same OneEnv article. Local dev compose uses
  `postgres:15.14-alpine` (`bidchex-backend/docker-compose.native.yml`); confirm the production RDS major before pinning.
- Speed flags for a throwaway server: `-c fsync=off -c synchronous_commit=off -c full_page_writes=off`
  (clones about 2x faster; with defaults each DROP waits on a checkpoint).
  https://jacobley.github.io/leyman/packages/pg-dolly/guides/how-it-works

### 2.2 Build the schema from migrations, not `synchronize`

- `synchronize: true` builds the schema from entities, so a missing or wrong migration passes every test and fails in
  prod. The test DB must be built by running the real migrations (BidChex config has `migrationsRun: false`, "Run
  migrations manually", `src/database/database.config.ts:58`, so the harness must call `dataSource.runMigrations()`).
- Add a drift check: after migrating, ask TypeORM whether entities still need schema changes
  (`dataSource.driver.createSchemaBuilder().log()` returns `upQueries`; non-empty means entity/migration drift; TypeORM
  uses the same call in its own up-to-date test). The CLI alternative is `typeorm migration:generate --check`, which
  exits 1 when changes are pending. Both exist in the installed TypeORM 0.3.27. BidChex also has a
  `db-check-migration-drift` skill.
- Migrate once per run, then clone (template). Hash migration files into the template name to detect staleness.
  https://blog.oneenv.io/articles/parallel-database-tests-transaction-rollback-and-per-worker-dbs ;
  https://github.com/peterldowns/pgtestdb

### 2.3 Per-test isolation strategies, with numbers

| Strategy | Cost (as measured by the source) | Faithful? | Breaks when |
|---|---|---|---|
| Transaction per test, rollback | 1.02 ms/test vs 2.47 truncate, 1.73 delete, 1.34 unique-data-no-cleanup (300 tests x 5 rows) https://zeroexp.dev/library/node-api-integration-tests | Low to medium | Code opens its own connection/transaction; commit-time behavior (deferred constraints, after-commit hooks); concurrency/locking tests; sequences are not rolled back. https://blog.oneenv.io/articles/parallel-database-tests-transaction-rollback-and-per-worker-dbs ; https://soundscode.com/nestjs/nest-test-database |
| `TRUNCATE` all data tables in one statement | about 2.5 ms/test at small size; grows with table count | High (real commits) | Shared DB across parallel workers: 8 of 10 runs failed in a two-file parallel experiment vs an isolated DB. https://zeroexp.dev/library/node-api-integration-tests |
| Database per worker/file from template (`CREATE DATABASE ... TEMPLATE`) | create 38 ms + drop 108 ms (zeroexp); about 10 to 20 ms clone (pgtestdb, RAM-backed) https://github.com/peterldowns/pgtestdb ; 7 to 14 ms for 10 tables, 50 to 60 ms for 500 tables with fsync off https://jacobley.github.io/leyman/packages/pg-dolly/guides/how-it-works ; mean 98 ms vs 99 ms create+migrate schema in River's suite https://brandur.org/fragments/pgtestdb | High | Needs CREATEDB; source DB must have no other sessions; grants not copied. https://kaveland.no/posts/2024-03-10-testing-transactions-that-commit/ |
| Schema per worker (`JEST_WORKER_ID`) | migrate once per worker | High | Must migrate (schemas can't be cloned); `search_path` must reach every connection. https://blog.oneenv.io/articles/nestjs-testing-strategy-unit-integration-and-e2e-on-real-databases |

**Recommendation for BidChex:** one container per run, migrate once, `snapshot()` as template, **one database per Jest
worker** cloned from the template (`app_w${JEST_WORKER_ID}`). Inside each worker, default to **transaction rollback per
test** for repository/service tests, and switch a file to **TRUNCATE mode** when the code under test opens its own
transaction, uses a second connection, or the test is about idempotency/concurrency. A failed test keeps its DB for
inspection (pgtestdb behavior). Declare the mode per file so an agent can't silently pick rollback for a concurrency test.

Rollback caveats to teach explicitly (from the OneEnv parallel-tests article above):
- Single-connection requirement: anything on another connection doesn't see uncommitted rows and commits on its own.
- Forcing one connection **hides concurrency bugs** (operations get serialized) and can deadlock code that waits on a
  second session.
- A nested `begin` becomes `SAVEPOINT`; an inner "commit" is still discarded. Check your stack's behavior with a test.
- Sequences advance anyway: never assert on literal IDs.

### 2.4 pg-mem, PGlite, SQLite: why fakes of the database miss bugs

- pg-mem self-describes as "an experimental in-memory emulation", with a home-made parser where unimplemented features
  are "considered as invalid syntaxes"; limits: basic indices, no timezones, all numerics as JS numbers (so
  `numeric(x,y)` may misbehave), no native extensions, PL/pgSQL not natively supported; the author says it "only
  targets unit testing" and lacks prepared statements and long-lived transactions for server use.
  https://github.com/oguimbal/pg-mem/blob/master/readme.md ; https://github.com/oguimbal/pg-mem/wiki/FAQ ;
  https://github.com/oguimbal/pg-mem/issues/360
- A large 2026 PR claims 100% on a 256-case conformance corpus vs PG16 but is **open, not merged** (as of the page):
  https://github.com/oguimbal/pg-mem/pull/476. Treat conformance claims as unproven for our use.
- RLS: an emulator that creates RLS policies but doesn't enforce them "will happily pass a test that production would
  fail." https://medium.com/@evolvingangelinarose/real-postgres-pglite-or-pg-mem-which-database-should-your-tests-run-on-489cb9f5c23c
- PGlite (Postgres compiled to WASM) is real Postgres code but single-connection and memory-heavy (about 575 to 650 MB
  reported). Same Medium source. Single connection means no concurrency tests.
- SQLite substitution is the strongest anti-pattern: different type system, different `ON CONFLICT`/JSON/array/
  `timestamptz` semantics, no `FOR UPDATE`. Khorikov: use real instances of managed dependencies.
  https://enterprisecraftsmanship.com/posts/when-to-mock/ (the SQLite list is a summary of well-known differences,
  not a quote from one page).

Rule: **a test that substitutes Postgres with pg-mem or SQLite does not count as an integration test of
SQL, tenant scoping, constraints, money/numeric, time zones, RLS or locking.**

### 2.5 Skeleton A: Nest + Testcontainers + migrations + template DB per worker + transaction per test

```ts
// test/integration/global-setup.ts  (jest globalSetup: runs once, before workers spawn)
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../../src/database/data-source-options'; // the SAME options prod uses

export default async function globalSetup(): Promise<void> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:15.14-alpine') // pin = prod major
    .withDatabase('app_template_src')
    .withCommand(['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'])
    .start();

  // 1. Build schema from the real migrations (never synchronize).
  const ds = new DataSource({ ...buildDataSourceOptions(), url: container.getConnectionUri(), synchronize: false, migrationsRun: false });
  await ds.initialize();
  await ds.runMigrations({ transaction: 'each' });
  // Optional drift guard: entity metadata must match the migrated schema.
  const pending = await ds.driver.createSchemaBuilder().log(); // SqlInMemory; upQueries empty = no drift
  if (pending.upQueries.length > 0) throw new Error(`Entity/migration drift:\n${pending.upQueries.map(q => q.query).join('\n')}`);
  await ds.destroy(); // snapshot needs zero connections

  // 2. Freeze the migrated DB as a template.
  await container.snapshot('migrated_template');

  process.env.TEST_PG_URI_BASE = container.getConnectionUri().replace(/\/app_template_src$/, ''); // workers inherit env
  (globalThis as any).__PG__ = container;
}

// test/integration/global-teardown.ts
export default async () => { await (globalThis as any).__PG__?.stop(); };
```

```ts
// test/integration/worker-db.ts  (used by the per-file DatabaseTestModule; one DB per worker)
import { Client } from 'pg';
const worker = process.env.JEST_WORKER_ID ?? '1';
export const workerDbName = `app_w${worker}_${process.pid}`;

export async function createWorkerDatabase(): Promise<string> {
  const admin = new Client({ connectionString: `${process.env.TEST_PG_URI_BASE}/postgres` });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${workerDbName}" TEMPLATE "migrated_template"`);
  await admin.end();
  return `${process.env.TEST_PG_URI_BASE}/${workerDbName}`;
}
```

```ts
// test/integration/rollback-context.ts
// Route every repository call through ONE query runner inside a transaction, then roll back.
// Pattern from https://github.com/nestjsninja/typeorm-test-factory/blob/main/examples/nestjs/test/tools/transaction-context.ts
import { DataSource, QueryRunner } from 'typeorm';

export async function beginRollback(ds: DataSource): Promise<() => Promise<void>> {
  const qr: QueryRunner = ds.createQueryRunner();
  const realRelease = qr.release.bind(qr);
  const realCreate = ds.createQueryRunner.bind(ds);
  qr.release = async () => undefined;           // code under test can't return our connection to the pool
  ds.createQueryRunner = () => qr;              // every manager/repository/transaction() now uses it
  await qr.connect();
  await qr.startTransaction();                  // a nested transaction on this runner becomes SAVEPOINT typeorm_<n> (Postgres driver)
  return async () => {
    await qr.rollbackTransaction();
    ds.createQueryRunner = realCreate;
    qr.release = realRelease;
    await qr.release();
  };
}
```

```ts
// src/invoices/invoices.integration.spec.ts
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { InvoicesModule } from './invoices.module';
import { DatabaseTestModule } from '../../test/integration/database-test.module'; // TypeOrmModule.forRootAsync({ url: await createWorkerDatabase() })
import { PaymentsGateway } from '../payments/payments.gateway';
import { FakePaymentsGateway } from '../../test/fakes/fake-payments.gateway';
import { orgFactory, invoiceFactory } from '../../test/factories';
import { beginRollback } from '../../test/integration/rollback-context';
import { InvoicesService } from './invoices.service';

describe('InvoicesService (integration, rollback mode)', () => {
  let ds: DataSource; let svc: InvoicesService; let rollback: () => Promise<void>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [DatabaseTestModule, InvoicesModule] })
      .overrideProvider(PaymentsGateway).useClass(FakePaymentsGateway) // unmanaged only
      .compile();
    ds = mod.get(DataSource); svc = mod.get(InvoicesService);
  });
  beforeEach(async () => { rollback = await beginRollback(ds); });
  afterEach(async () => { await rollback(); });
  afterAll(async () => { await ds.destroy(); });

  it('lists only the caller organization invoices (tenant scope)', async () => {
    const [orgA, orgB] = await Promise.all([orgFactory.create(), orgFactory.create()]);
    const mine = await invoiceFactory.create({ organizationId: orgA.id, amountCents: 1250 });
    await invoiceFactory.create({ organizationId: orgB.id });

    const result = await svc.listForOrganization(orgA.id);

    expect(result.map(i => i.id)).toEqual([mine.id]);
    expect(result[0].amountCents).toBe(1250);                // mapping: numeric/int round-trip
    // Non-vacuous guard: org B's row really exists, so the filter is what removed it.
    expect(await ds.getRepository('Invoice').countBy({ organizationId: orgB.id })).toBe(1);
  });

  it('rejects a duplicate invoice number per org (unique constraint, not app code)', async () => {
    const org = await orgFactory.create();
    await invoiceFactory.create({ organizationId: org.id, number: 'INV-1' });
    await expect(svc.create(org.id, { number: 'INV-1' })).rejects.toMatchObject({ code: 'INVOICE_NUMBER_TAKEN' });
  });
});
// Mutation check this file must survive: delete `organizationId` from the WHERE in listForOrganization, test 1 fails.
```

---

## 3. Unmanaged external dependencies

### 3.1 Principle: adapter + verified fake + contract check

1. Wrap each vendor (Stripe, Twilio, SQS producer, S3, KMS, Cognito admin) in a small adapter interface you own.
2. Business/integration tests use an in-memory **fake** of the adapter that records outgoing messages; assert on the
   message (Khorikov: the communication pattern with unmanaged deps *is* observable behavior and should be asserted).
   https://khorikov.org/posts/2021-11-29-unmanaged-dependencies-explained/
3. The adapter itself gets a small set of tests against the real protocol: AWS SDK client mock (shape), LocalStack
   (service validation), stripe-mock or the Stripe sandbox, Twilio test credentials. Fowler: narrow integration tests
   are only as good as the double's faithfulness, verified separately with contract tests.
   https://www.martinfowler.com/bliki/IntegrationTest.html
4. Run the fake and the real adapter through **one shared contract suite** (same `describe` run against both
   implementations) so the fake can't drift ("verified fake"; standard practice, no single canonical URL).

### 3.2 HTTP: msw / nock

- MSW `setupServer` (`msw/node`) for Node tests; `onUnhandledRequest: 'error'` turns any un-mocked call into a
  failure (default is `'warn'`, which lets real requests through). https://mswjs.io/docs/api/setup-server/listen
- MSW requires **Node 22+** (FAQ, 2026-10). https://mswjs.io/docs/faq
- nock is the other option for the backend's outbound HTTP (not installed; check its current version with Context7).

### 3.3 AWS SDK v3

- `aws-sdk-client-mock` **4.1.0** (+ `aws-sdk-client-mock-jest` matchers such as `toHaveReceivedCommandWith`); call
  `reset()` per test; requires `@aws-sdk/*` 3.363 or later. https://github.com/m-radzikowski/aws-sdk-client-mock ;
  https://www.npmjs.com/package/aws-sdk-client-mock (last publish 2024-10). Installed in the backend (both packages,
  4.1.0).
- What client mocks can't catch: service-side validation and limits, IAM/KMS key policies, SDK middleware (retries,
  signing, checksums), response shapes changed since the mock was written.
  https://chatwithcloud.ai/guides/mock-aws-sdk-v3-in-unit-tests/
- **LocalStack changed licensing:** since 2026-03-23 the image is one unified image that requires
  `LOCALSTACK_AUTH_TOKEN` (CI token in CI); the free Hobby plan is non-commercial; older pinned tags may still start
  without a token. https://blog.localstack.cloud/localstack-single-image-next-steps/ ;
  https://blog.localstack.cloud/localstack-for-aws-release-2026-03-0/ ; https://node.testcontainers.org/modules/localstack/
  Implication: for a commercial product, LocalStack in CI is a paid decision for the owner, or pin an old tag and
  accept drift. Default to `aws-sdk-client-mock` + adapter contract tests; escalate LocalStack as a cost question.

### 3.4 Stripe (Connect + platform billing)

- Signature tests: `stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp? })` (and the `Async`
  variant), then hit the real endpoint; `constructEvent` needs the **raw** body; the string you sign must be
  byte-identical to the body you send (supertest serializes objects with `JSON.stringify(payload)`; send a string to be
  safe). Present in the installed stripe 20.3.0. https://raw.githubusercontent.com/stripe/stripe-node/master/README.md ;
  https://github.com/stripe/stripe-node/issues/1504 ; options incl. `timestamp`:
  https://github.com/stripe/stripe-node/blob/master/src/Webhooks.ts
- Replay protection: default tolerance 5 minutes; "Don't use a tolerance value of 0" (it disables the check). Test a
  stale timestamp gives 400. https://docs.stripe.com/webhooks
- Duplicates and ordering: endpoints "might occasionally receive the same event more than once", so log processed
  event IDs; sometimes two distinct Event objects represent one logical event, so also key on `data.object.id` +
  `event.type`; no ordering guarantee; don't use `created` for ordering or dedupe. https://docs.stripe.com/webhooks ;
  https://docs.stripe.com/events/how-events-work
- Idempotency store pattern: `INSERT ... ON CONFLICT DO NOTHING` on the key; if processing fails after the insert,
  **delete the key before returning an error** so the retry reprocesses; verify the signature *before* the dedupe check.
  https://docs.stripe.com/webhooks/thin-event-idempotency ; https://docs.stripe.com/events/manage-webhook-endpoints
- Test clocks for subscription lifecycles (sandbox only, up to 3 customers per clock, advance up to 2 intervals, bank
  debits not collected during advance). https://docs.stripe.com/billing/testing/test-clocks/api-advanced-usage
- stripe-mock: Stripe mentions it for automated tests https://docs.stripe.com/billing/testing . Its README: it "does not
  attempt to reproduce the behavior of the real Stripe API at all", responses are hardcoded, and it "is stateless"
  (POST data is validated, then ignored). So it checks request shape and parameters, never flows or errors.
  https://github.com/stripe/stripe-mock

#### Skeleton C: Stripe webhook signature + idempotency (supertest, TRUNCATE mode, real DB)

```ts
// test/payments/stripe-webhook.integration.spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import Stripe from 'stripe';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';           // SAME function main.ts calls
import { truncateAll } from '../integration/truncate';            // TRUNCATE ... RESTART IDENTITY, one statement
import { orgFactory, duesChargeFactory } from '../factories';

const SECRET = 'whsec_test_secret';
const stripe = new Stripe('sk_test_dummy');

function signed(payload: object, opts: { secret?: string; timestamp?: number } = {}) {
  const body = JSON.stringify(payload);                           // sign EXACTLY the bytes we send
  const header = stripe.webhooks.generateTestHeaderString({ payload: body, secret: opts.secret ?? SECRET, timestamp: opts.timestamp });
  return { body, header };
}

describe('POST /webhooks/stripe-connect', () => {
  let app: INestApplication; let ds: DataSource;

  beforeAll(async () => {
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = SECRET;            // or override the config provider
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication({ rawBody: true })); // raw body like prod
    await app.init();
    ds = app.get(DataSource);
  });
  beforeEach(() => truncateAll(ds));        // NOT rollback: the handler commits, and we test concurrency
  afterAll(() => app.close());

  const event = (chargeId: string, evtId = 'evt_1') => ({
    id: evtId, object: 'event', type: 'payment_intent.succeeded', account: 'acct_hoa_1',
    data: { object: { id: 'pi_1', object: 'payment_intent', metadata: { duesChargeId: chargeId } } },
  });

  const post = (b: { body: string; header: string }) =>
    request(app.getHttpServer()).post('/webhooks/stripe-connect')
      .set('content-type', 'application/json').set('stripe-signature', b.header).send(b.body);

  it('marks the dues charge paid once for a valid signed event', async () => {
    const charge = await duesChargeFactory.create({ organizationId: (await orgFactory.create()).id, status: 'PENDING' });
    await post(signed(event(charge.id))).expect(200);
    expect((await ds.getRepository('DuesCharge').findOneByOrFail({ id: charge.id })).status).toBe('PAID');
  });

  it('rejects a bad signature and changes nothing', async () => {
    const charge = await duesChargeFactory.create({ status: 'PENDING' });
    await post(signed(event(charge.id), { secret: 'whsec_wrong' })).expect(400);
    expect((await ds.getRepository('DuesCharge').findOneByOrFail({ id: charge.id })).status).toBe('PENDING');
  });

  it('rejects a replayed event older than the tolerance', async () => {
    const charge = await duesChargeFactory.create({ status: 'PENDING' });
    await post(signed(event(charge.id), { timestamp: Math.floor(Date.now() / 1000) - 600 })).expect(400);
  });

  it('is idempotent for the same event delivered twice, even concurrently', async () => {
    const charge = await duesChargeFactory.create({ status: 'PENDING' });
    const b = signed(event(charge.id));
    const [r1, r2] = await Promise.all([post(b), post(b)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(await ds.getRepository('LedgerEntry').countBy({ duesChargeId: charge.id })).toBe(1); // one side effect
    expect(await ds.getRepository('ProcessedWebhookEvent').countBy({ eventId: 'evt_1' })).toBe(1);
  });

  it('reprocesses on retry when the first attempt failed after claiming the key', async () => {
    // Arrange a one-shot failure in the ledger writer (fake adapter or DB trigger); post gives 500; post again gives 200;
    // then assert exactly one ledger entry. Guards the "delete the key before returning an error" rule.
  });
});
// Mutation checks: remove the ON CONFLICT/unique key, the concurrent test fails; remove constructEvent, the bad-signature
// test fails; set tolerance 0, the replay test fails.
```

### 3.5 SQS / Lambda handlers: idempotency tests

- SQS standard queues are at-least-once; handlers must be idempotent (BidChex invariant in the workspace `CLAUDE.md`:
  "SQS and webhook handlers are idempotent. No check covers this"). A test that calls the handler once proves nothing
  about idempotency. AWS: standard queues "ensure at-least-once message delivery" and "more than one copy of a message
  might be delivered". https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html
- Required cases per handler: same message twice gives one effect; same business key with a different `MessageId`
  gives one effect; out-of-order pair ends in the correct state; partial batch failure reports only failed IDs in
  `batchItemFailures` (which BidChex Lambdas use them: `lambdas.md` section 5); a poison message does not retry forever
  (DLQ path).
- When the dedupe guarantee lives in a unique constraint or conditional write, run these against a real database with
  real commits (TRUNCATE mode). Lambda handler tests with a stateful fake store: `lambdas.md`.

### 3.6 Twilio, Cognito, KMS

- Twilio: test credentials validate input like live but don't send or charge; magic numbers (`+15005550006` valid From,
  `+15005550001` invalid, etc.); the new console can't create test credentials (legacy ones keep working).
  https://www.twilio.com/docs/iam/test-credentials . Webhook signatures (`X-Twilio-Signature`, HMAC-SHA1, or SHA256 with
  shared keys; JSON bodies use `bodySHA256`): use the SDK validator, don't hand-roll; test with the exact URL.
  https://www.twilio.com/docs/usage/webhooks/webhooks-security
- Cognito: sign RS256 test tokens with a throwaway key, keep real verification checks (BidChex already does).
- KMS: fake at the adapter; the integration test GETs the resource over HTTP and asserts the encrypted field is absent
  from the body (BidChex keeps an `encrypted-columns.ts` registry + spec).

### 3.7 Contract tests between web/mobile and backend

- **Consumer-driven (Pact)**: the consumer test runs against a Pact mock server and writes a pact; the provider replays
  it against the real Nest app with state handlers. Pact JS 16.5.0 (2026-05-24, not installed; check with Context7); `PactV4`/`MatchersV3` are now
  exported as `Pact`/`Matchers`. https://github.com/pact-foundation/pact-js/blob/master/CHANGELOG.md ;
  https://docs.pact.io/implementation_guides/javascript/readme ;
  provider: https://docs.pact.io/implementation_guides/javascript/docs/provider ;
  Nest wrapper: https://github.com/pact-foundation/nestjs-pact
- **Schema-based** (cheaper with one backend and a small team): generate OpenAPI from Nest (`@nestjs/swagger`), commit
  it, and (a) fail CI on unreviewed spec diffs, (b) validate every msw / HttpTestingController fixture in web and mobile
  against the spec, (c) validate real responses in backend e2e against the same spec. This turns front-end fakes into
  verified fakes. Tool choices (for example `openapi-msw`, ajv) and the full approach: `contracts.md`.
- The workspace rule already says "add a contract test wherever two repos depend on one format" (workspace `CLAUDE.md`).

---


## 4. Skeleton B: supertest authz + tenant-isolation matrix

```ts
// test/authorization/dues-tenant-isolation.http.e2e-spec.ts
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { CognitoJwtVerifierService } from '../../src/auth/cognito-jwt-verifier.service';
import { TestCognitoJwtVerifierService, createMockCognitoToken } from '../helpers/jwt-helper'; // real checks, test key
import { seedTwoTenants } from '../factories/scenarios';   // returns explicit handles, no mystery guest
import { truncateAll } from '../integration/truncate';

describe('Dues API tenant isolation and roles', () => {
  let app: INestApplication; let s: Awaited<ReturnType<typeof seedTwoTenants>>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CognitoJwtVerifierService).useValue(new TestCognitoJwtVerifierService())
      .compile();
    app = configureApp(mod.createNestApplication()); await app.init();
  });
  beforeEach(async () => { await truncateAll(app.get(DataSource)); s = await seedTwoTenants(app); });
  afterAll(() => app.close());

  const as = (user: { cognitoSub: string }) => `Bearer ${createMockCognitoToken({ userId: user.cognitoSub })}`;
  const http = () => request(app.getHttpServer());

  it('401 without a token', () => http().get(`/api/organizations/${s.orgA.id}/dues`).expect(401));

  // Matrix: every deny is paired with the allow for the same route, so a route that 404s for all can't pass.
  it.each([
    ['manager A reads A',  () => s.managerA,  () => s.orgA.id, 200],
    ['manager A reads B',  () => s.managerA,  () => s.orgB.id, 404], // or 403: decide once, assert consistently
    ['resident A reads A', () => s.residentA, () => s.orgA.id, 403], // resident lacks the dues list permission
    ['manager B reads B',  () => s.managerB,  () => s.orgB.id, 200],
  ])('%s', async (_name, user, org, status) => {
    await http().get(`/api/organizations/${org()}/dues`).set('Authorization', as(user())).expect(status);
  });

  it('never leaks B rows into A lists, even via filters/search', async () => {
    const res = await http().get(`/api/organizations/${s.orgA.id}/dues?search=${s.duesB.unit}`)
      .set('Authorization', as(s.managerA)).expect(200);
    const ids = res.body.items.map((d: { id: string }) => d.id);
    expect(ids).not.toContain(s.duesB.id);
    expect(ids).toContain(s.duesA.id);                                   // non-vacuous
  });

  it('cannot mutate another tenant resource by id (IDOR)', async () => {
    await http().patch(`/api/dues/${s.duesB.id}`).set('Authorization', as(s.managerA)).send({ amountCents: 1 }).expect(404);
    const after = await http().get(`/api/organizations/${s.orgB.id}/dues`).set('Authorization', as(s.managerB)).expect(200);
    expect(after.body.items.find((d: { id: string }) => d.id === s.duesB.id).amountCents).toBe(s.duesB.amountCents);
  });

  it('does not serialize encrypted/secret columns', async () => {
    const res = await http().get(`/api/organizations/${s.orgA.id}`).set('Authorization', as(s.managerA)).expect(200);
    expect(JSON.stringify(res.body)).not.toMatch(/bankAccountNumber|routingNumber|unifiPin|mailboxPassword/i);
  });
});
// Mutation checks: remove the permission decorator on the list route, the resident row fails; drop the org filter in the
// repository, the leak test fails; load by id without org scope in PATCH, the IDOR test fails.
```

---

