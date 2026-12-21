---
name: backend-performance
description: Diagnose and fix backend performance bottlenecks across PostgreSQL, NestJS/TypeORM, Cognito auth, and AWS infrastructure.
---

# Backend Performance Engineering

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On harnesses that do not expand `${CLAUDE_SKILL_DIR}`, resolve `references/` and `scripts/` relative to this `SKILL.md` directory.

End-to-end backend performance auditing, root-cause diagnosis, and verified optimization for PostgreSQL 15-18, NestJS + TypeORM on Node.js, AWS Cognito auth hot paths, and AWS infrastructure (ECS Fargate, RDS/RDS Proxy, ElastiCache Redis, API Gateway, NLB/ALB, Lambda, SQS).

## Hard Rules (Read First)

1. **Measure before fixing:** Never guess a bottleneck from intuition or rewrite an architecture (e.g., Express to Fastify, adding Redis, scaling RDS) without baseline telemetry, query plans, or static scan evidence.
2. **Script first, never prose-guess:** Run `scripts/perf-scan.mjs` (static code + IaC scan) and `scripts/pool-math.mjs` (connection/SQS/span math) BEFORE manual code reading.
3. **House rules win over generic advice:** Read the target repo's `AGENTS.md`, `CLAUDE.md`, and `.claude/rules/` first. Respect mandatory owner-approval gates before any schema/index DDL or IaC plan change, and hand off DDL execution to `postgres-architect` / `postgres-safe-migrations` when installed.
4. **Never trade away architecture or security for a quick win:** Separate single-tenant edge cases from systemic flaws, evaluate blast radius across healthy traffic, and never cache revoked sessions, un-invalidated RBAC decisions, financial ledgers, or KMS-decrypted secrets.
5. **Prove every fix with before/after numbers:** Every optimization ships with reproducible proof (query count delta, `EXPLAIN (ANALYZE, BUFFERS)` buffer/time delta, Sentry p95/span delta, or `autocannon`/`k6` A/B run).

## Deterministic CLI Gate (Run First)

```bash
# Scan backend TypeScript/JS and/or OpenTofu/Terraform .tf files (20 perf rules)
node "${CLAUDE_SKILL_DIR}/scripts/perf-scan.mjs" --root <repo-or-dir> --json

# Check against a shrink-only ratchet baseline (fails on new errors)
node "${CLAUDE_SKILL_DIR}/scripts/perf-scan.mjs" --root <repo-or-dir> \
  --baseline .perf-baseline.json --fail-on error

# Verify DB connection pool, RDS Proxy, SQS visibility, and Sentry span budgets
node "${CLAUDE_SKILL_DIR}/scripts/pool-math.mjs" \
  --max-connections <N> --ecs-max-tasks <N> --ecs-pool-max <N> --json
```

## Mode Router

Pick the mode(s) matching the request and read ONLY the matching L3 reference(s):

| Mode | When to Use | Read First (L3) |
| :--- | :--- | :--- |
| **`audit`** | Full backend performance audit across code, DB, auth, and AWS infra | All matching L3 refs after running `perf-scan.mjs` + `pool-math.mjs` |
| **`postgres`** | Slow SQL, `pg_stat_statements`, `EXPLAIN (ANALYZE, BUFFERS)`, indexes, MVCC/HOT/TOAST, RDS Proxy pinning | `references/postgres-runtime-tuning.md` |
| **`nestjs-runtime`** | N+1 loops, TypeORM hydration/Cartesian joins, event loop lag, CPU/heap profiling, keep-alive 502s, OTel/Sentry overhead | `references/nestjs-typeorm-runtime.md` |
| **`cognito-auth`** | High per-request auth latency, Cognito `GetUser`/`ListUsers` throttling, JWKS timeouts, API GW authorizer TTL, Auth Lambda cold starts | `references/cognito-auth-hotpath.md` |
| **`aws-infra`** | ECS Fargate CPU/sidecar throttling, RDS param group / PI, Redis `noeviction`, API GW throttle/compression, NLB drain, SQS/Lambda sizing | `references/aws-infra-topology.md` |
| **`caching`** | Designing multi-tier L1/L2 caching, singleflight/SWR, tenant cache keys, invalidation, tx I/O isolation | `references/caching-and-concurrency.md` |
| **`benchmark-review`** | Reproducible `autocannon`/`k6` A/B proofs, CI query-count gates, PR performance red-teaming, Enterprise Decision Brief | `references/benchmark-and-decision-brief.md` |

