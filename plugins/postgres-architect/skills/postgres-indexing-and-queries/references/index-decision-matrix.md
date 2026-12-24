# PostgreSQL Index Decision Matrix and Query Diagnostics Reference

> **Repo House-Rules Precedence:** Universal PostgreSQL doctrine is the baseline. When a repository enforces stricter conventions (for example, BidChex RULE 0 owner approval via `AskUserQuestion (or ask in plain text in harnesses without it)` before any DDL/index change, explicit `idx_<table>_<cols>` / `uq_<table>_<cols>` / `FK_<table>_<ref>` naming, `bidchex/foreign-key-indexed`, and TypeORM-only migrations), follow the repo rules first.

---

## 1. Detailed Index Type Decision Matrix

| Index Type | Ideal Workload & Data | Supported Operators / Clauses | Storage & Write Profile | Critical Caveats |
| :--- | :--- | :--- | :--- | :--- |
| **B-tree** (default) | OLTP keys, FKs, timestamps, numbers, prefix text, sorting | `=`, `<`, `<=`, `>`, `>=`, `BETWEEN`, `IN`, `IS NULL`, `LIKE 'abc%'`, `ORDER BY` | Medium; balanced read/write; supports `UNIQUE` and `INCLUDE` | Leftmost prefix rule applies; cannot accelerate leading-wildcard `LIKE '%abc%'`. |
| **Partial B-tree** | Soft-deleted rows (`deleted_at IS NULL`), sparse work queues (`status = 'pending'`) | Same as B-tree on matching subset | Smaller than full B-tree; zero write cost for excluded rows | Planner uses it only when query `WHERE` mathematically implies the index predicate. |
| **Covering B-tree (`INCLUDE`)** | Hot read queries fetching 1-3 extra scalar columns | Same as B-tree + Index-Only Scan payload | Slightly wider leaf pages; branch pages stay small | Payload columns cannot be searched/sorted and do not affect `UNIQUE`. Requires fresh Visibility Map (`VACUUM`) to avoid `Heap Fetches`. |
| **Expression / Functional** | Case-insensitive text (`lower(email)`), scalar JSONB extraction (`payload ->> 'actor_id'`) | Matches exact indexed `IMMUTABLE` expression | Same as underlying index type; computed on write | Planner ignores it unless query uses the exact expression (or a generated column). |
| **GIN (`jsonb_ops`, default)** | JSONB key existence + containment | `@>`, `?`, `?\|`, `?&`, `@?`, `@@` | Large footprint; high write/update cost | Indexes every key and value separately; much larger and slower to update than `jsonb_path_ops`. |
| **GIN (`jsonb_path_ops`)** | JSONB containment & jsonpath lookups only | `@>`, `@?`, `@@` | Much smaller and faster reads than `jsonb_ops`; still slower writes than B-tree | Does **not** support key-existence operators (`?`, `?\|`, `?&`). |
| **GIN (Arrays / `tsvector` / `gin_trgm_ops`)** | Array membership, full-text search, substring/fuzzy `LIKE '%x%'` | `@>`, `<@`, `&&`, `@@`, `LIKE`, `ILIKE`, `%` | Large index; fast reads; expensive writes (posting lists) | Prefer `gin_trgm_ops` for read-heavy substring search; avoid on high-churn columns. |
| **GiST** | Ranges (`tstzrange`), PostGIS geometry, kNN (`<->`), exclusion constraints, write-heavy `gist_trgm_ops` | `&&`, `@>`, `<<`, `>>`, `<->`, `EXCLUDE USING gist` | Medium; faster writes than GIN; slower reads (lossy recheck) | Required for `EXCLUDE` constraints (pair with `btree_gist` to mix scalar `=` and range `&&`). |
| **BRIN** | Multi-GB/TB append-only logs and time-series physically ordered on disk | `<`, `<=`, `=`, `>=`, `>` (block-range min/max) | Tiny (<1% of B-tree); negligible write cost; does **not** block HOT | Useless if physical storage order is not correlated with column values (random inserts/updates). |
| **Hash** | Pure equality on high-cardinality or wide keys with zero range/sort needs | `=` only | Compact; WAL-logged and crash-safe since PG 10 | No `UNIQUE`, no ranges, no `ORDER BY`, no multicolumn prefix reuse. |

---

## 2. Composite B-Tree Ordering: Equality -> Sort -> Range

PostgreSQL B-trees store tuples sorted left-to-right by `(col1, col2, col3)`.

- **Equality before range:** Equality (`=`, `IN`) pins the scan to a contiguous slice; range (`<`, `>`, `BETWEEN`, `LIKE 'abc%'`) ends tight bounds for all trailing columns.
- **Selectivity myth:** Putting a high-cardinality range column before a low-cardinality equality column breaks B-tree locality and forces wide index scans. Among pure equality columns (`WHERE a = $1 AND b = $2`), selectivity order does not change seek cost; choose the leading column that maximizes leftmost-prefix reuse across other queries.

