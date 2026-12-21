# Benchmarking, CI Regression Gates, and Enterprise Decision Brief

## Table of Contents
- [1. Evidence-First Benchmarking Rules](#1-evidence-first-benchmarking-rules)
- [2. Reproducible Micro and Scenario Benchmarks](#2-reproducible-micro-and-scenario-benchmarks)
- [3. CI Regression Gates (Query Count & Static Ratchet)](#3-ci-regression-gates-query-count--static-ratchet)
- [4. Sentry Trace, Span, and Budget Triage](#4-sentry-trace-span-and-budget-triage)
- [5. The 7 Enterprise Performance Lenses](#5-the-7-enterprise-performance-lenses)
- [6. Type 1 Performance Decision Brief Template](#6-type-1-performance-decision-brief-template)

## 1. Evidence-First Benchmarking Rules

Never declare an optimization "faster" from code inspection alone:
1. **Identical environment & dataset:** Run baseline ("before") and candidate ("after") against the same seeded local/staging PostgreSQL database (with realistic row counts, not 5 rows!).
2. **Always warm up first:** Discard the first 10-15 seconds of load so V8 TurboFan JIT compiles hot functions and PostgreSQL `shared_buffers` stabilizes.
3. **Report tail latency + error rate, never mean alone:** Always capture `p50`, `p95`, `p99`, `RPS`, `non-2xx/errors`, and **SQL query count per request**.
4. **Isolate one change at a time:** Measure each optimization slice independently so regressions cannot hide inside a combined diff.

## 2. Reproducible Micro and Scenario Benchmarks

### 2.1 Single-Endpoint A/B Microbenchmark (`autocannon`)
```bash
# Step 1: Warmup (15s, discard output)
npx autocannon -c 25 -d 15 \
  -H "Authorization=Bearer $TOKEN" \
  "http://127.0.0.1:3000/api/v1/orders?limit=50"

# Step 2: Measured run (45s, save JSON for before/after diff)
npx autocannon -c 25 -d 45 --latency --json \
  -H "Authorization=Bearer $TOKEN" \
  "http://127.0.0.1:3000/api/v1/orders?limit=50" > bench-before.json
```

### 2.2 Multi-Endpoint Ramp-Up Scenario (`k6`)
```js
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 20 }, // Warmup
    { duration: '45s', target: 50 }, // Steady target concurrency
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<200', 'p(99)<400'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.get(`${__ENV.BASE_URL}/api/v1/orders?limit=50`, {
    headers: { Authorization: `Bearer ${__ENV.TOKEN}` },
  });
  check(res, { 'status is 200': (r) => r.status === 200 });
}
```

## 3. CI Regression Gates (Query Count & Static Ratchet)

### 3.1 Deterministic TypeORM Query-Count Assertion (Kills N+1 Forever)
Latency benchmarks fluctuate in CI; **SQL query counts are 100% deterministic**. Seed `N = 5` rows and `N = 25` rows in an integration test and assert the query count stays constant (`O(1)`):

```ts
export function captureQueries(dataSource: DataSource) {
  const queries: string[] = [];
  const origQuery = dataSource.driver.createQueryRunner.bind(dataSource.driver);
  const spy = jest.spyOn(dataSource.driver, 'createQueryRunner').mockImplementation((mode) => {
    const runner = origQuery(mode);
    const origRun = runner.query.bind(runner);
    runner.query = (sql: string, params?: unknown[], useStructured?: boolean) => {
      if (!/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|START TRANSACTION)/i.test(sql)) {
        queries.push(sql);
      }
      return origRun(sql, params, useStructured as any);
    };
    return runner;
  });
  return {
    queries,
    restore: () => spy.mockRestore(),
  };
}

// Usage in integration test:
// Seed 25 records, call GET /orders, assert:
// expect(capture.queries.length).toBeLessThanOrEqual(3);
```

### 3.2 Static Performance Ratchet in CI
Freeze existing findings once, then fail PRs on any **new** performance regression:

```bash
# One-time baseline freeze
node "${CLAUDE_SKILL_DIR}/scripts/perf-scan.mjs" --root . --write-baseline .perf-baseline.json

# CI PR gate (fails only on net-new error findings not in baseline)
node "${CLAUDE_SKILL_DIR}/scripts/perf-scan.mjs" --root . \
  --baseline .perf-baseline.json --fail-on error
```

## 4. Sentry Trace, Span, and Budget Triage

Use the unified `sentry` CLI (replace `<org>/<project>` with your project slug):

```bash
# Find slowest recent traces and inspect exact span waterfalls
sentry trace list <org>/<project> --limit 10
sentry trace view <trace-id>
sentry span list <org>/<project>/<trace-id>

# Create/query P95 and throughput widgets
sentry dashboard widget add <dashboard> "Top Slow Endpoints" --display table \
  --query count --query p95:span.duration --group-by transaction --sort -p95:span.duration --limit 15
```

Prioritize endpoints by **impact score = `p95_ms * request_count`**, not isolated single-trace outliers. Verify monthly span budgets with `scripts/pool-math.mjs --rps <peakAvg> --sample-rate <0.1> --spans-per-req <25>`.

## 5. The 7 Enterprise Performance Lenses

Apply these lenses in every PR review (used by `agents/perf-skeptic.md` and usable directly on harnesses without plugin agents):

1. **Healthy-Path Tax:** Does this change add latency, memory, or round-trips to the 99% healthy path for a rare edge case?
2. **Concurrency & Pool Physics:** What happens at 10x burst, rolling deploy (2x ECS tasks), or Lambda fan-in? Any external I/O inside a DB tx or RDS Proxy pinning?
3. **Data Scaling (100x Rows):** Does work stay `O(log N)` / `O(1)` queries, or degrade linearly (`OFFSET`, unindexed FK, missing `LIMIT`, N+1, Cartesian join, non-HOT bloat)?
4. **Auth & Multi-Tenant Cache Safety:** Are keys tenant-scoped? Could it serve stale revocations, stale RBAC, financial drift, or plaintext secrets? Is stampede protection present?
5. **Event Loop & Memory Safety:** Any sync I/O, CPU blockers, unbounded buffers/Maps, or ALB/NLB keep-alive mismatch?
6. **Observability & Cost:** Are span volumes, sampling rates, and metric label cardinalities bounded?
7. **Proof & Rollback (Type 1 vs. Type 2):** Are before/after metrics and regression tests attached? Can it roll back cleanly with zero downtime?

## 6. Type 1 Performance Decision Brief Template

Use this brief BEFORE applying any Type 1 change (indexes/migrations, RDS parameter group, RDS Proxy caps, Redis eviction/topology, API GW authorizer TTL, Express->Fastify, or shared default changes). Present it to the owner and ask for explicit approval in plain text (or via structured-question tool where supported):

```markdown
## Performance Decision Brief: <Short Title>

- **Measured Root Cause:** <Exact metric, EXPLAIN plan, or trace waterfall citation>
- **Blast Radius & Scale Impact:** <Effect on healthy traffic, rolling deploys, 100x rows, and cost>
- **Options Considered:**
  | Option | Latency / Throughput Gain | Risk / Trade-off | Cost Delta | Rollback |
  | :--- | :--- | :--- | :--- | :--- |
  | A (Recommended) | ... | ... | ... | ... |
  | B (Alternative) | ... | ... | ... | ... |
  | C (Do Nothing) | ... | ... | ... | ... |
- **Recommendation & Verification Plan:** <Which option, exact before/after metric to prove it, and handoff to repo DDL/IaC workflow>
```
