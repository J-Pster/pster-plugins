# Multi-Tier Caching, Stampede Protection, and Concurrency Isolation

## Table of Contents
- [1. The Caching Ladder (Fix Queries First)](#1-the-caching-ladder-fix-queries-first)
- [2. Gold-Standard Multi-Tier Cache Pattern](#2-gold-standard-multi-tier-cache-pattern)
- [3. Multi-Tenant Cache Key Discipline](#3-multi-tenant-cache-key-discipline)
- [4. Explicit Do-Not-Cache List](#4-explicit-do-not-cache-list)
- [5. Transaction-Scope I/O Isolation and Concurrency Bounds](#5-transaction-scope-io-isolation-and-concurrency-bounds)

## 1. The Caching Ladder (Fix Queries First)

Adding a cache over a broken N+1 or missing index hides the bug until a cache miss causes a stampede outage. Climb this ladder in strict order:

| Tier | Mechanism | Scope & Latency | Best Fit |
| :--- | :--- | :--- | :--- |
| **Tier 0** | Fix SQL / index / batch N+1 / narrow `select()` | Permanent root fix | Always first! Never cache a query you haven't tuned |
| **Tier 1** | `AsyncLocalStorage` request memoization / DataLoader | Single HTTP request (~0.01 ms), zero staleness | Actor state (`users`), org settings, repeated lookups within one request |
| **Tier 2** | Bounded in-process L1 LRU (`max` entries + short TTL + jitter) | Single ECS task (~0.05 ms) | Immutable or slow-changing metadata: JWKS keys, feature flags, static lookup tables |
| **Tier 3** | Shared Redis L2 + L1 invalidation via Redis Pub/Sub | All ECS tasks (~1-3 ms) | Expensive tenant-wide read aggregates, hot configuration snapshots, rate-limit counters |

## 2. Gold-Standard Multi-Tier Cache Pattern

When cross-task caching is genuinely justified by profiling, use this resilient pattern (prevents stampedes, cross-instance staleness, and Redis outage cascades):

1. **Bounded L1 cache with TTL + jitter:** Cap entry count (LRU) and add `±10-20%` random TTL jitter (`ttlMs + Math.random() * jitterMs`) so keys across tasks never expire in lockstep.
2. **Singleflight in-flight deduplication:** Store the pending `Promise` in an `inflight` `Map<string, Promise<T>>` (cleaned up in `finally`) so 50 concurrent misses on one task trigger **1** DB/Redis fetch instead of 50.
3. **Stale-While-Revalidate (SWR):** Serve slightly stale L1 values within a bounded grace window while refreshing asynchronously in the background, eliminating p99 tail spikes on expiry.
4. **Redis L2 with explicit TTL and fail-open timeout:** Always set `EX` / `PX` TTL (never leave unbounded keys on `noeviction` Redis!). Wrap Redis reads in a hard `AbortController` timeout (`150-300 ms`) so a Redis blip falls back cleanly to DB/defaults instead of stalling requests.
5. **Cross-instance invalidation + generation fencing:** On write/mutation, increment a version/generation counter and publish an invalidation event over Redis Pub/Sub so every ECS task evicts stale L1 entries immediately. Compare generation numbers before writing an async refresh back to L1 so an older slow read can never overwrite a newer invalidation!

```ts
// Singleflight skeleton (per-instance stampede shield)
private readonly inflight = new Map<string, Promise<T>>();

async getOrLoad(key: string, loader: () => Promise<T>): Promise<T> {
  const cached = this.l1.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const existing = this.inflight.get(key);
  if (existing) return existing;

  const work = loader()
    .then((value) => {
      const jitter = Math.floor(Math.random() * this.jitterMs);
      this.l1.set(key, { value, expiresAt: Date.now() + this.ttlMs + jitter });
      return value;
    })
    .finally(() => {
      this.inflight.delete(key);
    });

  this.inflight.set(key, work);
  return work;
}
```

## 3. Multi-Tenant Cache Key Discipline

Every multi-tenant cache key MUST be built through a single helper function enforcing this schema:

```
tenant:{tenantId}:{domain}:{resource}:{id}:v{schemaVersion}
```

- **Never** key tenant-owned data by `resourceId` or `userId` alone (a missing tenant prefix creates cross-tenant data leaks if IDs are predictable or shared across orgs).
- Include permission/membership context (`membershipId` or `roleHash`) whenever a cached response varies by caller permissions.
- Include `v{schemaVersion}` so a deploy changing DTO shape never deserializes incompatible cached JSON from the previous version.

## 4. Explicit Do-Not-Cache List

Never put these in shared L1/L2 caches without an owner-approved architectural design:

| Data | Why Caching Breaks Invariants |
| :--- | :--- |
| **Financial ledgers, balances, payment status** | Stale reads enable double-spend, wrong dues balances, and audit mismatches |
| **Mutable write-after-read entities** | Users edit a form, reload, and see old state ("lost edit" bug) |
| **Revoked sessions / JTI blocklists / `user.active`** | Stale "valid" cache lets revoked or suspended users continue acting |
| **RBAC role/membership decisions without instant invalidation** | Demoted users retain privileged access until TTL expires |
| **KMS-decrypted secrets or raw PII** | Expands blast radius into Redis/process dumps and violates erasure/encryption boundaries |

## 5. Transaction-Scope I/O Isolation and Concurrency Bounds

### 5.1 Never Hold DB Transactions Across External I/O
Holding `manager.transaction()` or `queryRunner.startTransaction()` open while calling Stripe, Twilio, S3, KMS, Mailgun, or third-party webhooks pins a PostgreSQL connection AND row locks for 300ms-10s per request. Under a brief vendor slowdown, this exhausts the entire DB pool and takes down unrelated endpoints!

**Correct pattern (Commit-Then-Dispatch / Transactional Outbox):**
1. Validate inputs and perform any idempotent external pre-checks BEFORE opening the DB transaction (or persist a `PENDING` row + outbox event inside a fast <10ms DB transaction and commit).
2. Execute the external HTTP/SDK call outside any DB transaction (with an explicit idempotency key and timeout).
3. Run a second fast DB transaction to record the external result (`COMPLETED` / `FAILED`), or let an SQS worker consume the outbox event idempotently.

### 5.2 Parallelize Independent I/O, But Bound Concurrency
- **Independent lookups (2-6 calls):** Replace sequential `await a(); await b(); await c();` with `const [a, b, c] = await Promise.all([a(), b(), c()]);` to cut wall-clock latency from `sum(t)` to `max(t)`.
- **Large arrays (50-10,000 items):** Never run unbounded `Promise.all(items.map(...))` against PostgreSQL or external APIs (instantly saturates `pg.Pool` or triggers upstream 429s). Batch SQL via `IN`/`ANY($1)`/bulk `upsert`, or bound external calls to a fixed concurrency cap (e.g., `concurrency = 5` chunked/semaphore queue).

### 5.3 Pipeline Sequential Redis Commands
When a guard or service runs multiple Redis commands per request (e.g., rate limiter checking IP + user + org windows), combine them into a single `MULTI` pipeline or atomic Lua script so 3-6 network round-trips collapse into **1 RTT**.