```sql
-- Query:
-- SELECT id, title FROM tickets
-- WHERE organization_id = $1 AND status = 'open' AND created_at >= $2
-- ORDER BY created_at DESC;

-- DON'T: range column first ("highest selectivity first" myth)
CREATE INDEX idx_tickets_bad ON tickets (created_at DESC, organization_id, status);

-- DO: equalities first (leading with tenant column for reuse), range/sort last
CREATE INDEX idx_tickets_org_status_created
  ON tickets (organization_id, status, created_at DESC);
```

When a query filters on one range column and sorts by a different column (`WHERE a = $1 AND b > $2 ORDER BY c`), a single B-tree cannot both range-filter `b` and avoid sorting `c`. Benchmark `(a, b)` vs `(a, c)` with `EXPLAIN (ANALYZE, BUFFERS)`.

---

## 3. Concrete SQL Patterns by Index Type

### Covering Index (`INCLUDE`)
```sql
-- Enables Index-Only Scan for auth/profile lookups without adding columns to UNIQUE
CREATE UNIQUE INDEX uq_users_email_cover
  ON users (email) INCLUDE (id, display_name);
```

### Partial Index (Soft Delete & Sparse Queue)
```sql
-- Soft-delete: index only live rows
CREATE INDEX idx_orders_org_created_active
  ON orders (organization_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- Sparse queue: index only pending rows (<1% of table)
CREATE INDEX idx_jobs_pending_run_at
  ON jobs (run_at)
  WHERE status = 'pending';
```

### Expression Index
```sql
-- Case-insensitive unique email (query must use WHERE lower(email) = lower($1))
CREATE UNIQUE INDEX uq_users_lower_email ON users (lower(email));

-- Single scalar JSONB field (dramatically smaller than a full GIN index)
CREATE INDEX idx_events_actor_id ON events ((payload ->> 'actor_id'));
```

### GIN: `jsonb_path_ops` vs `jsonb_ops`
```sql
-- DO: use jsonb_path_ops when queries only use @>, @?, or @@
CREATE INDEX idx_audit_payload_path
  ON audit_logs USING gin (payload jsonb_path_ops);
-- Matches: WHERE payload @> '{"action": "invoice.paid"}'

-- Use default jsonb_ops ONLY when you need key-existence (?, ?|, ?&)
CREATE INDEX idx_audit_payload_ops
  ON audit_logs USING gin (payload);
-- Matches: WHERE payload ? 'stripe_event_id'
```

### Trigram Substring Search (`pg_trgm`)
```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Read-heavy substring/fuzzy search (accelerates LIKE '%term%' and ILIKE '%term%')
CREATE INDEX idx_vendors_name_trgm
  ON vendors USING gin (name gin_trgm_ops);

-- Write-heavy table where slower reads are acceptable: use gist_trgm_ops instead
CREATE INDEX idx_vendors_name_trgm_gist
  ON vendors USING gist (name gist_trgm_ops);
```

### Full-Text Search (`tsvector`)
```sql
-- Store generated tsvector so reads never recompute tokenization
ALTER TABLE knowledge_articles
  ADD COLUMN search_vector tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'B')
  ) STORED;

CREATE INDEX idx_knowledge_articles_search
  ON knowledge_articles USING gin (search_vector);
```

### GiST Exclusion Constraint (Non-Overlapping Ranges)
```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE amenity_bookings (
  id uuid PRIMARY KEY,
  amenity_id uuid NOT NULL,
  during tstzrange NOT NULL,
  EXCLUDE USING gist (amenity_id WITH =, during WITH &&)
);
```

### BRIN (Append-Only Time-Series / Logs)
```sql
-- Effective ONLY when rows are inserted in created_at order and rarely updated/deleted
CREATE INDEX idx_webhook_logs_created_brin
  ON webhook_logs USING brin (created_at) WITH (pages_per_range = 64);
```
**BRIN caveat:** If historical rows are backfilled out of order or updated heavily, block min/max ranges overlap across the whole table and BRIN degrades to a full scan. Verify correlation via `SELECT tablename, attname, correlation FROM pg_stats WHERE tablename = 'webhook_logs' AND attname = 'created_at';` (target `abs(correlation) > 0.95`).

---

## 4. Foreign Key Indexing Rules

PostgreSQL does **not** automatically create an index on child foreign key columns. When a parent row is deleted (or its PK updated), PostgreSQL runs an internal referential-integrity trigger that scans the child table. Without an index whose **leading column** is the FK column:
- PostgreSQL runs a full `Seq Scan` of the child table **per deleted parent row**.
- The cost is hidden inside `Trigger for constraint ...` in `EXPLAIN ANALYZE`, holding locks and causing timeouts or deadlocks.

### Real-World Precedent (BidChex Audit)
In the BidChex codebase audit, `bidchex/foreign-key-indexed` accounted for **374 frozen violations** across entities, making it the #1 performance and lock-contention debt item:
- `resident_deposits`: 12 unindexed FKs (`user_id`, `billable_item_id`, `user_payment_card_id`, etc.).
- `schedule_requests`: 9 unindexed FKs (`requested_by_user_id`, `vendor_id`, `coi_asset_id`, etc.).
- `deposit_obligation_charge_attempts`: 9 unindexed FKs. Notably, `uq_deposit_damage_charges_request_attempt` placed `attempt_no` **before** `schedule_request_id`, so `schedule_request_id` was not the leading column and could not serve parent-delete FK scans.
- `pets`: 8 unindexed FKs.

