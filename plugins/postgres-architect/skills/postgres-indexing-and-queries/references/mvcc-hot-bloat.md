# PostgreSQL MVCC, HOT Updates, TOAST, Autovacuum, and Connection Pooling Reference

> **Repo House-Rules Precedence:** Universal PostgreSQL doctrine applies by default. Any DDL change (such as vertical table splits, `fillfactor` changes, or storage parameter migrations) must follow the target repository's governance rules first (e.g., BidChex RULE 0 owner approval via `AskUserQuestion (or ask in plain text in harnesses without it)` and TypeORM-only migrations).

---

## 1. MVCC Tuple Lifecycle and Write Amplification

PostgreSQL implements Multi-Version Concurrency Control (MVCC) without an undo log:
- **`INSERT`** writes a new tuple with `xmin = current_xid`.
- **`DELETE`** stamps `xmax = current_xid` on the existing tuple (leaving it on disk until `VACUUM`).
- **`UPDATE`** is a logical `DELETE` + `INSERT`: it stamps `xmax` on the old tuple, writes a **full new copy of the entire row**, and links `old.t_ctid -> new.ctid`.
- **Index write amplification:** Without HOT, every `UPDATE` must also insert new index entries into **every index** on the table, multiplying B-tree page locks, WAL volume, and autovacuum cleanup work.
- **Per-table auxiliary maps:**
  - **Free Space Map (`_fsm`):** Tracks free bytes per 8 KB heap page for inserts.
  - **Visibility Map (`_vm`):** Tracks 2 bits per 8 KB page (`all-visible` for Index-Only Scans; `all-frozen` to skip pages during anti-wraparound vacuum). Any write to a page clears both bits until `VACUUM` runs.

---

## 2. HOT (Heap-Only Tuple) Updates

A **HOT update** places the new tuple version on the **same 8 KB heap page** and chains `t_ctid` locally inside the page, completely bypassing all index updates. Dead HOT tuples can also be pruned opportunistically on subsequent page reads (micro-vacuum) without waiting for autovacuum.

### Two Strict Prerequisites for HOT
1. **Zero indexed columns are modified.**
   - `BRIN` indexes are the sole exception (BRIN summarizes block ranges, not individual tuple pointers).
   - Indexing frequently mutated columns (`status`, `updated_at`, `last_seen_at`, `retry_count`, `login_count`) kills HOT updates and forces writes to **every** index on the table.
   - Sending unchanged indexed columns in ORM `UPDATE` statements can still break HOT depending on executor paths or triggers; update only changed columns.
2. **Sufficient free space exists on the same 8 KB heap page** to fit the new tuple version.

```sql
-- DON'T: ORM full-row update touching unchanged indexed columns (email, organization_id)
UPDATE users
SET email = $1, organization_id = $2, last_seen_at = NOW(), login_count = login_count + 1
WHERE id = $3;

-- DO: narrow update touching only non-indexed mutable columns
UPDATE user_activity
SET last_seen_at = NOW(), login_count = login_count + 1
WHERE user_id = $1;
```

### Monitor HOT Effectiveness
```sql
SELECT
  schemaname,
  relname AS table_name,
  n_tup_upd,
  n_tup_hot_upd,
  ROUND(100.0 * n_tup_hot_upd / NULLIF(n_tup_upd, 0), 2) AS hot_pct
FROM pg_stat_user_tables
WHERE n_tup_upd > 1000
ORDER BY n_tup_upd DESC;
```
If an update-heavy table has `hot_pct < 50%`, inspect which updated columns are indexed and check page `fillfactor`.

---

## 3. `fillfactor` Tuning for Hot-Update Tables

By default, `fillfactor = 100`: `INSERT` packs 8 KB pages completely full, leaving zero headroom for same-page HOT updates until `VACUUM` frees dead tuples.

| Table Workload Profile | Recommended `fillfactor` | Action |
| :--- | :--- | :--- |
| Append-only / read-heavy (audit logs, events, immutable ledger) | `100` (default) | Maximize tuple density per 8 KB page for scan/cache efficiency. |
| Moderate updates to non-indexed columns | `85` to `90` | Reserve 10-15% free space per page for HOT chains. |
| Heavy updates to hot columns (`counters`, `heartbeats`, `status`) | `70` to `80` + vertical split | Move mutable columns to a narrow side table with minimal/no secondary indexes. |

```sql
-- Setting fillfactor affects ONLY future inserts/splits; rewrite existing pages to materialize headroom
ALTER TABLE user_activity SET (fillfactor = 80);

-- Online rewrite without long ACCESS EXCLUSIVE lock (preferred in production):
-- pg_repack --table=public.user_activity <dbname>
-- Offline maintenance window only (blocks all reads and writes):
-- VACUUM FULL user_activity;
```

---

## 4. Vertical Splitting of Wide Tables

Updating a single 8-byte `last_seen_at` or `counter` column on a 35-column table forces PostgreSQL to write a full 35-column MVCC tuple copy on every update, inflating WAL and heap bloat.

**Split rule:** When a table exceeds ~25 columns or mixes mostly static attributes (profile, settings, metadata) with high-churn mutable state (heartbeats, counters, sync cursors, progress), split the mutable columns into a 1:1 side table.

```sql
-- DON'T: wide table mixing static profile data with per-request heartbeat updates
-- users (id, organization_id, email, first_name, ..., 30+ cols, last_seen_at, login_count)

-- DO: narrow side table with 1:1 PK=FK, no secondary indexes on hot columns, fillfactor = 80
CREATE TABLE user_activity (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL,
  login_count bigint NOT NULL DEFAULT 0
) WITH (fillfactor = 80);
```

---

