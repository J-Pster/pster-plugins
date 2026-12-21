# PostgreSQL 15-18 Runtime Performance & Query Tuning

## Table of Contents
- [1. Precedence and Handoff](#1-precedence-and-handoff)
- [2. The 3-Step PostgreSQL Triage Loop](#2-the-3-step-postgresql-triage-loop)
- [3. Forensic EXPLAIN (ANALYZE, BUFFERS, SETTINGS)](#3-forensic-explain-analyze-buffers-settings)
- [4. Access-Pattern Indexing and Unused Index Audits](#4-access-pattern-indexing-and-unused-index-audits)
- [5. Keyset Pagination Over OFFSET](#5-keyset-pagination-over-offset)
- [6. MVCC, HOT Updates, TOAST, and Autovacuum](#6-mvcc-hot-updates-toast-and-autovacuum)
- [7. RDS Parameter Group Tuning (Beyond Defaults)](#7-rds-parameter-group-tuning-beyond-defaults)
- [8. RDS Proxy Pinning and Connection Pool Math](#8-rds-proxy-pinning-and-connection-pool-math)

## 1. Precedence and Handoff

Universal PostgreSQL runtime doctrine applies by default, but target repository house rules (`AGENTS.md`, `CLAUDE.md`, `.claude/rules/`) always take precedence.
- Any resulting index creation, constraint, or table change MUST follow the repo's owner-approval and migration workflow (hand off DDL execution to `postgres-architect` / `postgres-safe-migrations` when installed).
- Always run production index changes with `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` outside a transaction block, guarded by a short `lock_timeout` (`1s`-`2s`).

## 2. The 3-Step PostgreSQL Triage Loop

Never tune a query from guesswork. Separate **CPU**, **I/O**, and **Lock** bottlenecks first using read-only catalog queries:

### Step 2.1 - Top Offenders in `pg_stat_statements`

PostgreSQL 17 renamed `blk_read_time` / `blk_write_time` to `shared_blk_read_time` / `shared_blk_write_time`. Use the version-safe query below (replace block timing columns if running PG 17+):

```sql
-- Top 15 queries by total cumulative execution time (real production load impact)
SELECT
  queryid,
  calls,
  round(total_exec_time::numeric, 1) AS total_ms,
  round(mean_exec_time::numeric, 2) AS mean_ms,
  round(stddev_exec_time::numeric, 2) AS stddev_ms,
  rows,
  round((rows::numeric / NULLIF(calls, 0)), 1) AS rows_per_call,
  shared_blks_hit,
  shared_blks_read,
  round(100.0 * shared_blks_hit / NULLIF(shared_blks_hit + shared_blks_read, 0), 1) AS hit_pct,
  temp_blks_written,
  left(regexp_replace(query, '\s+', ' ', 'g'), 140) AS query_sample
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 15;
```

Also run a second sort by `shared_blks_read DESC` (I/O hogs) and `calls DESC` (N+1 / hot-path chatty queries). High `calls` with low `mean_exec_time` (e.g., 2ms x 50,000 calls/hr) is almost always an application N+1 or uncached per-request lookup, not a missing index.

### Step 2.2 - Active Wait Events, Locks, and Idle Transactions

```sql
SELECT
  pid,
  usename,
  application_name,
  state,
  wait_event_type,
  wait_event,
  now() - xact_start AS xact_age,
  now() - query_start AS query_age,
  left(regexp_replace(query, '\s+', ' ', 'g'), 120) AS query_sample
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND state <> 'idle'
ORDER BY xact_start ASC NULLS LAST;
```

- `wait_event_type = 'Lock'`: Lock contention (long transactions, missing FK indexes during parent deletes, or unguarded DDL).
- `wait_event_type = 'IO'` / `LWLock`: Storage IOPS saturation, buffer churn, or missing indexes causing sequential reads.
- `state = 'idle in transaction'` with `xact_age > 5s`: App holding transactions open across external HTTP/SDK calls or leaked query runners.

### Step 2.3 - Storage & I/O Telemetry (PG 16+ `pg_stat_io`)

On PostgreSQL 16+, inspect `pg_stat_io` to verify whether backend/autovacuum reads hit storage or evict buffers:

```sql
SELECT backend_type, object, context, reads, hits, evictions, extends, writebacks
FROM pg_stat_io
WHERE reads > 0 OR evictions > 0
ORDER BY reads DESC;
```

## 3. Forensic EXPLAIN (ANALYZE, BUFFERS, SETTINGS)

Wrap write statements in a rolled-back transaction so data is untouched:

```sql
BEGIN;
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT TEXT)
SELECT ...;
ROLLBACK;
```

Check every node bottom-up in this exact order:

| Signal | What It Means | Primary Fix |
| :--- | :--- | :--- |
| `loops > 1` on inner node | Multiply `actual time` and `actual rows` by `loops` to get true cost | Replace rogue Nested Loop with index or better stats / Hash Join |
| `shared hit + shared read` very high | True work = total 8 KB pages touched (warm cache masks slow disk!) | Add covering/composite index, narrow projection, eliminate redundant scan |
| Unexpected `Seq Scan` | Missing index, non-sargable predicate (`LOWER(col)`, `col + 1`), or implicit type cast | Rewrite sargable predicate, match parameter types, add index |
| High `Rows Removed by Filter` | Index scans wide slice then discards rows in heap | Add filter column to composite index in Equality -> Sort -> Range order |
| `rows=` vs `actual rows=` off by >10x | Stale stats or correlated columns causing bad join order | Run `ANALYZE`, raise `SET STATISTICS`, or `CREATE STATISTICS` (MCV/dependencies) |
| `Heap Fetches` near `actual rows` on `Index Only Scan` | Stale Visibility Map forces heap lookup anyway | Run `VACUUM` and tighten per-table autovacuum thresholds |
| `Sort Method: external merge Disk:` / `temp written` | Sort or hash spilled past `work_mem` to disk | Add index matching `ORDER BY` or tune `work_mem` cautiously |

## 4. Access-Pattern Indexing and Unused Index Audits

### Core Rules
1. **No query, no index.** Every index amplifies writes, WAL, shared buffers, and autovacuum work on `INSERT` and non-HOT `UPDATE`.
2. **Index every child Foreign Key as the leading column.** Postgres auto-indexes PKs and UNIQUE constraints, never child FK columns. Unindexed FKs cause sequential scans and lock cascades on parent `DELETE` or PK `UPDATE`.
3. **Order composite B-tree columns: Equality -> Sort -> Range.**
   - Equality (`=`, `IN`) first (always lead with `organization_id` / `tenant_id` on multi-tenant tables).
   - `ORDER BY` or range (`<`, `>`, `BETWEEN`, prefix `LIKE 'abc%'`) last. A range column halts tight index bounds for all trailing columns.
   - Ignore the "highest selectivity first" myth when mixing equality and range; among pure equality columns, order by leftmost-prefix reuse across queries.

### Index Type Quick-Selector

| Access Pattern | Index Type | Key Caveat |
| :--- | :--- | :--- |
| General OLTP, PK, FK, range, sort, prefix `LIKE 'abc%'` | **B-tree** | Leftmost prefix applies; cannot serve leading `%` |
| Soft-deleted rows (`deleted_at IS NULL`) or sparse status queues | **Partial B-tree** (`WHERE ...`) | Query `WHERE` must mathematically imply the predicate |
| Hot reads needing Index-Only Scans without bloating tree branches | **Covering** (`INCLUDE (...)`) | Needs healthy autovacuum so Visibility Map stays fresh |
| `LOWER(email)` or JSONB scalar (`metadata->>'key'`) | **Expression** | Expression must be `IMMUTABLE` and matched verbatim |
| JSONB containment (`@>`, `@?`, `@@`) | **GIN (`jsonb_path_ops`)** | Smaller/faster than `jsonb_ops`; no `?` / `?|` / `?&` |
| Arrays, `tsvector`, `ILIKE '%term%'` | **GIN** (`gin_trgm_ops`) | Fast reads, heavy write cost; avoid on high-churn columns |
| Ranges (`tstzrange`), PostGIS, `EXCLUDE` constraints | **GiST** (+ `btree_gist`) | Faster writes than GIN; lossy recheck overhead on reads |
| Multi-GB append-only time-series tables physically ordered by time | **BRIN** | <1% size of B-tree and never blocks HOT; useless on random order |

### Audit Unused and Duplicate Indexes (Read-Only)

```sql
-- Unused non-unique indexes (verify across a full monthly/reporting cycle before dropping)
SELECT
  schemaname, relname AS table_name, indexrelname AS index_name,
  idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS index_size
FROM pg_stat_user_indexes
JOIN pg_index USING (indexrelid)
WHERE idx_scan = 0
  AND NOT indisunique
  AND NOT indisprimary
ORDER BY pg_relation_size(indexrelid) DESC;

-- Prefix-redundant indexes (e.g., (a) shadowed by (a, b))
-- Note: pg_index.indkey/indclass/indoption/indcollation are 0-based vectors ([0:indnkeyatts - 1]).
SELECT
  a.indrelid::regclass AS table_name,
  a.indexrelid::regclass AS redundant_index,
  b.indexrelid::regclass AS covering_index
FROM pg_index a
JOIN pg_index b ON a.indrelid = b.indrelid AND a.indexrelid <> b.indexrelid
JOIN pg_class ca ON ca.oid = a.indexrelid
JOIN pg_class cb ON cb.oid = b.indexrelid
WHERE NOT a.indisunique AND NOT a.indisprimary
  AND a.indisvalid AND b.indisvalid
  AND a.indpred IS NULL AND b.indpred IS NULL
  AND a.indexprs IS NULL AND b.indexprs IS NULL
  AND ca.relam = cb.relam
  AND a.indnkeyatts > 0
  AND a.indnkeyatts <= b.indnkeyatts
  AND a.indkey::int2[] <@ b.indkey::int2[]
  AND (b.indkey::int2[])[0:a.indnkeyatts - 1] = (a.indkey::int2[])[0:a.indnkeyatts - 1]
  AND (b.indclass::oid[])[0:a.indnkeyatts - 1] = (a.indclass::oid[])[0:a.indnkeyatts - 1]
  AND (b.indoption::int2[])[0:a.indnkeyatts - 1] = (a.indoption::int2[])[0:a.indnkeyatts - 1]
  AND (b.indcollation::oid[])[0:a.indnkeyatts - 1] = (a.indcollation::oid[])[0:a.indnkeyatts - 1];
```

## 5. Keyset Pagination Over OFFSET

`LIMIT/OFFSET` scans and discards every skipped row (`O(N)`) and skips or duplicates rows under concurrent inserts. Replace deep `OFFSET` with keyset (cursor) pagination using a unique tie-breaker:

```sql
-- Index: CREATE INDEX CONCURRENTLY idx_events_org_created_id
--   ON events (organization_id, created_at DESC, id DESC);
SELECT id, created_at, event_type, summary
FROM events
WHERE organization_id = $1
  AND (created_at, id) < ($2, $3)
ORDER BY created_at DESC, id DESC
LIMIT 50;
```

Only allow `OFFSET` on bounded small lookup tables or UIs hard-capped to the first 3-5 pages.

## 6. MVCC, HOT Updates, TOAST, and Autovacuum

- **Protect HOT (Heap-Only Tuple) updates:** Updating ANY indexed column disables HOT and forces writes into every index on the table. Never index high-churn columns (`updated_at`, counters, heartbeat timestamps, transient flags) unless an actual query needs them.
- **Split wide mutable tables:** Vertically split tables with >25 columns that mix static metadata with frequently updated counters/timestamps into a narrow side table with `fillfactor = 70` to `80` so HOT updates have free page space.
- **Respect TOAST (~2 KB threshold):** Never run `SELECT *` on tables containing large `jsonb` or `text` blobs; every out-of-line column triggers hidden TOAST table fetches even if discarded in application code.
- **Monitor HOT ratio and dead-tuple bloat:**

```sql
SELECT
  relname,
  n_live_tup,
  n_dead_tup,
  round(100.0 * n_dead_tup / NULLIF(n_live_tup + n_dead_tup, 0), 1) AS dead_pct,
  n_tup_upd,
  n_tup_hot_upd,
  round(100.0 * n_tup_hot_upd / NULLIF(n_tup_upd, 0), 1) AS hot_pct,
  last_autovacuum,
  last_autoanalyze
FROM pg_stat_user_tables
WHERE n_tup_upd > 1000 OR n_dead_tup > 10000
ORDER BY n_dead_tup DESC
LIMIT 20;
```

- **Per-table autovacuum on large high-churn tables:** Default `autovacuum_vacuum_scale_factor = 0.1` (10%) waits for 1,000,000 dead tuples on a 10M-row table. Lower to `0.01`-`0.02` (`autovacuum_vacuum_threshold = 5000`) on hot tables so Visibility Maps stay fresh and bloat stays bounded.

## 7. RDS Parameter Group Tuning (Beyond Defaults)

Unmodified `default.postgres*` RDS parameter groups ship with HDD-era and unguarded defaults that hide bottlenecks and allow runaway locks. Always create a custom parameter group via IaC (Type 1 decision - escalate via Decision Brief):

| Parameter | RDS Default | SSD / OLTP Target | Why It Matters |
| :--- | :--- | :--- | :--- |
| `random_page_cost` | `4.0` | `1.1` (gp3 / io2 SSD) | `4.0` tricks planner into `Seq Scan` instead of `Index Scan` on SSDs |
| `statement_timeout` | `0` (off) | `15000` - `30000` (ms) | Client `query_timeout` drops the socket while Postgres keeps burning CPU! Server-side timeout kills runaway queries |
| `idle_in_transaction_session_timeout` | `86400000` (24h) | `10000` - `30000` (ms) | Prevents leaked transactions from pinning `xmin`, blocking autovacuum, and holding row locks |
| `lock_timeout` | `0` (off) | `2000` - `5000` (ms) on app roles | Prevents FIFO lock queues from cascading across all requests |
| `log_min_duration_statement` | `-1` (off) | `250` - `500` (ms) | Ships slow SQL with bound parameters to CloudWatch / logs |
| `log_lock_waits` | `off` | `on` | Captures lock waits exceeding `deadlock_timeout` (1s) |
| `log_temp_files` | `-1` (off) | `0` (or `1024` KB) | Flags sorts/hashes spilling to disk |
| `shared_preload_libraries` | `pg_stat_statements` | `pg_stat_statements,auto_explain` | Logs real execution plans for slow queries automatically (set `auto_explain.log_min_duration = 500ms`, `log_analyze = off` or sampled) |
| `work_mem` | `4 MB` | `8 MB` - `16 MB` (size carefully) | Reduces disk spills; remember it allocates per sort/hash node per connection |

**Burstable instance warning (`db.t4g.*`):** Monitor `CPUCreditBalance`. Exhausted credits throttle the database abruptly to baseline CPU (20-40%), causing sudden global latency cliffs even when queries did not change. Move steady-state production OLTP to non-burstable `db.m6g` / `db.m7g` / `db.r7g` once steady CPU approaches baseline.

## 8. RDS Proxy Pinning and Connection Pool Math

RDS Proxy multiplexes application connections in transaction pooling mode, **only if sessions never get pinned**.

### Constructs That Pin RDS Proxy Sessions (Defeat Multiplexing)
1. Session-level `SET param = val` (use `SET LOCAL` inside a transaction instead).
2. Protocol-level prepared statements (`PREPARE` / `DEALLOCATE`).
3. Temporary tables (`CREATE TEMP TABLE`).
4. Session-level advisory locks (`pg_advisory_lock` -> use `pg_advisory_xact_lock`).
5. `LISTEN` / `NOTIFY`, `WITH HOLD` cursors, or `SET ROLE` outside `LOCAL`.

Check CloudWatch metric `DatabaseConnectionsCurrentlyInUse` vs `ClientConnections` and `QueryDatabaseResponseLatency`; if backend connections track 1:1 with client connections, sessions are pinning!

### Connection Pool Sizing Formulas (Verify with `scripts/pool-math.mjs`)

- **With RDS Proxy:**
  - Keep app pools small (`max: 5` to `10` per ECS task; `max: 1` per Lambda container).
  - Reserve `10-15%` of RDS `max_connections` for direct admin/migration/monitoring sessions; split the remaining `85-90%` across proxies (e.g., ECS proxy `50%`, Lambda proxy `35%`).
  - **Timeout alignment:** Set RDS Proxy `ConnectionBorrowTimeout` (e.g., `10s-15s`) **strictly shorter** than API Gateway's 29s hard cap and aligned with app `connectionTimeoutMillis` (`10s`). A 120s borrow timeout causes silent pileups behind dead HTTP connections!
- **Without RDS Proxy (direct to RDS):**
  - Must survive a rolling deploy (2x `MaxTasks` temporarily live!):
  - `PoolMaxPerTask <= FLOOR((max_connections - 30 - lambda_reserved) / (MaxTasks * 2))`.
