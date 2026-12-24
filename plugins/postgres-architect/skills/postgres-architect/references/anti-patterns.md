# PostgreSQL and ORM Anti-Patterns Catalog

Concrete catalog of PostgreSQL and TypeORM anti-patterns: what breaks at scale, why it fails, and the exact fix. Incorporates empirical lessons from BidChex's 1,495 frozen database ratchet violations (`bidchex-backend/lint-baseline.json`).

## Contents

1. [Migration and Lock Anti-Patterns](#1-migration-and-lock-anti-patterns)
2. [Schema, Type, and Constraint Anti-Patterns](#2-schema-type-and-constraint-anti-patterns)
3. [Multi-Tenancy, Security, and Financial Anti-Patterns](#3-multi-tenancy-security-and-financial-anti-patterns)
4. [Indexing, MVCC, and Query Anti-Patterns](#4-indexing-mvcc-and-query-anti-patterns)
5. [TypeORM and ORM Runtime Anti-Patterns](#5-typeorm-and-orm-runtime-anti-patterns)
6. [Lessons from BidChex's 1,495 Frozen Ratchet Violations](#6-lessons-from-bidchexs-1495-frozen-ratchet-violations)

---

## 1. Migration and Lock Anti-Patterns

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| Lock-acquiring DDL without `lock_timeout` | FIFO lock queue amplification: a waiting `ACCESS EXCLUSIVE` behind one slow `SELECT` blocks every app query and saturates connection pools. | Wrap DDL in `SET LOCAL lock_timeout = '2s'` with a retry + jitter loop (`SQLSTATE 55P03`). |
| `CREATE INDEX` / `DROP INDEX` without `CONCURRENTLY` | Holds `SHARE` (blocks all writes) or `ACCESS EXCLUSIVE` (blocks all traffic) for the full scan. | Run `CREATE/DROP INDEX CONCURRENTLY` outside a transaction (`public transaction = false`). Check `pg_index.indisvalid = false` on failures. |
| Plain `ADD CONSTRAINT ... FOREIGN KEY` | Holds `SHARE ROW EXCLUSIVE` on **both** child and parent tables for the full child scan. | Index FK concurrently -> `ADD CONSTRAINT ... NOT VALID` -> separate `VALIDATE CONSTRAINT`. |
| Direct `SET NOT NULL` on populated table | Holds `ACCESS EXCLUSIVE` for a full table scan (and combining `SET NOT NULL, DROP CONSTRAINT` in one `ALTER TABLE` evaluates `DROP` first and still scans). | PG 12-17: `CHECK (col IS NOT NULL) NOT VALID` -> `VALIDATE` -> `SET NOT NULL` -> separate `DROP CHECK`. PG 18+: `ADD CONSTRAINT ... NOT NULL col NOT VALID` -> `VALIDATE`. |
| Volatile `DEFAULT` on `ADD COLUMN` (`gen_random_uuid()`, `random()`, `clock_timestamp()`) | Cannot use PG 11 `attmissingval`; triggers full table + index rewrite under `ACCESS EXCLUSIVE`. | Add nullable without default -> `SET DEFAULT` -> batched backfill -> safe `NOT NULL`. |
| Non-binary-coercible `ALTER COLUMN TYPE` (`int` -> `bigint`, narrowing, `text` -> `uuid`, `timestamp` <-> `timestamptz` outside UTC or with `USING`) | Full table + index rewrite under `ACCESS EXCLUSIVE`. | Expand-and-Contract: add new column -> dual-write/trigger -> batched backfill -> concurrent index -> cutover -> drop old. |
| Single-deploy column/table rename or drop | Crashes in-flight old app pods and ORM column caches during rolling deploys. | Expand-and-Contract across 2-3 deploys; remove from app/ORM before `DROP COLUMN`. |
| Mixing DDL and bulk DML in one migration | Holds locks during deploys, spikes WAL/replication lag, breaks idempotency, blocks autovacuum. | Keep migrations schema-only; run idempotent, keyset-paginated, throttled backfills out-of-band with `FOR UPDATE SKIP LOCKED`. |
| Using a newly added ENUM value in the same transaction | Fails with `ERROR: unsafe use of new value` in PG 12+. | Commit `ALTER TYPE ... ADD VALUE` in its own transaction before referencing it. |
| Leaving `INVALID` indexes after failed concurrent build | Ignored by planner, yet every `INSERT`/`UPDATE`/`DELETE` still pays write overhead to maintain them. | Query `pg_index WHERE NOT indisvalid`; run `DROP INDEX CONCURRENTLY` or `REINDEX INDEX CONCURRENTLY`. |

---

## 2. Schema, Type, and Constraint Anti-Patterns

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| `timestamp` without time zone for instants | Silently shifts instants across DST or server/session timezone changes. | Use `timestamptz` for instants; `timestamp` + IANA timezone string for future local wall-clock schedules. |
| `float`/`real`/`double precision` or `money` for financial values | IEEE-754 rounding drift; `money` corrupts across `lc_monetary` locales and truncates integer division. | Use `BIGINT` minor units (`*_cents`) or `NUMERIC(p, s)` with ISO 4217 `currency_code`. |
| `char(n)` or arbitrary `varchar(255)` by default | `char(n)` blank-pads and breaks comparisons; arbitrary `varchar` limits fail in prod with zero perf gain. | Use `text` (with `CHECK (char_length(col) <= n)` when a hard contract exists). |
| `serial` / `bigserial` | Legacy pseudo-type with sequence ownership and permission quirks. | Use `BIGINT GENERATED ALWAYS AS IDENTITY` (or repo-mandated UUID strategy). |
| Random UUIDv4 PK on >10M-row write-heavy tables | Random B-tree leaf hits cause 50/50 splits, ~66-70% density, bloat, and 2x+ FPI WAL amplification. | Use `BIGINT IDENTITY` or PG 18 native `uuidv7()` (subject to repo house rules). |
| Nullable booleans without defaults | Three-state logic (`true`/`false`/`NULL`) causes inverted predicates (`!= true` drops `NULL`) and failed inserts. | `boolean NOT NULL DEFAULT false` (or `true`), positive prefixes (`is_`/`has_`/`can_`/`should_`). |
| `NOT IN (subquery)` on nullable columns | Any `NULL` in subquery collapses the entire predicate to `UNKNOWN` (0 rows returned silently). | Use `NOT EXISTS` or `LEFT JOIN ... IS NULL`. |
| `BETWEEN` on timestamps | Closed interval `[a, b]` double-counts boundaries or misses fractional seconds on the end day. | Use half-open intervals: `>= start AND < end`. |
| Polymorphic associations (`*_type` + `*_id`), EAV, or PG `INHERITS` | Zero FK referential integrity, orphaned rows, broken cascades, terrible query plans. | Exclusive Arc (`num_nonnulls() = 1` + partial indexes), manual Class Table Inheritance, or bridge tables. |
| Soft delete (`deleted_at`) without partial unique indexes | Unique constraint collisions on re-creation, forgotten `WHERE deleted_at IS NULL`, broken `ON DELETE CASCADE`, table bloat. | Prefer hard delete + `AFTER DELETE` JSONB archive table; if soft delete is needed, use `CREATE UNIQUE INDEX ... WHERE deleted_at IS NULL`. |
| Native `ENUM` for fast-changing business statuses | No `DROP VALUE`; reordering/removing forces `ACCESS EXCLUSIVE` table rewrite. | Default to `TEXT` + `CHECK` or lookup table + FK (unless repo house rules standardize native enums). |

---

## 3. Multi-Tenancy, Security, and Financial Anti-Patterns

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| Schema-per-tenant past ~100-500 tenants | `pg_class`/`pg_attribute` catalog bloat, planner degradation, autovacuum contention, migration fan-out failures. | Shared Schema (Pool) with `organization_id` + composite FKs + tenant-leading indexes; Silo only for enterprise tiers. |
| Single-column FK `(parent_id)` on tenant tables | Permits cross-tenant data linkage via IDOR or service bugs. | Composite FK `FOREIGN KEY (organization_id, parent_id) REFERENCES parent (organization_id, id)`. |
| Session-level `SET app.current_tenant_id` with PgBouncer | Recycled connections in transaction pooling leak tenant context to the next request. | Explicit transaction + `SET LOCAL` or `set_config(..., true)`. |
| App connecting as table owner / `BYPASSRLS` with RLS | Silently skips every RLS policy. | `FORCE ROW LEVEL SECURITY` + non-owner `NOBYPASSRLS` `app_role`. |
| Non-`LEAKPROOF` PL/pgSQL functions inside RLS policies | Blocks planner predicate pushdown and forces sequential scans. | Inline `NULLIF(current_setting(..., true), '')::uuid` or `STABLE LEAKPROOF` SQL helpers. |
| Mutating financial balances via `UPDATE`/`DELETE` | Destroys audit trail, breaks point-in-time reconciliation, fails compliance audits. | Append-only double-entry ledger with reversing entries; `REVOKE UPDATE, DELETE` from `app_role`. |
| Holding DB locks/transactions across external HTTP/RPC calls | Exhausts connection pools and amplifies deadlocks under network latency. | Commit claim transaction (`FOR UPDATE SKIP LOCKED`) before calling Stripe/Twilio/webhooks. |
| Partitioning small tables (<50 GB) or per-tenant | Adds planning overhead, breaks global unique keys, and recreates catalog bloat. | Partition only for time-based retention drops (`DETACH CONCURRENTLY`) or >50-100 GB hot tables. |

---

## 4. Indexing, MVCC, and Query Anti-Patterns

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| Unindexed foreign keys on child tables | Parent `DELETE` or PK `UPDATE` runs a full child `Seq Scan` per row inside trigger execution while holding locks. | Index every child FK as the leading column of an index (`CREATE INDEX CONCURRENTLY`). |
| Ordering composite B-tree by "highest selectivity first" over equality-first | Putting a range column ahead of an equality column breaks B-tree locality and forces wide scans. | Equality columns first, range/sort column last. |
| Keeping duplicate or leftmost-prefix redundant indexes (`(a)` alongside `(a, b)`) | Multiplies write amplification, WAL volume, buffer pressure, and autovacuum overhead. | Audit `pg_stat_user_indexes` and drop redundant indexes with `DROP INDEX CONCURRENTLY`. |
| High-churn columns (`last_seen_at`, counters) on wide indexed tables | Breaks HOT updates, forces full-row MVCC copies and updates to every index on the table. | Vertically partition hot mutable columns into a narrow unindexed side table; lower `fillfactor` (`80`-`90`). |
| `SELECT *` on tables with TOASTed `jsonb`/`text` (> ~2 KB) | Pays hidden secondary TOAST table lookup I/O for unused columns. | Project only required columns; set `COMPRESSION lz4` or `STORAGE EXTERNAL` (pre-compressed). |
| `LIMIT/OFFSET` deep pagination or batch jobs | O(n) scanning and discarding of skipped rows; row duplicates/skips under concurrent writes. | Keyset (seek) pagination: `WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT N`. |
| Non-sargable predicates (`lower(email) = $1` without expression index, or implicit type casts) | Silently disables B-tree index usage and triggers `Seq Scan`. | Match column types exactly; add expression indexes for transformed predicates. |
| Long `idle in transaction` sessions or abandoned replication slots | Pins global `xmin` horizon, stalling autovacuum, growing bloat, and risking XID wraparound shutdown. | Enforce `idle_in_transaction_session_timeout`, monitor `pg_replication_slots` and `age(datfrozenxid)`. |

---

## 5. TypeORM and ORM Runtime Anti-Patterns

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| Committing `typeorm migration:generate` output unreviewed | Column renames emit `DROP COLUMN` + `ADD COLUMN` (data loss); unnamed constraints cause phantom drop/recreate churn. | Inspect every SQL line; replace rename pairs with `RENAME COLUMN` or Expand-and-Contract. |
| `synchronize: true` in staging/production | Destructively mutates live schema on app boot with zero review or rollback. | Hard-enforce `synchronize: false`; deploy strictly through reviewed migrations. |
| Unnamed `@Index`, `@Unique`, `unique: true`, or `@JoinColumn` without `foreignKeyConstraintName` | SHA1 hash drift triggers endless phantom `DROP`/`ADD` constraints in unrelated migrations. | Assign explicit names (`idx_`, `uq_`, `FK_`) on every index, unique constraint, and FK. |
| `enumName` matching `<table>_<col>_enum` or `::jsonb` in column defaults | Introspector fails to match read-back metadata and emits perpetual no-op recreate/`SET DEFAULT` diffs. | Omit redundant `enumName` (or use distinct domain name); use bare `'[]'`/`'{}'` defaults. |
| Typing `bigint` or `numeric` as JS `number` | `node-postgres` returns `int8` and `numeric` as strings; `"10" + 5 === "105"` or precision loss. | Type as `string` or use a `ValueTransformer` / integer minor units. |
| `eager: true` on relations | Cascading `LEFT JOIN` bloat on `find()`, ignored by `QueryBuilder` (silent divergence). | Ban `eager: true`; load relations explicitly per query. |
| Joining 2+ `OneToMany`/`ManyToMany` collections in one `find()` | $M \times N$ Cartesian product row explosion in DB, network, and Node memory. | Use `relationLoadStrategy: 'query'` or separate targeted queries. |
| Bare `repo.save(entity)` for partial/concurrent updates | Extra `SELECT`, lost-update races, clobbering concurrent fields or unloaded/`select: false` columns. | Use `repo.update()` for scalar updates; add `@VersionColumn()` for concurrent aggregate `save()`. |
| Calling global repos inside `dataSource.transaction(async (em) => ...)` | TypeORM has no ambient transaction context; detached writes commit even on rollback. | Pass `em?: EntityManager` through every transactional service/repository method. |

---

## 6. Lessons from BidChex's 1,495 Frozen Ratchet Violations

Forensic audit of `bidchex-backend/lint-baseline.json` across 381 entities and 57 migrations showed **100% of the 1,495 frozen violations** were database rules (1,351 across 333 entities; 144 across 57 migrations). Every category maps directly to production failure modes:

| Risk Tier | Rule (`bidchex/*`) | Frozen Hits | Real Failure Pattern Observed |
|---|---|---:|---|
| Tier 1 (Integrity / Tenant) | `timestamp-with-time-zone` | 310 | Bare `@CreateDateColumn()` / `@Column({ type: 'timestamp' })` creating timezone-naive columns (`organizations`, `tasks`, `vendor_payment_requests`). |
| Tier 1 (Integrity / Tenant) | `tenant-entity-organization-id` | 150 | Missing or nullable `organization_id`, or missing FK/leading index (`tasks`, `chat_conversations`, `deposit_obligation_charge_attempts`, `support_interactions`). |
| Tier 1 (Integrity / Tenant) | `boolean-not-null-with-default` | 28 | Three-state nullable booleans without defaults (`schedule_requests.owner_present`). |
| Tier 1 (Integrity / Tenant) | `no-float-or-money-column` | 7 | `double precision` coordinates/values instead of `numeric(p,s)` or `bigint` `*_cents`. |
| Tier 2 (Locks / Perf) | `foreign-key-indexed` | 374 | Unindexed child FKs (up to 12 on `resident_deposits`, 9 on `schedule_requests` and `deposit_damage_charges`), including composite unique indexes where the FK was not the leading column (`attempt_no` before `schedule_request_id`). |
| Tier 3 (Migration Safety) | `no-data-in-migration` | 144 | `INSERT`/`UPDATE`/`DELETE` embedded in 5 active (23 hits) and 52 archived (121 hits) migrations, plus fabricated zero-padded timestamps (`1770000000000`). |
| Tier 3 (Migration Safety) | `explicit-constraint-name` | 50 | Unnamed constraints causing SHA1 hash churn (historical incident: 11 unrelated FK drops in one feature migration) and duplicate `unique: true` + `@Index(..., { unique: true })`. |
| Tier 3 (Migration Safety) | `no-check-constraint` | 10 | Business shape rules trapped in `@Check` DDL (`chat_conversations` had 3). |
| Tier 4 (Consistency) | `constraint-name-prefix` | 235 | Lowercase `fk_*`, uppercase `UQ_*`, or `idx_` on unique indexes obscuring uniqueness guarantees. |
| Tier 4 (Consistency) | `boolean-column-prefix` | 168 | Unprefixed boolean flags (`notification_preferences` had 50). |
| Tier 4 (Consistency) | `time-column-suffix` | 19 | `date` columns ending in `_at` (`card_expires_at`) or `_on` instead of `_date`. |

**Zero-debt baseline rules (must stay 0 forever):** `explicit-entity-name`, `explicit-column-name`, `explicit-on-delete`, `enum-name-not-default`, `jsonb-not-json`, `no-simple-column-types`, `jsonb-default-without-cast`, `uuid-primary-key`, `no-table-inheritance`, `no-synchronize`.