## 5. TOAST (The Oversized-Attribute Storage Technique)

PostgreSQL uses fixed 8 KB pages and tuples cannot span pages.

- **`TOAST_TUPLE_THRESHOLD` (~2 KB / 2,032 bytes):** When a tuple exceeds ~2 KB, PostgreSQL compresses (`pglz` or `lz4`) and/or moves the largest `varlena` columns (`jsonb`, `text`, `bytea`, arrays) out-of-line into a hidden TOAST table until the main tuple fits under `TOAST_TUPLE_TARGET` (default ~2 KB).
- The main heap tuple stores an **18-byte TOAST pointer** for each out-of-line value.

### `SET STORAGE` Decision Matrix

| Mode | Compression | Out-of-Line TOAST | Use When |
| :--- | :--- | :--- | :--- |
| **`EXTENDED`** (default) | Yes (`pglz`/`lz4`) | Yes (if tuple > ~2 KB) | General `text`, `jsonb`, `bytea`. |
| **`MAIN`** | Yes | Last resort only (if tuple exceeds 8 KB page) | Medium compressible columns read frequently inline to avoid TOAST lookups. |
| **`EXTERNAL`** | No | Yes | Pre-compressed or encrypted payloads (JPEG, gzip, ciphertext) to skip wasted CPU and enable fast `substr()` slicing. |
| **`PLAIN`** | No | No | Fixed-width types only (`int`, `bigint`, `uuid`, `timestamptz`). |

### TOAST Performance Traps and Fixes
- **Avoid `SELECT *`:** Projecting unused TOASTed `jsonb`/`text` columns forces secondary TOAST table lookups ("implicit join" I/O) on every row. Always list explicit columns.
- **Avoid mutating single keys inside large TOASTed `jsonb`:** Updating one field inside a 50 KB `jsonb` rewrites the TOAST chunks under MVCC, causing rapid TOAST table bloat and WAL spikes. Promote frequently mutated keys to regular columns or a side table.
- **Skip compression on already-compressed/encrypted blobs:**
```sql
ALTER TABLE document_blobs ALTER COLUMN raw_ciphertext SET STORAGE EXTERNAL;
```
- **Keep medium documents inline when always read together:**
```sql
ALTER TABLE webhook_events SET (toast_tuple_target = 4096);
```

---

## 6. Autovacuum Tuning and XID Wraparound

Autovacuum triggers on a table when:
`dead_tuples > autovacuum_vacuum_threshold + autovacuum_vacuum_scale_factor * reltuples`

With defaults (`threshold = 50`, `scale_factor = 0.20`), a 10M-row table accumulates **2,000,050 dead tuples** before autovacuum even starts. That causes massive bloat, stale Visibility Maps (breaking Index-Only Scans), and sudden I/O storms.

### Per-Table Tuning for High-Churn Tables
```sql
ALTER TABLE high_churn_table SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.01,
  autovacuum_vacuum_cost_limit = 1000
);
```

### `xmin` Horizon Blockers (Silent Autovacuum Killers)
No autovacuum tuning can reclaim dead tuples newer than the oldest active snapshot. Four blockers pin the global `xmin` horizon:
1. Long-running transactions (analytics queries on primary, unbatched migrations).
2. `idle in transaction` sessions (app bug forgetting to `COMMIT`/`ROLLBACK`).
3. Abandoned prepared transactions (`pg_prepared_xacts`).
4. Inactive or lagging logical/physical replication slots (`pg_replication_slots`).

Enforce a guard at the role/database level:
```sql
ALTER ROLE app_dml SET idle_in_transaction_session_timeout = '30s';
```

### XID Wraparound Protection
PostgreSQL uses 32-bit transaction IDs (~2B usable horizon). Anti-wraparound vacuum triggers at `autovacuum_freeze_max_age` (default 200M XIDs) and ignores normal throttling; reaching ~2B XIDs forces an emergency read-only shutdown.

```sql
-- Alerting thresholds: warning > 500M, critical > 1B
SELECT
  datname,
  age(datfrozenxid) AS xid_age,
  ROUND(100.0 * age(datfrozenxid) / 2147483647.0, 2) AS pct_to_wraparound
FROM pg_database
ORDER BY age(datfrozenxid) DESC;
```

---

## 7. PgBouncer / RDS Proxy Transaction Pooling Rules

Direct application connections consume per-backend RAM, inflate `ProcArray` snapshot overhead, and increase lock/XID contention. Run OLTP workloads behind **transaction-mode** pooling (PgBouncer `pool_mode = transaction` or AWS RDS Proxy).

### Transaction-Pooling Compatibility Checklist

| Feature | Safe in Transaction Pooling? | Safe Alternative |
| :--- | :--- | :--- |
| Session `SET var = val` | **No** (leaks to next client or gets reset) | `SET LOCAL var = val` inside an explicit `BEGIN ... COMMIT` block. |
| Session advisory locks (`pg_advisory_lock`) | **No** (orphans lock on pooled backend) | `pg_advisory_xact_lock` (auto-releases on `COMMIT`/`ROLLBACK`). |
| `CREATE TEMP TABLE` | **No** (persists across pooled clients) | `CREATE TEMP TABLE ... ON COMMIT DROP` inside a transaction. |
| `LISTEN` / `NOTIFY` | **No** (requires dedicated session) | Use a dedicated non-pooled/session-pooled connection or SQS/queue. |
| Protocol prepared statements | **Depends** (PgBouncer 1.21+ supports `max_prepared_statements`; RDS Proxy pins session) | Verify pooler config or disable unnamed/named caching where unsupported. |
| `WITH HOLD` cursors | **No** (pins connection beyond transaction) | Standard cursors inside a transaction or keyset pagination. |
