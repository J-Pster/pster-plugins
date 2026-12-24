---
name: postgres-debt-audit
description: Audits legacy PostgreSQL schemas and frozen ratchet baselines by risk tier with cross-repo blast radius and safe waves.
disable-model-invocation: true
user-invocable: false
---

# PostgreSQL Legacy Debt & Ratchet Baseline Audit

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill\'s folder (on non-Claude harnesses, resolve `references/` and `scripts/` relative to this `SKILL.md`).

Audit legacy PostgreSQL schemas and frozen database lint baselines by production risk,
not alphabetically. Separate online additive fixes from expand-contract migrations, verify
every cross-repo consumer before changing a column or constraint, and shrink the ratchet
baseline wave by wave.

## Doctrine Precedence

1. **Universal PostgreSQL Enterprise Doctrine** governs lock safety, data integrity,
   indexing, tenancy, and zero-downtime evolution.
2. **Repo House Rules win over generic defaults** whenever a repository defines explicit
   schema governance. Check the repo's rules files before proposing any DDL.
   - In BidChex: `.claude/rules/database-schema-approval.md` (**RULE 0**: owner approves
     every schema change via `AskUserQuestion (or ask in plain text in harnesses without it)` with `Approve as proposed` before editing
     entities or generating migrations) and `bidchex-backend/src/database/AGENTS.md`
     (UUID PKs, TypeORM CLI-only `typeorm:generate`, no data DML in migrations, no
     business-rule `CHECK` constraints, `pii-registry.ts`, `encrypted-columns.ts`,
     `bidchex_migrator` / `SET ROLE bidchex_owner`).

## Step 1: Inventory & Group by Risk Tier

Never burn down a baseline alphabetically or file-by-file. Group every frozen violation
or legacy schema smell into one of four risk tiers first.

| Tier | Category | What Belongs Here | Default Action |
|---|---|---|---|
| **Tier 0** | Security & Silent Data Corruption | Missing/nullable tenant key (`tenant-entity-organization-id`), `float`/`double precision`/`money` financial columns (`no-float-or-money-column`), `ON DELETE CASCADE` on financial/legal history, unregistered PII or KMS-encrypted columns | Fix first; verify data integrity and backfill predicates before enforcing |
| **Tier 1** | Production Locks & Outage Risk | Unindexed FKs on high-traffic or large tables (`foreign-key-indexed`), `timestamp` without time zone on scheduling/billing/audit (`timestamp-with-time-zone`), data DML embedded in migrations (`no-data-in-migration`) | Fix in dedicated low-lock waves; isolate heavy table rewrites |
| **Tier 2** | Schema Drift & Migration Churn | Unnamed constraints/indexes (`explicit-constraint-name`), inconsistent prefixes (`constraint-name-prefix`), nullable booleans without defaults (`boolean-not-null-with-default`), `CHECK` constraints holding mutable business rules (`no-check-constraint`) | Batch low-lock metadata renames; enforce booleans via backfill + `NOT VALID` |
| **Tier 3** | Naming & Hygiene | Unprefixed booleans (`boolean-column-prefix`), instant/date naming drift (`time-column-suffix`) | Leave frozen unless already modifying the table for a feature (expand-contract only) |

### Inventory Commands
- Read the repo's lint baseline (e.g., `lint-baseline.json`) and aggregate counts by rule
  and by file.
- Cross-reference top offending tables against live/estimated row counts and write traffic
  (`pg_stat_user_tables` or prod-clone stats) so high-traffic tables rank above cold ones.
- For BidChex's full 1,495-violation baseline map and rule playbooks, read
  the repository's own lint baseline and rule catalog.

## Step 2: Cross-Repo Consumer Blast-Radius Check

Before proposing ANY rename, type change, nullability tightening, or constraint drop on a
legacy table, grep every consumer sharing the Postgres instance:

1. **Primary ORM / backend** (entities, raw `query()` calls, QueryBuilder aliases, DTOs).
2. **Secondary ORM services** holding hand-copied foreign entity stubs (in BidChex:
   `bidchex-qbwc-soap` hand-copies ~15 backend tables + `gl_accounts_type_enum` with zero
   CI warning on drift).
3. **Raw-SQL workers / Lambdas** (in BidChex: `bidchex-auth-lambdas`,
   `bidchex-scheduled-lambdas`, `bidchex-notification-processor`,
   `bidchex-independent-lambdas`, `bidchex-bid-lambdas`, `bidchex-email-ingestion-lambdas`).
4. **Operational scripts, views, and registries** (`scripts/**/*.sql`, `pii-registry.ts`,
   `encrypted-columns.ts`).

Rule: if any external consumer reads a legacy column name or type, you MUST use
expand-contract (add new column -> dual-write/backfill -> migrate all consumers -> drop
old column) rather than an in-place rename or retype.

## Step 3: Build a Safe Wave-Based Burn-Down Plan

Never mix low-lock additive DDL with table-rewriting DDL or expand-contract renames in
the same migration or release wave.

| Wave | Scope | Lock Strategy | Verification |
|---|---|---|---|
| **Wave 1: Online Additive Indexes** | Tier 1 `foreign-key-indexed` on high-traffic/large tables | `CREATE INDEX CONCURRENTLY` (outside transaction) with explicit `idx_<table>_<cols>` name | Confirm index is `indisvalid = true`; check `schema:diff` stays clean |
| **Wave 2: Tenant & Security Hardening** | Tier 0 `tenant-entity-organization-id`, `no-float-or-money-column`, `ON DELETE` fixes, PII/KMS registry gaps | Add nullable column -> batched `.sql` backfill -> `CHECK (col IS NOT NULL) NOT VALID` -> `VALIDATE CONSTRAINT` -> `SET NOT NULL` | Prove cross-tenant isolation and zero NULLs on prod-clone before prod |
| **Wave 3: Timezone & Boolean Correctness** | Tier 1 `timestamp-with-time-zone`, Tier 2 `boolean-not-null-with-default` | Small tables: `ALTER COLUMN TYPE` with `SET lock_timeout`. Large/hot tables: expand-contract to avoid long `ACCESS EXCLUSIVE` rewrites | Verify UTC interpretation and existing row values before cutover |
| **Wave 4: Drift & Metadata Cleanup** | Tier 2 `explicit-constraint-name`, `constraint-name-prefix`, `no-check-constraint` | Metadata-only `ALTER INDEX/CONSTRAINT ... RENAME TO` under `lock_timeout`; move business `CHECK` rules to DTO/service tests first | Run `schema:diff` to confirm zero phantom `DROP`/`ADD` churn |
| **Wave 5: Opportunistic Hygiene** | Tier 3 `boolean-column-prefix`, `time-column-suffix` | Only when touching the table for a feature, using expand-contract | Do not run standalone rename waves on stable tables |

## Execution Checklist

- [ ] Grouped all violations by Tier 0-3 (not alphabetically) and ranked by table size/traffic.
- [ ] Checked all cross-repo consumers before touching any legacy table or column.
- [ ] Confirmed Repo House Rules (in BidChex: RULE 0 `Approve as proposed` before any edit).
- [ ] Split waves by lock profile (never mix `CONCURRENTLY` with transactional DDL or heavy rewrites).
- [ ] Verified active vs archived migrations (`_archive/` stays frozen; never edit committed migrations).
- [ ] Shrank the ratchet baseline via the repo's official baseline update tool after each wave (never hand-edit baseline JSON).
