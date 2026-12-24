---
name: postgres-indexing-and-queries
description: Design PostgreSQL indexes, tune slow EXPLAIN plans, replace OFFSET with keyset pagination, and fix MVCC/HOT bloat.
disable-model-invocation: true
user-invocable: false
---

# PostgreSQL Indexing, Query Plans, and MVCC Storage

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill\'s folder (on non-Claude harnesses, resolve `references/` and `scripts/` relative to this `SKILL.md`).

Apply universal PostgreSQL enterprise doctrine first. When a repository defines explicit house rules (for example, BidChex `.claude/rules/database-schema-approval.md` RULE 0 owner approval before any DDL or index change, explicit `idx_<table>_<cols>` / `uq_<table>_<cols>` / `FK_<table>_<ref>` naming, `bidchex/foreign-key-indexed`, and TypeORM-only migrations), those repo rules take precedence over generic defaults.

## 1. Derive Indexes from Access Patterns

1. **No query, no index.** Every index adds write amplification, WAL volume, shared-buffer pressure, and autovacuum work on every `INSERT` and non-HOT `UPDATE`.
2. **Index every foreign key as the leading column.** PostgreSQL auto-indexes `PRIMARY KEY` and `UNIQUE` constraints, not child `FOREIGN KEY` columns. Missing FK indexes cause `O(parents * child_rows)` sequential scans and lock cascades on parent `DELETE` or PK `UPDATE`.
3. **Order composite B-tree columns as Equality -> Sort -> Range.**
   - Place equality predicates (`=`, `IN`) first to pin the B-tree to a narrow slice.
   - Place `ORDER BY` or range predicates (`<`, `>`, `BETWEEN`, `LIKE 'prefix%'`) last. A range predicate stops later key columns from acting as tight index bounds.
   - Ignore the "highest selectivity first" myth when mixing equality and range: equality always precedes range regardless of cardinality. Among pure equality columns, order by leftmost-prefix reuse across other queries.

## 2. Index Type Quick-Selector

| Need / Workload | Index Type | Key Caveat |
| :--- | :--- | :--- |
| General OLTP, PKs, FKs, ranges, sorting, prefix `LIKE 'abc%'` | **B-tree** | Leftmost prefix applies; cannot use leading `%` wildcards. |
| Soft-deleted tables (`deleted_at IS NULL`) or sparse queues | **Partial B-tree** (`WHERE ...`) | Query `WHERE` must mathematically imply the index predicate. |
| Hot reads needing Index-Only Scans without bloating branch nodes | **Covering** (`INCLUDE (...)`) | Requires healthy autovacuum so Visibility Map keeps `Heap Fetches` near 0. |
| Case-insensitive lookup (`lower(email)`) or JSONB scalar (`->>`) | **Expression** | Function must be `IMMUTABLE`; query must match exact expression. |
| JSONB containment (`@>`, `@?`, `@@`) | **GIN (`jsonb_path_ops`)** | Smaller/faster than `jsonb_ops`, but does not support `?`, `?\|`, `?&`. |
| JSONB key existence (`?`), arrays, `tsvector`, `LIKE '%x%'` | **GIN** (`jsonb_ops` / `gin_trgm_ops`) | Fast reads, expensive writes; avoid on high-churn columns. |
| Ranges (`tstzrange`), PostGIS, kNN (`<->`), `EXCLUDE` constraints | **GiST** (+ `btree_gist`) | Faster writes than GIN; lossy recheck overhead on reads. |
| Multi-GB/TB append-only logs physically ordered by timestamp | **BRIN** | Tiny (<1% of B-tree) and does not block HOT; useless if row order is random. |

For full SQL patterns, FK audit queries, and `pg_stat_user_indexes` checks, read `${CLAUDE_SKILL_DIR}/references/index-decision-matrix.md`.

## 3. Audit Redundant and Unused Indexes

- Eliminate exact duplicates and leftmost-prefix duplicates (drop `(a)` when `(a, b)` already exists, unless `(a)` enforces `UNIQUE`).
- Inspect `pg_stat_user_indexes` (`idx_scan = 0`, excluding PKs and unique constraints) across a full business and reporting cycle before dropping.
- Always add or drop production indexes with `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` (respecting repo migration rules).

## 4. Diagnose Slow Queries with `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)`

Wrap writes in a rolled-back transaction: `BEGIN; EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ...; ROLLBACK;`. Check in order:

- [ ] **Scan type (`Seq Scan` vs `Index Scan`):** Unexpected `Seq Scan` signals a missing index, non-sargable predicate (function around column), or implicit type cast.
- [ ] **`Rows Removed by Filter`:** High discarded rows mean the index is missing a filter column or has wrong composite column order.
- [ ] **Estimate vs Actual (`rows=` vs `actual rows=`):** Orders-of-magnitude drift triggers rogue `Nested Loop` joins. Run `ANALYZE`, raise `SET STATISTICS`, or add `CREATE STATISTICS` for correlated columns.
- [ ] **`loops` multiplier:** Multiply `actual time` and `actual rows` by `loops` on inner nodes before judging cost.
- [ ] **Buffers (`shared hit` / `shared read`):** High `shared hit` indicates repeated inner-loop churn; high `shared read` indicates missing index or cold cache.
- [ ] **`Heap Fetches` on `Index Only Scan`:** Values approaching `actual rows` mean the Visibility Map is stale; run `VACUUM` and tune autovacuum.
- [ ] **Disk spills (`Sort Method: external merge Disk:` / `temp written`):** Query exceeded `work_mem`; add a matching sort index or tune `work_mem` carefully.

## 5. Use Keyset Pagination Over `OFFSET`

`LIMIT/OFFSET` scans and discards all skipped rows (`O(n)`) and skips or duplicates rows under concurrent writes. Use keyset (cursor) pagination with a unique tie-breaker:

```sql
-- Backed by: CREATE INDEX idx_events_org_created_id ON events (organization_id, created_at DESC, id DESC);
SELECT id, created_at, payload
FROM events
WHERE organization_id = $1
  AND (created_at, id) < ($2, $3)
ORDER BY created_at DESC, id DESC
LIMIT 50;
```

Allow `OFFSET` only for small lookup tables or UIs capped at the first 3 to 5 pages.

## 6. Protect MVCC, HOT Updates, and Storage

- **Preserve HOT updates:** Never index frequently updated columns (`status`, `updated_at`, counters, heartbeats) unless a query requires it. Updating any indexed column disables HOT and writes to every index on the table.
- **Avoid wide-table churn:** Vertically split wide tables (>25 columns or mixed static/mutable columns) so high-churn counters or timestamps live in a narrow side table with `fillfactor` 70-80.
- **Respect TOAST (~2 KB threshold):** Never run `SELECT *` on tables with large `jsonb` or `text` columns; every out-of-line column adds hidden TOAST lookups.
- **Guard the `xmin` horizon and pooler:** Tune per-table autovacuum on high-churn tables, enforce `idle_in_transaction_session_timeout`, and follow transaction-pooling rules with PgBouncer/RDS Proxy.

For MVCC internals, HOT monitoring, `fillfactor`, TOAST tuning, autovacuum formulas, and pooler rules, read `${CLAUDE_SKILL_DIR}/references/mvcc-hot-bloat.md`.
