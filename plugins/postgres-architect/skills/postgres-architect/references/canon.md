# PostgreSQL 16-18 Enterprise Architecture Canon

Authoritative universal doctrine for PostgreSQL 16, 17, and 18. Apply this canon as the default baseline, then overlay any repository-specific house rules from the target repo.

## Contents

1. [Relational Modeling and Physical Layout](#1-relational-modeling-and-physical-layout)
2. [Primary Keys and Storage Locality](#2-primary-keys-and-storage-locality)
3. [Data Types: Text, Money, Temporal, Enums, JSONB](#3-data-types-text-money-temporal-enums-jsonb)
4. [Integrity, Constraints, NULL Semantics, and Deletion](#4-integrity-constraints-null-semantics-and-deletion)
5. [Multi-Tenancy, RLS, Roles, and PII Security](#5-multi-tenancy-rls-roles-and-pii-security)
6. [Access-Pattern Indexing and Pagination](#6-access-pattern-indexing-and-pagination)
7. [MVCC, HOT Updates, TOAST, and Autovacuum](#7-mvcc-hot-updates-toast-and-autovacuum)
8. [Zero-Downtime Schema Evolution and Locks](#8-zero-downtime-schema-evolution-and-locks)
9. [Concurrency, Financial Ledgers, and Idempotency](#9-concurrency-financial-ledgers-and-idempotency)
10. [Declarative Partitioning and Observability](#10-declarative-partitioning-and-observability)

---

## 1. Relational Modeling and Physical Layout

- **C1.1 Normalize OLTP schemas to 3NF/BCNF by default.** Store each fact in one place to guarantee write integrity. Denormalize only after measuring a real join bottleneck, and keep derived state synchronized via `STORED` generated columns, triggers, or transactional outbox pipelines, never ad-hoc dual writes.
- **C1.2 Vertically partition hot narrow columns from cold wide payloads.** PostgreSQL MVCC copies the entire 8 KB heap tuple on `UPDATE`. Splitting high-churn counters/timestamps (`last_seen_at`, `login_count`) or large cold blobs into 1:1 satellite tables (`user_id PRIMARY KEY REFERENCES users(id)`) preserves cache density and HOT updates.
- **C1.3 Order fixed-width columns descending by CPU alignment.** Align 8-byte (`bigint`, `timestamptz`, `double precision`), then 4-byte (`int`, `date`, `real`), then 2-byte (`smallint`), then 1-byte (`boolean`), then variable-length (`text`, `numeric`, `jsonb`) to eliminate dead tuple padding.
- **C1.4 Replace polymorphic associations and EAV with native FKs.** Never use `*_type` + `*_id` or Entity-Attribute-Value tables. Use:
  - **Exclusive Arc** (2-5 bounded parents): nullable FK columns + `CHECK (num_nonnulls(fk1, fk2) = 1)` + partial indexes (`WHERE fk1 IS NOT NULL`).
  - **Class Table Inheritance** (open-ended parents): manual supertype table referenced as PK=FK by subtypes (never PostgreSQL native `INHERITS`).
  - **Explicit Bridge Tables** for independent many-to-many links.

---

## 2. Primary Keys and Storage Locality

PostgreSQL stores tables and B-tree indexes in 8 KB pages. Key distribution determines leaf fill density, buffer cache hit rate, and post-checkpoint Full-Page Image (FPI) WAL volume.

| Strategy | Width | B-Tree Insert Pattern | Leaf Density | Relative WAL/Row | Best For |
|---|---|---|---|---|---|
| `BIGINT GENERATED ALWAYS AS IDENTITY` | 8 B | Rightmost append | ~90% | 1.00x | Default OLTP, high-write tables, narrow FKs (pair with public UUID if enumeration must be hidden) |
| `UUID` with `uuidv7()` (PG 18+) | 16 B | Rightmost append (48-bit ms prefix) | ~90% | ~1.26x | Distributed/client-generated IDs, offline-first, multi-region without split storms |
| `UUID` with `gen_random_uuid()` (v4) | 16 B | Random leaf walk | ~66-70% | 1.35x-2.3x+ | Unguessable public tokens only; avoid on >10M-row write-heavy PKs unless mandated by repo house rules |

- **C2.1 Never use `serial` or `bigserial`.** Use SQL-standard `BIGINT GENERATED ALWAYS AS IDENTITY` (PG 10+) for sequential keys.
- **C2.2 Prefer PG 18 native `uuidv7()` over UUIDv4** whenever UUID primary keys are chosen on write-heavy tables, avoiding 50/50 B-tree page splits and FPI WAL spikes.

---

## 3. Data Types: Text, Money, Temporal, Enums, JSONB

- **C3.1 Strings:** Use `text` (with `CHECK (char_length(col) <= n)` when a length bound matters). Avoid `char(n)` (blank-pads and breaks comparisons) and arbitrary `varchar(255)` (zero storage/speed advantage over `text`; painful to resize).
- **C3.2 Money:** Represent money with `BIGINT` minor units (`amount_minor` / `*_cents`) or exact `NUMERIC(p, s)` (e.g., `NUMERIC(19, 4)`), paired with an ISO 4217 `currency_code` (handling 0-decimal JPY, 2-decimal USD, 3-decimal BHD). Never use `real`, `double precision`, or PostgreSQL `money` (`lc_monetary` locale corruption and truncating integer division).
- **C3.3 Temporal data and intervals:**
  - Store past/present events and global instants in `timestamptz` (8-byte UTC instant). Never use `timestamp` without time zone for instants or `timetz`.
  - Store future local wall-clock schedules (DST-safe) as `timestamp` + IANA timezone string (`America/New_York`), resolving instants dynamically via `AT TIME ZONE`.
  - Query time intervals with half-open bounds `[start, end)` (`>= start AND < end`), never `BETWEEN`.
  - Enforce non-overlapping intervals with `EXCLUDE USING gist (entity_id WITH =, period WITH &&)` (`btree_gist`) on PG <= 17, or native PG 18 `PRIMARY KEY (id, valid_period WITHOUT OVERLAPS)` and `FOREIGN KEY (id, PERIOD p) REFERENCES ...`.
- **C3.4 Constrained value sets:**
  - Default to `TEXT` + named `CHECK (col IN (...))` for evolving single-table statuses (zero table rewrites via `NOT VALID` -> `VALIDATE` -> drop old).
  - Use a lookup table + FK when values carry metadata (labels, sort order, `is_active`) or span multiple tables.
  - Restrict `CREATE TYPE ... AS ENUM` to truly immutable closed domains (`DROP VALUE` does not exist; reordering requires an `ACCESS EXCLUSIVE` table rewrite).
- **C3.5 JSONB discipline:**
  - Keep core queried/joined/updated domain fields in typed columns. Restrict `JSONB` to sparse metadata or external payloads.
  - Switch high-read `JSONB` columns to LZ4 TOAST compression (`ALTER TABLE t ALTER COLUMN payload SET COMPRESSION lz4`).
  - Use PG 16 `IS JSON OBJECT` / `CHECK` shape guards, PG 17 `JSON_TABLE` for array shredding, and PG 18 `VIRTUAL` (default, zero storage) or `STORED` (indexable) generated columns for hot fields.

---

## 4. Integrity, Constraints, NULL Semantics, and Deletion

- **C4.1 Account for SQL 3-valued logic (`TRUE`, `FALSE`, `UNKNOWN`).** `WHERE` keeps only `TRUE`; `CHECK` rejects only `FALSE` (`UNKNOWN` passes unless `NOT NULL` is set).
  - Replace `NOT IN (subquery)` with `NOT EXISTS` so a single `NULL` cannot collapse results to 0 rows.
  - Use `IS [NOT] DISTINCT FROM` for nullable equality comparisons.
  - Use `UNIQUE NULLS NOT DISTINCT` (PG 15+) when at most one `NULL` is permitted per composite key.
- **C4.2 Booleans are `NOT NULL` with explicit defaults.** Avoid three-state (`true`/`false`/`NULL`) booleans; use positive names (`is_*`, `has_*`, `can_*`, `should_*`).
- **C4.3 Declare `ON DELETE` explicitly on every FK.** Choose `RESTRICT`, `CASCADE`, or `SET NULL` intentionally instead of relying on implicit `NO ACTION`.
- **C4.4 Prefer hard delete + `AFTER DELETE` JSONB archive table over `deleted_at`.** Soft deletes leak `WHERE deleted_at IS NULL` into every query, disable `ON DELETE CASCADE`, bloat indexes, and complicate GDPR erasure. When user-facing Trash/Undo requires soft delete, back every unique constraint with a partial unique index (`WHERE deleted_at IS NULL`).

---

## 5. Multi-Tenancy, RLS, Roles, and PII Security

- **C5.1 Default to Shared Schema (Pool) with `organization_id`.** Avoid Schema-per-Tenant past ~100-500 tenants (`pg_class`/`pg_attribute` catalog bloat, planner degradation, migration fan-out). Reserve Database-per-Tenant (Silo) for regulated/enterprise tiers.
- **C5.2 Enforce tenant isolation with composite foreign keys and tenant-leading indexes.** Add `UNIQUE (organization_id, id)` on parent tables and reference `FOREIGN KEY (organization_id, parent_id) REFERENCES parent (organization_id, id)` so cross-tenant linkage is impossible at the DB layer (also Citus-compatible). Lead tenant B-tree indexes and `UNIQUE` constraints with `organization_id`.
- **C5.3 Production-safe Row-Level Security (when adopted):**
  - Enable AND force RLS (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`).
  - Connect the app as a non-owner `NOBYPASSRLS` role (`app_role`), separate from `migration_role`.
  - Under PgBouncer transaction pooling, always set tenant context inside an explicit transaction with `SET LOCAL` or `set_config('app.current_organization_id', $1, true)` (never session `SET`).
  - Write fail-closed policies using `NULLIF(current_setting('app.current_organization_id', true), '')::uuid` and avoid non-`LEAKPROOF` functions that block index pushdown.
- **C5.4 Least-privilege role separation:** `REVOKE CREATE ON SCHEMA public FROM PUBLIC`. Split `migration_role` (DDL/owner), `app_role` (DML only, `NOSUPERUSER NOINHERIT NOBYPASSRLS`, pinned `search_path`), and `readonly_role` (`SELECT` only), wired via `ALTER DEFAULT PRIVILEGES`. Revoke `UPDATE`/`DELETE` on ledger and audit tables from `app_role`.
- **C5.5 PII and GDPR Article 17 compliance:** Classify Direct PII vs Operational/Financial data. Use KMS envelope encryption (AES-256-GCM with per-user/tenant DEKs + AAD binding `organization_id` and `record_id`) for crypto-shredding across backups/replicas, paired with tenant-salted HMAC-SHA256 blind indexes for exact search (nullified on erasure).

---

## 6. Access-Pattern Indexing and Pagination

- **C6.1 Order composite B-tree columns equality-first, range/sort-last.** Equality (`=`, `IN`) pins a contiguous B-tree slice; range (`<`, `>`, `BETWEEN`, `LIKE 'abc%'`) or `ORDER BY` comes last. Among pure equality columns, selectivity order does not change seek cost; order to maximize leftmost-prefix reuse across queries.
- **C6.2 Choose the right index type:**
  - **B-tree:** Default OLTP (`=`, ranges, `ORDER BY`, `UNIQUE`, `INCLUDE`).
  - **GIN (`jsonb_path_ops`):** Smaller/faster JSONB containment (`@>`, `@?`, `@@`); use `jsonb_ops` only if key-existence (`?`, `?|`, `?&`) is required. Use `gin_trgm_ops` for read-heavy substring `ILIKE '%x%'`.
  - **GiST:** Ranges (`tstzrange`), PostGIS, kNN, `EXCLUDE USING gist`, write-heavy trigrams.
  - **BRIN:** Multi-GB/TB append-only physically ordered tables (<1% of B-tree size; does not block HOT).
  - **Hash:** Pure `=` lookups on wide/high-cardinality keys (WAL-logged since PG 10; no `UNIQUE`/ranges/sort).
- **C6.3 Always index child-side FK columns.** Prevent O(parents * child_rows) sequential scans and lock escalation on parent `DELETE` or PK `UPDATE`.
- **C6.4 Use covering (`INCLUDE`) and partial indexes intentionally.** `INCLUDE` enables Index-Only Scans without bloating branch pages (requires healthy autovacuum so Visibility Map `all-visible` keeps `Heap Fetches` near 0). Partial indexes shrink footprint when query predicates mathematically imply the index `WHERE` clause.
- **C6.5 Audit and remove duplicate or leftmost-prefix redundant indexes.** Every unused index adds write amplification, WAL, and autovacuum cost. Drop with `DROP INDEX CONCURRENTLY`.
- **C6.6 Use keyset (seek) pagination over `LIMIT/OFFSET`.** Filter with row-value comparisons (`WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 20`) backed by a matching composite index for O(1) deep paging and zero concurrent write drift.

---

## 7. MVCC, HOT Updates, TOAST, and Autovacuum

- **C7.1 Protect HOT (Heap-Only Tuple) updates.** HOT skips all index writes by chaining the new tuple on the same 8 KB page when: (a) zero indexed columns change (BRIN exempt) and (b) free space exists on the page. Never index high-churn mutable columns unnecessarily, avoid updating unchanged indexed columns, and tune `fillfactor` (`80`-`90`) on update-heavy tables (rewriting via `pg_repack` to apply).
- **C7.2 Respect the ~2 KB `TOAST_TUPLE_THRESHOLD`.** Never run `SELECT *` on tables with TOASTed `jsonb`/`text` columns (avoids hidden out-of-line I/O). Use `SET STORAGE EXTERNAL` on already-compressed payloads (images, gzip, ciphertexts).
- **C7.3 Guard autovacuum and the global `xmin` horizon.** Prevent `idle in transaction` sessions, long-running transactions, and abandoned replication slots from pinning `xmin` (which blocks dead-tuple reclamation and XID freezing). Tune per-table `autovacuum_vacuum_scale_factor` (`0.02`) and `autovacuum_analyze_scale_factor` (`0.01`) on high-churn tables, and alert on `age(datfrozenxid)` / `age(relfrozenxid)`.

---

## 8. Zero-Downtime Schema Evolution and Locks

- **C8.1 Always set a short `lock_timeout` (`1s`-`2s`) with retries on lock-acquiring DDL.** Prevents FIFO lock queue amplification where a waiting `ACCESS EXCLUSIVE` blocks all subsequent `SELECT`/`INSERT`/`UPDATE`/`DELETE` behind a slow reader. Keep transactions single-statement and brief. Raise `statement_timeout` only for non-blocking `SHARE UPDATE EXCLUSIVE` operations (`CONCURRENTLY`, `VALIDATE CONSTRAINT`), then reset.
- **C8.2 Use non-blocking DDL recipes on populated tables:**
  - **Indexes:** `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `REINDEX INDEX CONCURRENTLY` outside transactions (`transaction = false`). Check `pg_index.indisvalid = false` after failures.
  - **Foreign keys:** Index FK concurrently -> `ADD CONSTRAINT ... FOREIGN KEY ... NOT VALID` (brief `SHARE ROW EXCLUSIVE` on both child and parent) -> separate `VALIDATE CONSTRAINT` (`SHARE UPDATE EXCLUSIVE` on child, `ROW SHARE` on parent).
  - **`NOT NULL`:** On PG 12-17: `ADD CONSTRAINT ... CHECK (col IS NOT NULL) NOT VALID` -> `VALIDATE` -> `SET NOT NULL` -> separate `DROP CONSTRAINT` (never combine `SET NOT NULL` and `DROP CONSTRAINT` in one statement). On PG 18+: native `ADD CONSTRAINT ... NOT NULL col NOT VALID` -> `VALIDATE CONSTRAINT`.
  - **`UNIQUE`:** `CREATE UNIQUE INDEX CONCURRENTLY` -> `ALTER TABLE ... ADD CONSTRAINT ... UNIQUE USING INDEX`.
- **C8.3 Avoid full table rewrites under `ACCESS EXCLUSIVE`.** Constant/non-volatile defaults are metadata-only (PG 11+ `attmissingval`), whereas volatile defaults (`gen_random_uuid()`, `random()`, `clock_timestamp()`) rewrite the full table. Only binary-coercible type widenings (`varchar(n)` -> `varchar(m>=n)`/`text`, `numeric` widen, `timestamp` <-> `timestamptz` in UTC without `USING`) skip heap rewrites (indexes still rebuild). For `int` -> `bigint`, narrowing, or volatile defaults, use Expand-and-Contract.
- **C8.4 Use Expand-and-Contract across rolling deploys.** Never rename or drop a column/table while old app instances and ORM column caches still reference it. Expand -> dual-write + out-of-band backfill -> switch reads -> drop old in a later deploy.
- **C8.5 Enum evolution:** Commit `ALTER TYPE ... ADD VALUE` in its own transaction before referencing the new value.
- **C8.6 Never mix DDL and bulk DML.** Run backfills out-of-band in small, idempotent, keyset-paginated, throttled batches using `FOR UPDATE SKIP LOCKED`.

---

## 9. Concurrency, Financial Ledgers, and Idempotency

- **C9.1 Immutable append-only double-entry ledgers.** Never mutate balances in place as the sole source of truth. Correct mistakes with reversing entries (`reverses_entry_id`) and revoke `UPDATE`/`DELETE` from `app_role`. Snapshot point-in-time prices, tax rates, and addresses on issued documents.
- **C9.2 Atomic upserts and idempotency keys.** Use `INSERT ... ON CONFLICT (...) DO NOTHING / DO UPDATE ... WHERE target.col IS DISTINCT FROM EXCLUDED.col` (preventing no-op MVCC bloat). For payment/external-effect APIs, enforce `UNIQUE (organization_id, idempotency_key)` with canonical `params_hash` validation and cached response replay.
- **C9.3 Optimistic locking and transactional outbox queues.** Use a `version` column (`WHERE id = $1 AND version = $2`) for low-contention UI edits. For background workers and dual-write safety, write domain state + outbox row in one ACID transaction, claim with `SELECT ... FOR UPDATE SKIP LOCKED`, commit immediately before external I/O, and run a stale-lease janitor with idempotent consumers.
- **C9.4 Deadlock prevention:** Always lock multiple rows in deterministic `ORDER BY id ASC` order, use `FOR NO KEY UPDATE` on non-key mutations, and never hold open DB transactions across external HTTP/RPC calls.

---

## 10. Declarative Partitioning and Observability

- **C10.1 Partition selectively, never prematurely.** Use declarative RANGE partitioning for time-based retention drops (`ALTER TABLE ... DETACH PARTITION ... CONCURRENTLY` outside a transaction, no `DEFAULT` partition, then `DROP TABLE`) or tables >50-100 GB whose active index working set exceeds RAM. Never partition small tables (<50 GB) or create unbounded per-tenant partitions. Always include partition key columns in `PRIMARY KEY` and `UNIQUE` constraints.
- **C10.2 Diagnose queries with `EXPLAIN (ANALYZE, BUFFERS)`.** Inspect estimated vs actual rows (fix with `ANALYZE`, `SET STATISTICS`, or `CREATE STATISTICS` for correlated columns), multiply inner node costs by `loops`, check `shared hit`/`shared read`/`temp written` (disk spills), and check `Heap Fetches` on Index-Only Scans. Enable `log_lock_waits = on` and inspect `pg_stat_activity` + `pg_blocking_pids(pid)` during lock contention.
