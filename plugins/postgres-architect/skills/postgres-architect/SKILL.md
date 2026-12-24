---
name: postgres-architect
description: Routes PostgreSQL 16-18 schema design, lock-safe migrations, indexing, review, and debt audits with house-rule precedence.
disable-model-invocation: true
---

# Postgres Architect (Doctrine and Router)

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill's folder. Sibling skills in this plugin: `postgres-schema-design`, `postgres-safe-migrations`, `postgres-indexing-and-queries`, `postgres-schema-review`, `postgres-debt-audit`. Complementary BidChex skill: `bidchex-database-architect`.

Good PostgreSQL architecture encodes invariants in the database, avoids lock amplification in production, and aligns physical storage with real query patterns. Read `${CLAUDE_SKILL_DIR}/references/canon.md` once per session before designing or reviewing non-trivial schemas.

## Precedence Rule: Universal Doctrine vs Repo House Rules

Always check the target repository's database governance files before proposing or writing schema:

1. **Repo house rules win over generic defaults.** Always read the target repository's schema approval rules and database `AGENTS.md` / `CLAUDE.md` first.
2. **Explicit schema approval gate:** Never write or alter entities, tables, or migrations until the owner approves the exact design in the current conversation via `AskUserQuestion` (or ask in plain text in harnesses without it). Subagents and headless runs return proposals only.
3. **Where a repo is silent**, apply the Universal PostgreSQL 16-18 Enterprise Doctrine below.

## Top 12 Non-Negotiable PostgreSQL Rules (Priority Order)

1. **Never block production traffic on DDL.** Wrap lock-acquiring DDL in a short `lock_timeout` (`1s`-`2s`) with retries to prevent FIFO lock queue amplification. Use `CONCURRENTLY` outside transactions and `NOT VALID` -> `VALIDATE CONSTRAINT` for constraints.
2. **Separate schema DDL from bulk data backfills.** Never run bulk `INSERT`/`UPDATE`/`DELETE` inside a migration. Run idempotent, keyset-paginated, throttled batches out-of-band.
3. **Enforce multi-tenant isolation structurally.** Scope tenant tables with `organization_id NOT NULL`, lead tenant indexes and `UNIQUE` constraints with `organization_id`, and use composite FKs `(organization_id, parent_id)` (plus fail-closed transaction-scoped RLS with `SET LOCAL` where adopted).
4. **Index every foreign key on child tables.** PostgreSQL does not auto-index FK columns. Unindexed FKs trigger full sequential scans and lock contention on parent `DELETE` or PK `UPDATE`.
5. **Use exact types for money and time.** Money is `BIGINT` minor units (`*_cents`) or `NUMERIC(p,s)` with currency; never `float`/`real`/`double precision` or `money`. Instants are `timestamptz` queried with half-open `[start, end)`; future local wall-clock schedules store `timestamp` + IANA timezone.
6. **Choose primary keys for write and index locality.** Universal default is `BIGINT GENERATED ALWAYS AS IDENTITY` or PG 18 `uuidv7()`; never use random UUIDv4 PKs on large write-heavy tables without acknowledging B-tree split and WAL amplification (unless a repo house rule mandates UUID PKs).
7. **Eliminate ambiguous NULLs and silent 3-valued logic bugs.** Booleans are `NOT NULL` with explicit defaults. Replace `NOT IN (subquery)` with `NOT EXISTS`, use `IS [NOT] DISTINCT FROM` for nullable equality, and back soft-deleted uniqueness with partial unique indexes (`WHERE deleted_at IS NULL`).
8. **Use Expand-and-Contract under rolling deploys.** Never rename or drop columns, or run table-rewriting `ALTER COLUMN TYPE` (`int` -> `bigint`, narrowing, volatile defaults), in a single deploy while old app instances and ORM caches are live.
9. **Design indexes for access patterns and protect HOT updates.** Order composite B-tree columns equality-first, range/sort-last. Drop duplicate/prefix-redundant indexes. Keep high-churn counters off wide indexed tables so MVCC updates stay HOT.
10. **Treat ORM migration generators as untrusted drafts.** Name every index, unique constraint, and FK explicitly to stop SHA1 hash churn. Ban `synchronize: true`, `eager: true`, multi-collection join Cartesian products, and ambient transaction assumptions.
11. **Protect financial, audit, and PII invariants.** Model ledgers as append-only double-entry tables with reversing entries, snapshot issued document values, use `ON CONFLICT` / idempotency keys / `FOR UPDATE SKIP LOCKED`, and register PII and KMS-encrypted columns for erasure and leak prevention.
12. **Check all database consumers before altering shared tables.** Never treat one ORM repo as the only consumer when sidecars or raw-SQL Lambdas share the same Postgres instance.

## Route the Request

| User intent | Route to |
|---|---|
| Design a new table, entity, relationship, key, type, or multi-tenant model | `postgres-schema-design` (and `bidchex-database-architect` for BidChex RULE 0 proposals) |
| Plan or audit a schema migration, lock risk, backfill, or rolling deploy | `postgres-safe-migrations` |
| Design indexes, fix slow queries, read `EXPLAIN (ANALYZE, BUFFERS)`, or tune MVCC/HOT/TOAST | `postgres-indexing-and-queries` |
| Review a PR, entity diff, migration file, or cross-repo consumer impact | `postgres-schema-review` |
| Audit or burn down frozen database lint debt (`lint-baseline.json`) | `postgres-debt-audit` |
| Draft a BidChex RULE 0 schema proposal with domain sparring and `AskUserQuestion` | `bidchex-database-architect` |

## References

Load on demand from `${CLAUDE_SKILL_DIR}/references/`:

- `${CLAUDE_SKILL_DIR}/references/canon.md`: Complete PostgreSQL 16-18 enterprise canon (10 numbered domains: modeling, keys, types, integrity, multi-tenancy, indexing, MVCC/HOT, safe evolution, concurrency/idempotency, observability).
- `${CLAUDE_SKILL_DIR}/references/anti-patterns.md`: Concrete PostgreSQL and TypeORM anti-pattern catalog with fixes, including lessons from BidChex's 1,495 frozen ratchet violations.
- `${CLAUDE_SKILL_DIR}/references/sources.md`: Authoritative PostgreSQL, AWS, GitLab, Stripe, TypeORM, and engineering references with URLs.