## Execution Workflow (The 5-Stage Performance Loop)

### Stage 1 - Establish Baseline & Evidence
1. Run `perf-scan.mjs --root <target> --json` to capture deterministic code + IaC findings.
2. Pull live/local telemetry where available:
   - **Tracing (APM / Sentry):** Top endpoints by `p95(duration) * count` (impact score), span waterfall breakdown (`db.sql.query`, `http.client`, `cache`, `middleware`).
   - **Database (read-only SQL):** Top queries by `total_exec_time` and `shared_blks_read` from `pg_stat_statements`, wait events from `pg_stat_activity` / RDS Performance Insights, and HOT/bloat ratios.
   - **Infrastructure (read-only AWS CLI / IaC):** Run `pool-math.mjs` against real ECS task counts, RDS `max_connections`, RDS Proxy caps, Redis `maxmemory-policy`, and SQS/Lambda timeouts.
3. Classify the primary bottleneck: **SQL/Index**, **ORM/N+1**, **Auth/Middleware Hot Path**, **External I/O in Tx/Loop**, **Event Loop / CPU / Memory**, **Connection Pool / Pinning**, or **AWS Infra Limit**.

### Stage 2 - Prioritize by Impact vs. Risk
Rank findings in a compact table (`P0` systemic outage/cliff, `P1` high p95/throughput tax, `P2` localized hot-path waste, `P3` hygiene). Separate:
- **Type 2 (reversible, low-risk) quick wins:** N+1 batching, narrow `select()` projections, parallelizing independent `await`s, moving external I/O outside transactions, fixing `keepAliveTimeout`, module-scope SDK clients, request-scoped actor reuse.
- **Type 1 (architectural / infra / DDL) changes:** Indexes/migrations, RDS parameter group changes, RDS Proxy tuning, Redis topology/eviction policy, API Gateway authorizer TTL, Express-to-Fastify migration. **Escalate Type 1 changes using the Enterprise Decision Brief** in `references/benchmark-and-decision-brief.md` before changing shared defaults or infra.

### Stage 3 - Implement Root-Cause Fixes
- Follow the exact patterns in the matching L3 reference(s).
- Never silence a bottleneck by weakening timeouts globally, removing authz/revocation checks, or adding unbounded in-memory `Map` caches without eviction and tenant-key scoping.
- Keep diffs surgical: fix one bottleneck class per commit/slice so before/after benchmarks isolate its exact gain.

### Stage 4 - Prove & Lock Against Regressions
1. Re-run `perf-scan.mjs` and confirm finding count dropped (shrink baseline if using `--baseline`).
2. Prove the fix with hard metrics:
   - SQL fixes: before/after `EXPLAIN (ANALYZE, BUFFERS, SETTINGS)` showing buffer reads (`shared hit + read`) and execution time.
   - ORM/N+1 fixes: automated integration test with a **TypeORM query-count assertion** (proving `O(1)` queries regardless of `N` rows).
   - Endpoint/runtime fixes: `autocannon` or `k6` A/B run (warmup + measured p50/p95/p99/RPS/errors) on identical data.
3. Run a fresh-context read-only review using `agents/perf-skeptic.md` (or the 7-lens rubric in `references/benchmark-and-decision-brief.md` on harnesses without plugin agents).

### Stage 5 - Deliver Concise Performance Report
Output:
1. **Baseline vs. After table** (metric, before, after, delta, proof source).
2. **Ranked remaining bottlenecks** (`P0-P3`) with exact `file:line` or resource references.
3. **Escalated Type 1 decisions** (Decision Brief with options, blast radius, and rollback plan; ask for owner approval in plain text or structured-question tool where available before applying DDL or IaC).

## Verification Before Finishing

Never declare performance work complete until:
1. `perf-scan.mjs` ran and exited `0` (or every remaining finding is explicitly baselined/triaged with rationale).
2. Every implemented optimization has measured before/after evidence (query count, buffers/ms, or p95/RPS).
3. All unit/integration tests and linters in the target repo pass with zero weakened assertions or bypassed authz/revocation checks.
4. Any DDL or AWS IaC change was handed off through the target repo's approved migration/IaC workflow instead of applied ad hoc.
5. **Escape hatch:** If production telemetry (`pg_stat_statements`, Sentry traces, or AWS read-only access) is unavailable, state clearly which measurements came from static analysis/local profiling and list `### Blockers` for live verification rather than fabricating numbers.
