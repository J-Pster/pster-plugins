# Postgres Architect Plugin

Enterprise PostgreSQL 16-18 architecture toolkit for designing schemas, planning zero-downtime migrations, tuning indexes and query plans, reviewing DDL/ORM changes, and auditing frozen database lint debt.

## How Doctrine and Repo House Rules Work Together

Every skill in this plugin applies a two-layer rule hierarchy:

1. **Universal PostgreSQL 16-18 Enterprise Doctrine** is the baseline (keys, types, constraints, multi-tenancy, MVCC/HOT, lock-safe DDL, concurrency, and observability).
2. **Repository House Rules win over generic defaults** whenever a repository defines explicit conventions. Before proposing or editing schema, check the target repository's database governance files (for example, BidChex's `.claude/rules/database-schema-approval.md` RULE 0 and `bidchex-backend/src/database/AGENTS.md`).

This plugin complements `bidchex-database-architect` (BidChex's conversational RULE 0 proposal sparring partner) by adding deep PostgreSQL internals, deterministic static scanners, and fresh-context read-only review agents.

## Skills (6)

| Skill | Purpose |
|---|---|
| `postgres-architect` | Doctrine and router: top 12 non-negotiable PostgreSQL rules, repo house-rule precedence, and routing to sibling skills. |
| `postgres-schema-design` | Relational modeling, key and type selection, multi-tenant isolation, financial/temporal patterns, and TypeORM entity mapping. |
| `postgres-safe-migrations` | Lock-mode analysis, `lock_timeout` + retry, `CONCURRENTLY`, `NOT VALID` -> `VALIDATE`, Expand-and-Contract, and out-of-band backfills. |
| `postgres-indexing-and-queries` | Composite B-tree ordering, covering/partial/GIN/GiST/BRIN indexes, HOT updates, TOAST, keyset pagination, and `EXPLAIN (ANALYZE, BUFFERS)`. |
| `postgres-schema-review` | Adversarial pre-merge review of entities, SQL migrations, ORM queries, and cross-repo consumer impact. |
| `postgres-debt-audit` | Risk-tiered auditing and burn-down planning for frozen database lint baselines and legacy schema debt. |

## Read-Only Agents (2)

- **Fresh-context schema reviewer (`agents/*.md`):** Isolated read-only subagent that challenges proposed tables, types, tenant isolation, and ORM entities against the canon and repo house rules without shared debugging bias.
- **Fresh-context migration and consumer reviewer (`agents/*.md`):** Isolated read-only subagent that inspects migration SQL for lock hazards, table rewrites, TypeORM drift, and cross-repo breaking changes.

Both agents are strictly read-only and never modify schema files or migrations (enforcing RULE 0).

## Deterministic Zero-Dependency Scanners (2)

Bundled Node >= 20 ESM (`.mjs`) scanners under `skills/*/scripts/` with zero external runtime dependencies:

1. **Migration safety scanner (`migration-safety-scan.mjs`):** Statically inspects SQL and TypeORM migrations across 11 lock-hazard and data-loss rules (drop+add renames, non-concurrent indexes, `CONCURRENTLY` inside transactions, `FOREIGN KEY` without `NOT VALID`, direct `SET NOT NULL`, rewriting `ALTER COLUMN TYPE`, volatile defaults, destructive lock statements, enum add-and-use, embedded data DML, and `ON DELETE CASCADE` on sensitive tables).
2. **Entity and DDL architecture scanner (`entity-architecture-scan.mjs`):** Statically inspects TypeORM `*.entity.ts` and `*.sql` DDL files across 11 architectural rules (`timestamp` without time zone, `float`/`money`, `json` vs `jsonb`, unindexed foreign keys, missing `ON DELETE`, `varchar(255)`, polymorphic associations, single-table inheritance, nullable/defaultless booleans, wide tables > 25 columns, and missing explicit `@Entity('name')`).

## Validation and Tests

Run from the `bidchex-plugins` repository root:

```bash
# Run all plugin unit tests
node --test plugins/postgres-architect/skills/*/scripts/tests/*.test.mjs

# Validate plugin manifest and structure strictly
claude plugin validate plugins/postgres-architect --strict

# Sync local skill links and check for collisions or drift
node scripts/sync-local.mjs --check
```

Or from `plugins/postgres-architect/`:

```bash
npm test
```