### Audit Query: Find Unindexed Foreign Keys
```sql
SELECT
  c.conrelid::regclass AS child_table,
  a.attname            AS unindexed_fk_column,
  c.conname            AS constraint_name
FROM pg_constraint c
JOIN pg_attribute a
  ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_index i
    WHERE i.indrelid = c.conrelid
      AND i.indisvalid
      AND i.indpred IS NULL
      AND i.indkey[0] = c.conkey[1]
  )
ORDER BY c.conrelid::regclass::text, a.attname;
```

Remediate in production without blocking writes:
```sql
CREATE INDEX CONCURRENTLY idx_child_parent_id ON child_table (parent_id);
```

---

## 5. Diagnostic Queries: Unused and Redundant Indexes

### Find Unused Indexes (Verify Across a Full Business/Reporting Cycle)
```sql
SELECT
  s.schemaname,
  s.relname AS table_name,
  s.indexrelname AS index_name,
  s.idx_scan,
  pg_size_pretty(pg_relation_size(s.indexrelid)) AS index_size
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.idx_scan = 0
  AND NOT i.indisprimary
  AND NOT i.indisunique
ORDER BY pg_relation_size(s.indexrelid) DESC;
```
> Always check `pg_stat_get_db_stat_reset_time(oid)` and replica `pg_stat_user_indexes` before dropping: an index unused on the primary may serve read-replica reporting queries.

### Find Exact-Duplicate and Leftmost-Prefix Redundant Indexes
```sql
SELECT
  i1.indrelid::regclass AS table_name,
  i1.indexrelid::regclass AS redundant_index,
  i2.indexrelid::regclass AS covering_index,
  pg_size_pretty(pg_relation_size(i1.indexrelid)) AS redundant_size
FROM pg_index i1
JOIN pg_class c1 ON c1.oid = i1.indexrelid
JOIN pg_index i2
  ON i1.indrelid = i2.indrelid
  AND i1.indexrelid <> i2.indexrelid
  AND i1.indisvalid AND i2.indisvalid
  AND NOT i1.indisprimary
  AND NOT i1.indisunique
  AND (i1.indpred IS NOT DISTINCT FROM i2.indpred)
  AND (i1.indexprs IS NOT DISTINCT FROM i2.indexprs)
  AND i1.indnkeyatts <= i2.indnkeyatts
  AND (i1.indnkeyatts < i2.indnkeyatts OR i1.indexrelid < i2.indexrelid)
  AND (i2.indkey::int2[])[0 : i1.indnkeyatts - 1] = (i1.indkey::int2[])[0 : i1.indnkeyatts - 1]
JOIN pg_class c2
  ON c2.oid = i2.indexrelid
  AND c1.relam = c2.relam
ORDER BY pg_relation_size(i1.indexrelid) DESC;
```
Drop safely: `DROP INDEX CONCURRENTLY idx_redundant_name;`.

---

## 6. Keyset Pagination vs `OFFSET`

```sql
-- DON'T: O(n) scan + discard; duplicates/skips rows under concurrent writes
SELECT id, created_at, title
FROM posts
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 100000;

-- DO: O(1) seek using row-value comparison and unique tie-breaker
-- Requires: CREATE INDEX idx_posts_created_id ON posts (created_at DESC, id DESC);
SELECT id, created_at, title
FROM posts
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 20;
```

---

## 7. `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)` Diagnostic Matrix

| Plan Signal | Root Cause | Action |
| :--- | :--- | :--- |
| `Seq Scan` on large table | Missing index, function wrapping column (`lower(col)`), or implicit type cast | Add index, match expression, or fix parameter type. |
| High `Rows Removed by Filter` | Index scans wide slice then discards rows in heap | Add filter column to composite index (Equality -> Sort -> Range) or use partial index. |
| `rows=1` vs `actual rows=50000` | Stale stats or correlated columns causing rogue `Nested Loop` | Run `ANALYZE`, raise `ALTER TABLE ... ALTER COLUMN ... SET STATISTICS`, or `CREATE STATISTICS`. |
| High `loops` on inner node | Nested loop repeating index probe thousands of times | Fix outer row estimate so planner switches to `Hash Join` or `Merge Join`. |
| `Heap Fetches` near `actual rows` on `Index Only Scan` | Visibility Map (`all-visible`) cleared by recent writes | Run `VACUUM` and lower per-table `autovacuum_vacuum_scale_factor`. |
| `Heap Blocks: exact=N lossy=M` | Bitmap Heap Scan exceeded `work_mem` and fell back to page rechecks | Increase `work_mem` for query or use tighter composite index. |
| `Sort Method: external merge Disk:` / `temp written` | Sort spilled to disk | Add matching `ORDER BY` index or tune `work_mem`. |
| Function blocks index pushdown | Custom function left at default `VOLATILE` | Mark deterministic functions `IMMUTABLE` (or `STABLE` where appropriate). |
