# NestJS, TypeORM, and Node.js Runtime Performance

## Table of Contents
- [1. Eliminating TypeORM Runtime Bottlenecks](#1-eliminating-typeorm-runtime-bottlenecks)
- [2. TypeORM Pool, Timeouts, and Zombie Queries](#2-typeorm-pool-timeouts-and-zombie-queries)
- [3. NestJS Request Pipeline Overhead](#3-nestjs-request-pipeline-overhead)
- [4. Node.js Event Loop, CPU, and Heap Profiling](#4-nodejs-event-loop-cpu-and-heap-profiling)
- [5. HTTP Keep-Alive, Outbound Clients, and Graceful Drain](#5-http-keep-alive-outbound-clients-and-graceful-drain)
- [6. OpenTelemetry and Sentry Overhead Control](#6-opentelemetry-and-sentry-overhead-control)

## 1. Eliminating TypeORM Runtime Bottlenecks

### 1.1 N+1 Queries and Sequential Writes in Loops
Never `await` repository calls (`findOne`, `find`, `save`, `update`, `delete`, `getOne`) inside `for`, `for..of`, `while`, or `.map(async ...)`.

```ts
// BAD: 1 + 2N round-trips (even worse if entities have eager: true)
for (const item of items) {
  const user = await this.usersRepo.findOne({ where: { id: item.userId } });
  const unit = await this.unitsRepo.findOne({ where: { id: item.unitId } });
  await this.itemsRepo.save({ ...item, user, unit });
}

// GOOD: 2 batched IN reads + 1 bulk insert/upsert (O(1) round-trips)
const userIds = [...new Set(items.map((i) => i.userId))];
const unitIds = [...new Set(items.map((i) => i.unitId))];
const [users, units] = await Promise.all([
  userIds.length ? this.usersRepo.find({ where: { id: In(userIds), organizationId }, select: ['id', 'name'] }) : [],
  unitIds.length ? this.unitsRepo.find({ where: { id: In(unitIds), organizationId }, select: ['id', 'label'] }) : [],
]);
const userById = new Map(users.map((u) => [u.id, u]));
const unitById = new Map(units.map((u) => [u.id, u]));
await this.itemsRepo.upsert(rows, ['organizationId', 'externalId']);
```

### 1.2 Cartesian Multi-Join Explosion (`relationLoadStrategy`)
TypeORM defaults to `relationLoadStrategy: 'join'`. Joining two `OneToMany` collections (say 50 invoices x 40 attachments = 2,000 duplicate parent rows) explodes wire payload, Postgres sort memory, and TypeORM deduplication CPU.
- **Fix:** Use `relationLoadStrategy: 'query'` when loading 2+ collection relations, OR fetch parent IDs first and load each child collection in parallel via `In(parentIds)`.
- **Ban `eager: true` and `Promise<Entity>` lazy relations:** `eager: true` secretly attaches joins to every unrelated lookup; `Promise<>` lazy relations fire silent N+1 SQL queries whenever a getter is awaited.

### 1.3 Entity Hydration Cost vs. Narrow Raw Projections
For list views, dashboards, exports, and summary endpoints, TypeORM's `getMany()` instantiates full entity class trees, parses duplicate join columns, and hydrates unused TOAST columns.
- **Fix:** Use `QueryBuilder` with explicit `.select([...])` and `.getRawMany<RowDto>()` (or `find({ select: {...} })` for simple single-table reads).
- **Direct updates over load-modify-save:** Use `repo.update({ id, organizationId }, { status })` instead of `findOne()` + mutate + `save()` (which runs an extra `SELECT`, diffs every column, and updates indexed fields unnecessarily).

### 1.4 Always Bound List Queries
Every `find()` / `getMany()` on tenant data must enforce a hard upper cap (`take` / `LIMIT`, e.g., max 100-500) or stream via cursor/keyset pagination. Unbounded reads create OOM spikes on large tenants.

## 2. TypeORM Pool, Timeouts, and Zombie Queries

Configure `pg.Pool` `extra` options deliberately and pair them with PostgreSQL server-side timeouts:

```ts
extra: {
  max: Number(process.env.DB_POOL_MAX ?? 10), // Validate with scripts/pool-math.mjs
  min: 2,
  idleTimeoutMillis: 300_000,
  connectionTimeoutMillis: 10_000,
  query_timeout: 30_000, // Client-side socket timeout ONLY
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000, // Prevents silent NAT/firewall idle TCP drops
  options: '-c statement_timeout=25000 -c lock_timeout=5000', // Direct PG only (NOT RDS Proxy - pins session!)
}
```

**Critical trap:**
- Client-side `query_timeout` cancels the JS Promise on timeout, **NOT** the running query inside PostgreSQL! Without server-side `statement_timeout` (set in the RDS parameter group or role default when using RDS Proxy, because startup `options` / session `SET` pins RDS Proxy!), timed-out requests leave zombie queries saturating RDS CPU.
- Set `maxQueryExecutionTime: 250` in TypeORM (with a structured slow-query logger) to surface slow queries in local/staging without enabling verbose `logging: true`.
- Never hold a DB transaction (`manager.transaction` / `queryRunner`) open across external HTTP, Stripe, Twilio, S3, or KMS calls; route to the `caching` mode in `SKILL.md` for transactional outbox and I/O isolation patterns.

## 3. NestJS Request Pipeline Overhead

Audit every global layer in `main.ts` and `app.module.ts` because its cost multiplies by 100% of requests:

1. **Avoid `Scope.REQUEST` bubbling:** Marking ANY provider `@Injectable({ scope: Scope.REQUEST })` forces NestJS to instantiate a fresh DI subtree on every request for that provider AND every service/controller that injects it, multiplying GC pressure and latency. Keep services as default singletons and carry per-request state (actor, correlation ID, DataLoader cache) in Node's `AsyncLocalStorage`.
2. **Avoid `Scope.TRANSIENT` heavy loggers on hot paths:** Ensure structured loggers do not synchronously deep-clone objects or push into unbounded in-process CloudWatch batch arrays without a drop/cap threshold under backpressure.
3. **`ValidationPipe` and `class-transformer` serialization:**
   - Global `ValidationPipe({ transform: true, whitelist: true })` is fine for small request bodies, but running `classToPlain` / `ClassSerializerInterceptor` recursively over 500-row list responses burns significant event-loop CPU.
   - Skip `ClassSerializerInterceptor` on raw-projected list/export DTOs (return plain objects directly) and replace deprecated `classToPlain` with `instanceToPlain` only where `@Exclude()`/`@Expose()` is genuinely required.
   - Check global interceptors for accidental duplicate registrations (e.g., registering `SentryTracingInterceptor` twice) or redundant synchronous deep-object walks on large payloads.
4. **Express vs. Fastify decision gate:**
   - Do NOT migrate NestJS from `@nestjs/platform-express` to `@nestjs/platform-fastify` based on synthetic "Hello World" benchmarks if database and external I/O account for >85% of request latency.
   - Migrate to Fastify (and compiled schema validation/serialization via `fast-json-stringify`) ONLY when `--cpu-prof` proves Express routing, middleware, and JSON/DTO serialization consume **>15-20% of event loop CPU** under realistic load.

## 4. Node.js Event Loop, CPU, and Heap Profiling

### 4.1 Event Loop SLO Telemetry
Instrument every NestJS service with Node's built-in `perf_hooks` (zero dependencies):

```ts
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const eld = monitorEventLoopDelay({ resolution: 20 });
eld.enable();
let lastElu = performance.eventLoopUtilization();

setInterval(() => {
  const elu = performance.eventLoopUtilization(lastElu);
  lastElu = performance.eventLoopUtilization();
  // Emit metrics: eld.percentile(99) / 1e6 (ms), elu.utilization (0..1)
  // Alert thresholds: ELD p99 > 50-100ms, ELU > 0.70 sustained
  eld.reset();
}, 15_000).unref();
```

### 4.2 Blocking Calls & Worker Pools
- **Ban sync calls on request paths:** Never call `fs.*Sync`, `child_process.*Sync`, `crypto.pbkdf2Sync`/`scryptSync`, `bcrypt.*Sync`, or `zlib.*Sync` inside HTTP handlers or services.
- **Offload >10-20ms CPU tasks:** Move PDF/Excel/CSV generation, image resizing, large ZIP compression, and heavy report transforms into a bounded worker pool (`piscina`, `maxThreads = Math.max(1, vCPUs - 1)`) or async SQS worker Lambda.

### 4.3 Local & Staging Profiling Recipes
```bash
# 1. Zero-dependency V8 CPU profile (open .cpuprofile in Chrome DevTools / speedscope.app)
node --cpu-prof --cpu-prof-dir=./profiles dist/main.js

# 2. Flamegraph via 0x (local/staging load run)
npx 0x --output-dir ./flamegraph dist/main.js

# 3. Heap size guard in ECS Fargate container (leave 25-30% headroom for V8 native/OS/sidecar)
NODE_OPTIONS="--max-old-space-size=2048"
```
**Warning:** Never call `v8.writeHeapSnapshot()` on a live single-task production container during traffic (it pauses the event loop for seconds and temporarily doubles RSS, risking OOMKill). Take heap snapshots only on a drained/isolated task or staging replica.

## 5. HTTP Keep-Alive, Outbound Clients, and Graceful Drain

### 5.1 Preventing Intermittent 502s Behind ALB / NLB
When Node's `httpServer.keepAliveTimeout` (default **5 seconds**) is shorter than the upstream load balancer's idle timeout (ALB default **60s**, NLB TCP **350s**, WebSocket ALB **3600s**), Node closes the socket right as the LB forwards a new request, causing random `502 Bad Gateway` errors.

```ts
const server = app.getHttpServer();
// Standard ALB (60s idle) -> set 65_000 / 66_000
// NLB (350s idle) -> set 360_000 / 365_000
// WebSocket ALB (3600s idle) -> set 3_605_000 / 3_610_000
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000; // Always strictly > keepAliveTimeout
```

### 5.2 Outbound HTTP & AWS SDK Pooling
- Always pass explicit timeouts (`AbortSignal.timeout(5000)`) on every outbound `fetch` / `axios` call so a degraded vendor cannot hang all request workers.
- Reuse HTTP/TLS sockets on outbound clients: Node 20+ global `fetch` uses `undici` pooling by default; for legacy `https.request`, create one module-scope `new https.Agent({ keepAlive: true, maxSockets: 50 })`.
- Instantiate AWS SDK v3 clients (`S3Client`, `KMSClient`, `SQSClient`, `CognitoIdentityProviderClient`, `STSClient`) once at module/DI-singleton scope with `NodeHttpHandler({ connectionTimeout: 3000, requestTimeout: 10000 })` (SDK v3 enables keep-alive by default, but instantiating per request destroys connection reuse and leaks sockets).

### 5.3 Graceful Shutdown Race
Ensure OpenTelemetry `NodeSDK` does **not** install a competing `SIGTERM` handler that calls `process.exit(0)` immediately. Call `await app.close()` first (draining in-flight HTTP requests and DB transactions within `stopTimeout`), then `await otelSdk.shutdown()`, then exit cleanly.

## 6. OpenTelemetry and Sentry Overhead Control

- **Use `tracesSampler`, never blind `tracesSampleRate: 1.0` in production:** Drop `/health`, `/metrics`, and telemetry proxy routes (`0.0`); down-sample high-frequency polling endpoints (`0.01`-`0.02`); keep normal API routes at `0.05`-`0.15` depending on span budget (verify with `scripts/pool-math.mjs`).
- **Strip noisy middleware spans:** Filter `middleware.*` spans in `beforeSendTransaction` (often cuts 30-40% of span volume and serialization cost with zero diagnostic loss).
- **Bound metric cardinality:** Always label HTTP metrics with the matched route template (`req.route?.path`), never raw URLs containing UUIDs.
- **Avoid double instrumentation:** When running BYO-OpenTelemetry alongside `@sentry/nestjs`, pass `skipOpenTelemetrySetup: true` to Sentry and register only one `SentryTracingInterceptor`.
