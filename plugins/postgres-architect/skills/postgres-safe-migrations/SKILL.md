---
name: postgres-safe-migrations
description: Plan and verify zero-downtime PostgreSQL migrations, lock-safe DDL, Expand-and-Contract rollouts, and TypeORM diffs.
disable-model-invocation: true
user-invocable: false
---

# PostgreSQL Safe Migrations (Zero-Downtime DDL)

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill\'s folder (on non-Claude harnesses, resolve `references/` and `scripts/` relative to this `SKILL.md`).

## Precedence: Universal Doctrine vs. Repo House Rules

Apply universal PostgreSQL enterprise doctrine by default. If the current repository defines
house rules (for example, BidChex's `.claude/rules/database-schema-approval.md` RULE 0 owner
approval via `AskUserQuestion (or ask in plain text in harnesses without it)`, UUID PKs, no `CHECK` for business rules, TypeORM-only
migrations, or `bidchex/no-data-in-migration`), those repo house rules win over generic defaults.

## 1. The Lock Queue Amplification Law

Even a 1ms metadata-only `ALTER TABLE` can halt production through PostgreSQL's FIFO lock queue:
1. A slow `SELECT` (report, analytics, `pg_dump`) holds `ACCESS SHARE` on `orders` for 60s.
2. A migration runs `ALTER TABLE orders ADD COLUMN notes text` and queues for `ACCESS EXCLUSIVE`.
3. Every new `SELECT`, `INSERT`, `UPDATE`, and `DELETE` conflicts with the waiting `ACCESS EXCLUSIVE`
   and queues behind the migration.
4. App pools and PgBouncer saturate within seconds before the DDL executes a single byte.

**Rule:** Never run lock-acquiring DDL (`SHARE`, `SHARE ROW EXCLUSIVE`, `EXCLUSIVE`,
`ACCESS EXCLUSIVE`) without a short `lock_timeout` and an outer retry loop.

## 2. Mandatory Pre-Flight Checklist

Verify every item before running or shipping a migration:
- **`lock_timeout` + retry:** Set `SET LOCAL lock_timeout = '2s'` (or `'1s'` on hot tables) per
  DDL transaction; on `SQLSTATE 55P03` (`lock_not_available`), roll back, sleep with jitter, retry.
- **`statement_timeout`:** Bound normal DDL (e.g., `'10s'`). Raise/disable (`0`) only for
  non-blocking `SHARE UPDATE EXCLUSIVE` ops (`CONCURRENTLY`, `VALIDATE CONSTRAINT`), then reset.
- **Rolling-deploy compatibility:** App vN and vN+1 run against the same schema simultaneously,
  and rollback to vN must succeed. Never break vN reads, writes, or ORM column caches.
- **Cross-repo consumers:** Check sibling services with raw SQL or hand-copied entities (e.g.,
  `bidchex-qbwc-soap` tables/enums) before renaming, dropping, or retyping columns.
- **Migrator role:** Run DDL as the repo's migrator/owner role so default privileges apply; never
  create objects as a break-glass admin role.
- **Static safety scan:** Run `${CLAUDE_SKILL_DIR}/../postgres-schema-review/scripts/migration-safety-scan.mjs`
  on every new or modified migration file before merging.

## 3. Expand-and-Contract (4-Step Protocol)

Mandatory for column renames, column/table drops, non-coercible type changes, and table splits:

| Step | Deploy / Migration | What Happens |
| :--- | :--- | :--- |
| 1. **Expand** | Migration 1 | Add new column (nullable or constant default) or new table with `lock_timeout`. |
| 2. **Dual-Write & Backfill** | App v2 + Out-of-Band Job | Write both old and new; read `COALESCE(new, old)`. Backfill historical rows in throttled batches. |
| 3. **Cutover** | App v3 | Read and write only the new structure; remove old column from ORM entities/caches. Wait for 100% of old instances to drain and the rollback window to pass. |
| 4. **Contract** | Migration 2 | Drop old column, trigger, or table with `lock_timeout`. |

## 4. Safe DDL Rules for Populated Tables

| Operation | Unsafe Pattern | Safe Zero-Downtime Pattern |
| :--- | :--- | :--- |
| Add/drop index | `CREATE INDEX` / `DROP INDEX` | `CREATE/DROP INDEX CONCURRENTLY` outside tx (`transaction = false`); clean `pg_index.indisvalid = false` on failure. |
| Add foreign key | `ADD CONSTRAINT ... FOREIGN KEY` | Index FK column concurrently -> `ADD ... FOREIGN KEY ... NOT VALID` (`lock_timeout`) -> separate `VALIDATE CONSTRAINT`. |
| Add `NOT NULL` | `ALTER COLUMN ... SET NOT NULL` | PG12-17: `CHECK (col IS NOT NULL) NOT VALID` -> `VALIDATE` -> `SET NOT NULL` -> `DROP CHECK` (separate stmts). PG18+: `ADD CONSTRAINT ... NOT NULL col NOT VALID` -> `VALIDATE`. |
| Add `UNIQUE` | `ADD CONSTRAINT ... UNIQUE` | `CREATE UNIQUE INDEX CONCURRENTLY` -> `ADD CONSTRAINT ... UNIQUE USING INDEX` (`lock_timeout`). |
| Volatile default | `ADD COLUMN ... DEFAULT gen_random_uuid()` | Add nullable -> `ALTER COLUMN ... SET DEFAULT` -> batched backfill -> safe `NOT NULL`. |
| Non-coercible type | `ALTER COLUMN ... TYPE bigint` (from `int`) | Expand-and-Contract (new col -> dual-write -> backfill -> concurrent indexes -> cutover -> drop old). |
| Add enum value | `ADD VALUE` + use in same tx | Commit `ALTER TYPE ... ADD VALUE IF NOT EXISTS` in its own tx/migration before referencing it. |

## 5. Out-of-Band Data Backfills

Never mix DDL and bulk DML (`INSERT`/`UPDATE`/`DELETE`) in one migration or transaction.
- Run backfills out-of-band (background job or committed `.sql` script per repo rules).
- Paginate by keyset (`id > $last_id ORDER BY id LIMIT $batch_size`), never `OFFSET`.
- Lock rows with `FOR UPDATE SKIP LOCKED` to avoid deadlocks with live writes.
- Make every batch idempotent (`WHERE new_col IS NULL`) and sleep between batches (`50ms`-`500ms`)
  so autovacuum and replication lag stay healthy.

## 6. TypeORM Migration Guardrails

- Treat `typeorm migration:generate` output as an untrusted draft; read every SQL line before committing.
- Catch `DROP COLUMN` + `ADD COLUMN` generated for renames; replace with Expand-and-Contract.
- Eliminate phantom FK/index/enum churn by setting explicit names on `@Entity`, `@Column`,
  `@Index`, `@Unique`, and `@JoinColumn({ foreignKeyConstraintName })`.
- Isolate `CREATE/DROP INDEX CONCURRENTLY` in its own migration with `public transaction = false;`.
- Keep `synchronize: false` in staging and production at all times.

## References & Tooling

- Full PG 11-18 lock matrix, conflict table, and copy-paste SQL recipes:
  `${CLAUDE_SKILL_DIR}/references/lock-matrix.md`
- TypeORM + PostgreSQL migration and runtime query pitfalls:
  `${CLAUDE_SKILL_DIR}/references/typeorm-pitfalls.md`
- Deterministic migration safety scanner:
  `${CLAUDE_SKILL_DIR}/../postgres-schema-review/scripts/migration-safety-scan.mjs`
