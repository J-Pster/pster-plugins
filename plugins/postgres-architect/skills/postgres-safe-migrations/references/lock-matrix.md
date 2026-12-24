# PostgreSQL DDL Lock Matrix & Safe Zero-Downtime SQL Recipes

## Table of Contents
1. [Complete DDL Lock & Safety Matrix (PostgreSQL 11-18)](#1-complete-ddl-lock--safety-matrix-postgresql-11-18)
2. [8-Mode Table-Level Lock Conflict Matrix & Diagnostics](#2-8-mode-table-level-lock-conflict-matrix--diagnostics)
3. [Safe SQL Recipes](#3-safe-sql-recipes)
   - [3.1 lock_timeout + Retry Loop](#31-lock_timeout--retry-loop)
   - [3.2 Foreign Keys (NOT VALID -> VALIDATE)](#32-foreign-keys-not-valid---validate)
   - [3.3 Staged NOT NULL (PG12-17 and PG18+)](#33-staged-not-null-pg12-17-and-pg18)
   - [3.4 UNIQUE Constraints (CONCURRENTLY -> USING INDEX)](#34-unique-constraints-concurrently---using-index)
   - [3.5 INVALID Index Detection & Recovery](#35-invalid-index-detection--recovery)
   - [3.6 Column Defaults (Constant vs. Volatile)](#36-column-defaults-constant-vs-volatile)
   - [3.7 ALTER COLUMN TYPE (Binary-Coercible vs. Full Rewrite)](#37-alter-column-type-binary-coercible-vs-full-rewrite)
   - [3.8 Enum Evolution (ALTER TYPE ... ADD VALUE)](#38-enum-evolution-alter-type--add-value)
   - [3.9 Batched Keyset Backfill Loop](#39-batched-keyset-backfill-loop)
4. [Sources](#4-sources)

---

## 1. Complete DDL Lock & Safety Matrix (PostgreSQL 11-18)

| DDL Operation | Lock Acquired | Blocks Reads? | Blocks Writes? | Table Rewrite? | Safe Zero-Downtime Alternative |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `ADD COLUMN col type` (nullable, no default) | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No (metadata-only) | Safe with `lock_timeout` + retry |
| `ADD COLUMN col type DEFAULT <const>` (PG11+) | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No (`attmissingval`) | Safe with `lock_timeout` + retry |
| `ADD COLUMN col type DEFAULT <volatile>` (`gen_random_uuid()`, `random()`, `clock_timestamp()`, `nextval()`) | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | **Full table + index rewrite** | Add nullable -> `SET DEFAULT` -> batched backfill -> safe `NOT NULL` |
| `ALTER COLUMN col SET DEFAULT <expr>` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No (new rows only) | Safe with `lock_timeout` + retry |
| `DROP COLUMN col` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No (sets `attisdropped`) | Expand-and-Contract: remove from app/ORM cache first, drain old pods, then drop with `lock_timeout` |
| `RENAME COLUMN` / `RENAME TABLE` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No | **Unsafe under rolling deploy.** Use Expand-and-Contract (new col -> dual-write -> backfill -> cutover -> drop old) |
| `CREATE INDEX` | `SHARE` (long) | No | **YES** | No (full scan + build) | `CREATE INDEX CONCURRENTLY` outside transaction |
| `CREATE INDEX CONCURRENTLY` | `SHARE UPDATE EXCLUSIVE` | No | No | No (2 scans + 2 snapshot waits) | Run outside `BEGIN..COMMIT`; check/clean `INVALID` indexes on failure |
| `DROP INDEX` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No | `DROP INDEX CONCURRENTLY` outside transaction |
| `DROP INDEX CONCURRENTLY` | `SHARE UPDATE EXCLUSIVE` | No | No | No (snapshot wait) | Run outside `BEGIN..COMMIT`; cannot drop constraint-backed index directly |
| `REINDEX INDEX CONCURRENTLY` (PG12+) | `SHARE UPDATE EXCLUSIVE` | No | No | Rebuilds & swaps index | Run outside `BEGIN..COMMIT`; also recovers `INVALID` indexes |
| `ADD CONSTRAINT ... FOREIGN KEY` (plain) | `SHARE ROW EXCLUSIVE` on **child AND parent** (long) | No | **YES (both tables)** | No (full child scan) | Index FK concurrently -> `ADD ... FOREIGN KEY ... NOT VALID` -> `VALIDATE CONSTRAINT` |
| `ADD CONSTRAINT ... FOREIGN KEY ... NOT VALID` | `SHARE ROW EXCLUSIVE` on **child AND parent** (ms) | No | Brief (both tables) | No (metadata-only) | Safe with `lock_timeout` + retry; follow with `VALIDATE CONSTRAINT` |
| `VALIDATE CONSTRAINT` (FK) | `SHARE UPDATE EXCLUSIVE` (child) + `ROW SHARE` (parent) | No | No | No (full child scan) | Safe online in a separate transaction after `NOT VALID` |
| `ADD CONSTRAINT ... CHECK (...)` (plain) | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | No (full scan) | `ADD CONSTRAINT ... CHECK (...) NOT VALID` -> `VALIDATE CONSTRAINT` |
| `ADD CONSTRAINT ... CHECK (...) NOT VALID` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No | Safe with `lock_timeout` + retry |
| `VALIDATE CONSTRAINT` (CHECK / PG18 NOT NULL) | `SHARE UPDATE EXCLUSIVE` | No | No | No (full scan) | Safe online; does not block reads or writes |
| `ALTER COLUMN col SET NOT NULL` (direct, PG < 18) | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | No (full scan) | PG12-17: `CHECK (col IS NOT NULL) NOT VALID` -> `VALIDATE` -> `SET NOT NULL` -> `DROP CHECK` (separate stmts). PG18+: `NOT NULL col NOT VALID` -> `VALIDATE` |
| `ADD CONSTRAINT ... UNIQUE` (plain) | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | No (full scan + index build) | `CREATE UNIQUE INDEX CONCURRENTLY` -> `ADD CONSTRAINT ... UNIQUE USING INDEX` |
| `ADD CONSTRAINT ... UNIQUE USING INDEX` | `ACCESS EXCLUSIVE` (ms) | Brief | Brief | No (attaches index) | Safe with `lock_timeout` + retry; cannot attach partial/expression indexes |
| `ALTER COLUMN TYPE` (binary-coercible: `varchar` widen, `varchar->text`, `numeric` widen, `timestamp<->timestamptz` in UTC on PG12+ w/o `USING`) | `ACCESS EXCLUSIVE` (ms to moderate) | Brief-Mod | Brief-Mod | No heap rewrite (**indexes still rebuild**) | Safe on unindexed columns with `lock_timeout`; watch index rebuild time on large tables |
| `ALTER COLUMN TYPE` (non-coercible: `int->bigint`, narrowing `varchar`/`numeric`, `text->uuid`, `json->jsonb`) | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | **Full table + index rewrite** | Expand-and-Contract (new col -> dual-write -> backfill -> concurrent indexes -> cutover -> drop old) |
| `ALTER TYPE ... ADD VALUE` | `EXCLUSIVE` on `pg_enum` | No | No | No | PG11: outside tx only. PG12+: allowed in tx, but **must commit before using new value** |
| `ALTER TYPE ... DROP VALUE` | Unsupported | N/A | N/A | N/A | Expand-and-Contract with new type/col, or migrate to `TEXT` + lookup/validation |
| `TRUNCATE` / `VACUUM FULL` / `CLUSTER` | `ACCESS EXCLUSIVE` (long) | **YES** | **YES** | **Full rewrite / truncate** | Never on live production tables; use `pg_repack` instead of `VACUUM FULL` / `CLUSTER` |

---

## 2. 8-Mode Table-Level Lock Conflict Matrix & Diagnostics

All table locks acquired in a transaction are held until `COMMIT` or `ROLLBACK`. `X` = conflict.

| Held \ Requested | AS (`SELECT`) | RS (`FOR UPDATE`) | RE (`DML`) | SUE (`VACUUM`/`CIC`/`VALIDATE`) | S (`CREATE INDEX`) | SRE (`ADD FK`/`TRIGGER`) | E (`LOCK EXCL`) | AE (`ALTER`/`DROP`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **ACCESS SHARE (AS)** | | | | | | | | **X** |
| **ROW SHARE (RS)** | | | | | | | **X** | **X** |
| **ROW EXCLUSIVE (RE)** | | | | | **X** | **X** | **X** | **X** |
| **SHARE UPDATE EXCLUSIVE (SUE)** | | | | **X** | **X** | **X** | **X** | **X** |
| **SHARE (S)** | | | **X** | **X** | | **X** | **X** | **X** |
| **SHARE ROW EXCLUSIVE (SRE)** | | | **X** | **X** | **X** | **X** | **X** | **X** |
| **EXCLUSIVE (E)** | | **X** | **X** | **X** | **X** | **X** | **X** | **X** |
| **ACCESS EXCLUSIVE (AE)** | **X** | **X** | **X** | **X** | **X** | **X** | **X** | **X** |

**Live contention diagnostics:**
- Enable `log_lock_waits = on` in Postgres config (logs waits exceeding `deadlock_timeout`, default `1s`).
- Inspect active blockers:
```sql
SELECT
  a.pid,
  a.state,
  a.wait_event_type,
  a.wait_event,
  pg_blocking_pids(a.pid) AS blocked_by,
  now() - a.query_start AS duration,
  left(a.query, 120) AS query
FROM pg_stat_activity a
WHERE a.wait_event_type = 'Lock';
```

---

## 3. Safe SQL Recipes

### 3.1 `lock_timeout` + Retry Loop

```sql
-- Wrap each lock-acquiring DDL statement in its own short transaction:
BEGIN;
SET LOCAL lock_timeout = '2s';       -- Fail fast instead of queuing app traffic
SET LOCAL statement_timeout = '10s'; -- Upper bound on execution
ALTER TABLE orders ADD COLUMN notes text;
COMMIT;
```

**Retry loop guidelines (application / migration wrapper):**
- Catch `SQLSTATE 55P03` (`lock_not_available`).
- Roll back immediately so any held locks release, sleep with jitter (e.g., `2s`, `5s`, `10s`), and retry up to 5-10 times.
- Never bundle unrelated DDL or slow queries into the same transaction as a lock-acquiring statement.
- For `SHARE UPDATE EXCLUSIVE` operations (`CREATE/DROP/REINDEX INDEX CONCURRENTLY`, `VALIDATE CONSTRAINT`), set `statement_timeout = 0` (or `'30min'`) for that statement only, then reset it.

### 3.2 Foreign Keys (`NOT VALID` -> `VALIDATE`)

```sql
-- Step 1: Index the FK column first (OUTSIDE transaction; prevents child seq-scans on parent DELETE)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_customer_id
  ON orders (customer_id);

-- Step 2: Add FK as NOT VALID (brief SHARE ROW EXCLUSIVE on child AND parent; enforces new writes)
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE orders
  ADD CONSTRAINT "FK_orders_customer_id"
  FOREIGN KEY (customer_id) REFERENCES customers (id)
  ON DELETE RESTRICT
  NOT VALID;
COMMIT;

-- Step 3: Validate existing rows online (SHARE UPDATE EXCLUSIVE on child, ROW SHARE on parent)
SET statement_timeout = 0;
ALTER TABLE orders VALIDATE CONSTRAINT "FK_orders_customer_id";
RESET statement_timeout;
```

### 3.3 Staged `NOT NULL` (PG12-17 and PG18+)

**PostgreSQL 12-17 (validated CHECK shortcut):**
```sql
-- Step 1: Brief ACCESS EXCLUSIVE; blocks new NULLs immediately
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE users
  ADD CONSTRAINT chk_users_email_not_null CHECK (email IS NOT NULL) NOT VALID;
COMMIT;

-- Step 2: Online scan under SHARE UPDATE EXCLUSIVE (no read/write blocking)
SET statement_timeout = 0;
ALTER TABLE users VALIDATE CONSTRAINT chk_users_email_not_null;
RESET statement_timeout;

-- Step 3: Instant metadata-only SET NOT NULL (PG12+ skips scan using validated CHECK)
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE users ALTER COLUMN email SET NOT NULL;
COMMIT;

-- Step 4: Drop temporary CHECK in a SEPARATE statement
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE users DROP CONSTRAINT chk_users_email_not_null;
COMMIT;
```
> **Warning:** Never combine Step 3 and Step 4 (`ALTER TABLE users ALTER COLUMN email SET NOT NULL, DROP CONSTRAINT chk_users_email_not_null;`). Postgres evaluates `DROP CONSTRAINT` before `SET NOT NULL`, destroying the optimization and triggering a full blocking scan. (Note: if your repo bans `CHECK` constraints in entities, remove the temporary constraint in Step 4 so none remains in the schema.)

**PostgreSQL 18+ (native `NOT NULL NOT VALID`):**
```sql
-- Step 1: Brief ACCESS EXCLUSIVE; blocks new NULLs immediately
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE users ADD CONSTRAINT nn_users_email NOT NULL email NOT VALID;
COMMIT;

-- Step 2: Online scan under SHARE UPDATE EXCLUSIVE
SET statement_timeout = 0;
ALTER TABLE users VALIDATE CONSTRAINT nn_users_email;
RESET statement_timeout;
```

### 3.4 `UNIQUE` Constraints (`CONCURRENTLY` -> `USING INDEX`)

```sql
-- Step 1: Build unique index online (OUTSIDE transaction)
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_users_email
  ON users (email);

-- Step 2: Attach existing index as a constraint (brief ACCESS EXCLUSIVE, metadata-only)
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE users
  ADD CONSTRAINT uq_users_email UNIQUE USING INDEX uq_users_email;
COMMIT;
```
**Caveats:**
- Partial indexes (`WHERE deleted_at IS NULL`) and expression indexes (`lower(email)`) cannot be attached via `USING INDEX`. Keep them as standalone `UNIQUE INDEX`es (they enforce uniqueness and work with `INSERT ... ON CONFLICT (col) WHERE ...`, though they cannot be FK targets or used with `ON CONFLICT ON CONSTRAINT`).
- `DEFERRABLE` unique constraints are incompatible with `INSERT ... ON CONFLICT`.

### 3.5 `INVALID` Index Detection & Recovery

If `CREATE INDEX CONCURRENTLY` fails midway (deadlock, duplicate key, timeout), Postgres leaves an `INVALID` index (`pg_index.indisvalid = false`). The planner ignores it, but every `INSERT`/`UPDATE`/`DELETE` still pays write overhead to maintain it.

```sql
-- Detect INVALID indexes:
SELECT n.nspname AS schema_name, c.relname AS index_name, t.relname AS table_name
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_class t ON t.oid = i.indrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE NOT i.indisvalid;

-- Option A (recommended): drop and rebuild after fixing root cause (outside tx)
DROP INDEX CONCURRENTLY IF EXISTS idx_orders_customer_id;
CREATE INDEX CONCURRENTLY idx_orders_customer_id ON orders (customer_id);

-- Option B (PG12+): rebuild in place under SHARE UPDATE EXCLUSIVE (outside tx)
REINDEX INDEX CONCURRENTLY idx_orders_customer_id;
```

### 3.6 Column Defaults (Constant vs. Volatile)

- **Constant / non-volatile defaults (PG11+):** `DEFAULT 0`, `DEFAULT false`, `DEFAULT 'active'` are stored in `pg_attribute.attmissingval` with no table rewrite.
- **Volatile defaults:** `gen_random_uuid()`, `random()`, `clock_timestamp()`, `nextval()` force a **full table + index rewrite under `ACCESS EXCLUSIVE`**.

```sql
-- Safe recipe for volatile defaults:
-- 1. Add nullable column with NO default (metadata-only)
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE orders ADD COLUMN public_token uuid;
COMMIT;

-- 2. Set default for future inserts (metadata-only)
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE orders ALTER COLUMN public_token SET DEFAULT gen_random_uuid();
COMMIT;

-- 3. Backfill existing rows out-of-band in throttled batches (Recipe 3.9)
-- 4. Add NOT NULL via Recipe 3.3
```

### 3.7 `ALTER COLUMN TYPE` (Binary-Coercible vs. Full Rewrite)

| Type Change | Heap Rewrite? | Notes |
| :--- | :---: | :--- |
| `varchar(n)` -> `varchar(m)` (`m >= n`) | No | Metadata-only (`atttypmod`) |
| `varchar(n)` -> `text` (or `text` -> unconstrained `varchar`) | No | Binary-coercible; prefer `text` |
| `numeric(p, s)` -> `numeric(p2, s)` (`p2 >= p`, same scale) or `numeric` | No | Metadata-only |
| `varbit(n)` -> `varbit(m)` (`m >= n`) or `varbit` | No | Metadata-only |
| `timestamp` <-> `timestamptz` (PG12+, `SET timezone = 'UTC'`, **no `USING`**) | No | Adding `USING` disables the shortcut and forces a rewrite |
| `varchar(100)` -> `varchar(50)` (narrowing) | **YES** | Full rewrite under `ACCESS EXCLUSIVE` |
| `numeric` narrowing or scale change | **YES** | Full rewrite under `ACCESS EXCLUSIVE` |
| `int` / `integer` -> `bigint` | **YES** | Full rewrite under `ACCESS EXCLUSIVE`; use Expand-and-Contract |
| `text` -> `uuid`, `json` -> `jsonb`, `real` -> `double precision` | **YES** | Full rewrite under `ACCESS EXCLUSIVE` |

**Hidden caveats even when heap rewrite is skipped:**
1. Any index, PK, or constraint referencing the altered column still rebuilds while holding `ACCESS EXCLUSIVE`.
2. Dependent views block `ALTER COLUMN TYPE` until dropped and recreated.

### 3.8 Enum Evolution (`ALTER TYPE ... ADD VALUE`)

```sql
-- Must commit in its own transaction before any statement references 'archived'
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';
```
- PG11: cannot run inside a transaction block at all.
- PG12+: allowed inside a transaction, but referencing the new value before `COMMIT` raises `ERROR: unsafe use of new value "archived" of enum type order_status`.
- `ALTER TYPE ... DROP VALUE` does not exist because enum OIDs are stored directly in heap tuples and indexes. For status sets that frequently add/remove values, prefer `text` with app validation or a lookup table.

### 3.9 Batched Keyset Backfill Loop

Run out-of-band (never inside a DDL migration). Commit each batch separately and sleep `50ms`-`500ms` between batches:

```sql
-- Idempotent keyset-paginated batch (no OFFSET, skips locked live rows)
WITH batch AS (
  SELECT id
  FROM orders
  WHERE id > $1 AND id <= $2
    AND new_col IS NULL
  ORDER BY id
  FOR UPDATE SKIP LOCKED
)
UPDATE orders o
SET new_col = o.old_col
FROM batch b
WHERE o.id = b.id;
```
- Choose batch sizes of `1,000`-`10,000` rows based on row width and index count.
- Pause or slow down if replication lag or WAL generation spikes.
- Small committed batches let autovacuum reclaim dead tuples continuously instead of bloating the table.

---

## 4. Sources
- PostgreSQL Official Docs: Explicit Locking (`https://www.postgresql.org/docs/current/explicit-locking.html`)
- PostgreSQL Official Docs: `ALTER TABLE` (`https://www.postgresql.org/docs/current/sql-altertable.html`)
- PostgreSQL Official Docs: `CREATE INDEX` (`https://www.postgresql.org/docs/current/sql-createindex.html`)
- PostgreSQL Official Docs: `ALTER TYPE` (`https://www.postgresql.org/docs/current/sql-altertype.html`)
- `ankane/strong_migrations` (`https://github.com/ankane/strong_migrations`)
- Squawk PostgreSQL Migration Linter Rules (`https://squawkhq.com/docs/rules`)
- GitLab Database Development & Zero-Downtime Guidelines (`https://docs.gitlab.com/development/database/avoiding_downtime_in_migrations.html`)
- GoCardless: Zero-Downtime Postgres Migrations (`https://gocardless.com/blog/zero-downtime-postgres-migrations-the-hard-parts/`)
