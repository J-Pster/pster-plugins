# Enterprise Multi-Tenancy, Security, Concurrency & Scaling Patterns

Universal PostgreSQL Enterprise Doctrine applies by default. **Repo house rules take precedence** where explicitly defined (e.g., BidChex `organization_id` rules, `pii-registry.ts`, `encrypted-columns.ts`, and `bidchex_dml`/`bidchex_migrator`/`bidchex_owner` roles).

---

## 1. Multi-Tenancy Pattern Selection (Pool vs Bridge vs Silo)

| Dimension | Shared Schema (Pool) | Schema-per-Tenant (Bridge) | Database-per-Tenant (Silo) | Hybrid / Tiered (Enterprise) |
|---|---|---|---|---|
| Tenant Scale | 10,000s to millions | Tens to low hundreds (catalog bloat wall) | Tens to hundreds (infra/pooler cost) | Millions in Pool + Silos for regulated whales |
| Catalog & Planner Cost | O(1) | O(N x tables) in `pg_class`/`pg_attribute` | O(1) per DB, high connection overhead | O(1) in Pool; isolated in Silos |
| Migrations | Single atomic run | Fragile sequential fan-out across N schemas | Fleet rollout pipeline | Pool migration + automated silo pipeline |
| Per-Tenant Backup/PITR | Logical extract / PITR clone | `pg_dump -n tenant` | Native RDS/Aurora snapshot/PITR | Granular for paying silo tenants |
| When to Choose | Default for B2B/B2C SaaS | Rarely; only fixed small N (<100) | Strict data residency / HIPAA / whale isolation | Standard enterprise target architecture |

**Why Schema-per-Tenant fails past ~100-500 tenants:** 50 tables x 2,000 tenants creates 100,000+ table entries and 300,000+ index entries in `pg_class`. Once catalog metadata outgrows `shared_buffers` and backend `relcache`, planning latency, connection startup, autovacuum contention, and PgBouncer `search_path` leak risk spike sharply.

---

## 2. Composite Foreign Keys & Tenant-Scoped Indexes

Application-layer `WHERE organization_id = $1` alone is fragile. Enforce tenant boundaries structurally in PostgreSQL:
1. Propagate `organization_id UUID NOT NULL` to every tenant-owned child table.
2. Add `UNIQUE (organization_id, id)` on parent tables so child tables can declare a **composite FK** `(organization_id, parent_id) REFERENCES parent (organization_id, id)`. This makes cross-tenant references impossible at the database layer and stays natively compatible with Citus sharding.
3. Lead every tenant-scoped B-tree index and `UNIQUE` constraint with `organization_id`.
4. For soft-deleted tables, enforce natural-key uniqueness with a **partial unique index** (`WHERE deleted_at IS NULL`).

```sql
-- DO: Composite FK prevents cross-tenant linkage + leading organization_id indexes
CREATE TABLE projects (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
    code TEXT NOT NULL,
    deleted_at TIMESTAMPTZ,
    CONSTRAINT uq_projects_org_id UNIQUE (organization_id, id)
);

CREATE UNIQUE INDEX uq_projects_org_code_active
    ON projects (organization_id, code)
    WHERE deleted_at IS NULL;

CREATE TABLE tasks (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
    project_id UUID NOT NULL,
    title TEXT NOT NULL,
    CONSTRAINT FK_tasks_project_same_org
        FOREIGN KEY (organization_id, project_id)
        REFERENCES projects (organization_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX idx_tasks_org_project ON tasks (organization_id, project_id);

-- DON'T: Single-column FK allows task in Org A to reference project in Org B
CREATE TABLE tasks_bad (
    id UUID PRIMARY KEY,
    organization_id UUID NOT NULL,
    project_id UUID NOT NULL REFERENCES projects(id) -- cross-tenant IDOR possible!
);
```

---

## 3. Row-Level Security (RLS): Defense-in-Depth & Pitfalls

RLS enforces tenant isolation inside the PostgreSQL kernel, but misconfiguration causes either silent bypasses or severe performance regressions.

**Production-safe RLS checklist:**
- Enable **and** `FORCE ROW LEVEL SECURITY` so even table owners cannot silently bypass policies.
- Connect the application as a non-owner `app_role` with `NOBYPASSRLS` (migrations run as `migration_role`).
- With **PgBouncer transaction pooling**, NEVER use session-level `SET app.current_organization_id` (leaks across recycled connections). Always set context inside an explicit transaction using `SET LOCAL` or `SELECT set_config('app.current_organization_id', $1, true)`.
- Write **fail-closed** policies using `NULLIF(current_setting(..., true), '')::uuid` so missing or empty context evaluates to `UNKNOWN` (0 rows).
- Avoid non-`LEAKPROOF` PL/pgSQL functions inside policies (they act as security barriers and block index predicate pushdown).

**When to use RLS vs App-Layer + Composite FKs:** Use RLS when you need kernel-level defense against missed `WHERE` clauses, ad-hoc reporting, or multi-service DB access and you control transaction-scoped connections. App-layer scoping + composite FKs (without RLS) is viable when repository wrappers and differential authz tests enforce `organization_id` everywhere and cross-tenant admin/worker flows dominate. **Use composite FKs either way.**

```sql
-- DO: Fail-closed RLS with FORCE + transaction-scoped set_config
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_invoices ON invoices
    TO app_role
    USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
    WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- Inside each app transaction:
BEGIN;
SELECT set_config('app.current_organization_id', $1, true);
SELECT * FROM invoices WHERE status = 'open';
COMMIT;

-- DON'T: Session-level SET with PgBouncer transaction pooling (leaks to next request!)
-- SET app.current_organization_id = '...';
```

---

## 4. Immutable Financial & Legal Ledgers

- **Never mutate balances in place** as the sole source of truth. Model money movement as an append-only double-entry ledger (`journal_entries` + `ledger_postings`) with `REVOKE UPDATE, DELETE` from `app_role`.
- **Correct mistakes with reversing entries** linked via `reverses_entry_id`, never `UPDATE`/`DELETE`.
- **Snapshot point-in-time document data** (unit prices, tax rates, billing addresses, payee names) onto issued invoices and contracts; never join mutable reference tables to render historical legal documents.
- Use `tstzrange` + GiST exclusion constraints (or PG 18 `WITHOUT OVERLAPS`) for disjoint effective-date rate schedules.

```sql
-- DO: Append-only double-entry ledger with idempotency and reversal pointer
CREATE TABLE journal_entries (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
    idempotency_key TEXT NOT NULL,
    reverses_entry_id UUID REFERENCES journal_entries(id) ON DELETE RESTRICT,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uq_journal_entries_org_idempotency UNIQUE (organization_id, idempotency_key)
);

CREATE TABLE ledger_postings (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
    journal_entry_id UUID NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
    account_id UUID NOT NULL,
    amount_cents BIGINT NOT NULL, -- +credit / -debit; verify SUM = 0 via deferred constraint trigger
    currency_code TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
REVOKE UPDATE, DELETE ON journal_entries, ledger_postings FROM app_role;

-- DON'T: Destructive balance overwrite
-- UPDATE accounts SET balance_cents = balance_cents - 5000 WHERE id = $1;
```

---

## 5. Soft Delete vs Hard Delete + Archive Table

| Pattern | Table Bloat | Query Safety | FK Cascades | Uniqueness | Best For |
|---|---|---|---|---|---|
| Hard Delete + `AFTER DELETE` JSONB Archive | Low | Clean (no leaked tombstones) | Native `CASCADE`/`RESTRICT` | Native `UNIQUE` | Default for compliance, auditability, lean OLTP |
| Soft Delete (`deleted_at timestamptz`) | High | Error-prone (`WHERE deleted_at IS NULL` everywhere) | Broken on `UPDATE` | Requires partial index `WHERE deleted_at IS NULL` | Only when user-facing "Trash / Undo" is a product feature |

```sql
-- DO (Default): Hard delete + immutable JSONB archive trigger
CREATE TABLE deleted_records (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    row_data JSONB NOT NULL
);

CREATE OR REPLACE FUNCTION archive_deleted_row() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO deleted_records (table_name, record_id, row_data)
    VALUES (TG_TABLE_NAME, OLD.id::text, to_jsonb(OLD));
    RETURN OLD;
END;
$$;

-- DO (Only when Trash/Undo is required): Partial unique index
CREATE UNIQUE INDEX uq_users_org_email_active
    ON users (organization_id, lower(email))
    WHERE deleted_at IS NULL;
```

---

## 6. Concurrency, Idempotency & Deadlock Prevention

| Pattern | Mechanism | Best For | Failure Mode & Mitigation |
|---|---|---|---|
| Atomic Upsert | `INSERT ... ON CONFLICT (...) DO NOTHING / DO UPDATE` | Webhook dedupe, idempotent writes | Guard `DO UPDATE` with `WHERE target.col IS DISTINCT FROM EXCLUDED.col` to prevent MVCC bloat |
| Idempotency Keys | `UNIQUE (organization_id, idempotency_key)` + `params_hash` + cached response | Payment APIs, external side effects | Return 400/422 if same key has different `params_hash`; replay cached response if `completed`; 409 if `processing` |
| Optimistic Locking | `version INT` + `WHERE id = $1 AND version = $2` | Low-contention UI edits | 0 rows affected -> return 409 Conflict |
| Transactional Outbox | `SELECT ... FOR UPDATE SKIP LOCKED` in CTE `UPDATE ... RETURNING` | Reliable async jobs, event publishing | Commit claim before external I/O; run stale-lease janitor for crashed workers; consumers must be idempotent |
| Deadlock Prevention | Deterministic `ORDER BY id ASC`, `FOR NO KEY UPDATE`, short transactions | Multi-row transfers/updates | Never hold DB transactions across HTTP/RPC calls; set `lock_timeout` and `idle_in_transaction_session_timeout` |

```sql
-- DO: Transactional outbox worker claim (commit before calling Stripe/SQS/HTTP)
WITH claimed AS (
    SELECT id
    FROM outbox_events
    WHERE status = 'PENDING' AND available_at <= now()
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT 50
)
UPDATE outbox_events o
SET status = 'PROCESSING',
    locked_at = now(),
    attempts = o.attempts + 1
FROM claimed c
WHERE o.id = c.id
RETURNING o.*;

-- DON'T: Holding a row lock across an external Stripe API call
-- BEGIN; SELECT * FROM payments WHERE id = $1 FOR UPDATE; -- <HTTP call to Stripe> -- COMMIT;
```

---

## 7. PII Classification, GDPR Erasure, KMS Encryption & Roles

| Erasure Strategy | Backups & Replicas Covered? | Referential Integrity | Searchability | Best For |
|---|---|---|---|---|
| In-Place Anonymization (`UPDATE` to NULL/redacted) | No (plaintext stays until backup expiry) | Preserved | Lost | Standard SaaS with short backup retention (7-30 days) |
| Tombstone Stubs | No | Preserved for financial/tax FKs | Lost | Legal/financial records requiring 7-year history |
| Crypto-Shredding (KMS Envelope + per-user/tenant DEK) | Yes (destroying DEK renders backups unrecoverable per GDPR Recital 26) | Preserved | Via HMAC blind index (nullify on erasure) | Regulated enterprise SaaS, long-lived backups/warehouses |

- **KMS Envelope Encryption:** Encrypt sensitive values in memory with AES-256-GCM (random nonce + AAD binding `organization_id` and `record_id` to block ciphertext transplantation), storing `*_ciphertext BYTEA` + `*_edk BYTEA`. Plaintext DEKs never hit disk.
- **Blind Indexes:** Store `email_blind_index TEXT` computed as `HMAC-SHA256(kms_pepper, organization_id || ':' || lower(trim(email)))` for exact-match lookups without cross-tenant correlation.
- **Repo House-Rule Precedence (BidChex):** Register every PII column in `src/account-erasure/pii-registry.ts` and every KMS-encrypted column (`*_ciphertext`, `*_edk`, `*_encrypted_data_key`, `encrypted_*`) in `src/common/security/encrypted-columns.ts` (never expose in DTOs or `scripts/**/*.sql`).
- **Least-Privilege Roles:** Never run apps as superuser, RDS master, or table owner. Split `migration_role` (DDL/owner), `app_role` (DML only, `NOSUPERUSER NOINHERIT NOBYPASSRLS`), and `readonly_role` (`SELECT` only), `REVOKE CREATE ON SCHEMA public FROM PUBLIC`, and pin `search_path`.

```sql
-- DO: Least-privilege role split
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE ROLE migration_role WITH NOLOGIN;
CREATE ROLE app_role WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE readonly_role WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

ALTER DEFAULT PRIVILEGES FOR ROLE migration_role IN SCHEMA app
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_role;
ALTER DEFAULT PRIVILEGES FOR ROLE migration_role IN SCHEMA app
    GRANT SELECT ON TABLES TO readonly_role;
ALTER ROLE app_role SET search_path TO app;
```

---

## 8. Declarative Partitioning: When It Helps vs Hurts

| Signal | Partition? | Rationale |
|---|---|---|
| Table < 50 GB, no bulk time-based retention drops | **No** | Adds planning overhead and unique-key constraints with zero runtime gain |
| Audit/event/webhook tables with fixed retention (90d, 1y) | **Yes (RANGE by time)** | `DETACH PARTITION CONCURRENTLY` + `DROP TABLE` is O(1) with zero `DELETE` bloat or vacuum storms |
| Table > 50-100 GB where active indexes exceed RAM | **Yes (RANGE or bounded HASH)** | Keeps hot partition indexes in `shared_buffers` and bounds `VACUUM` time |
| Unbounded per-tenant LIST partitioning (1,000+ tenants) | **No** | Recreates catalog/planner bloat; use leading `organization_id` indexes or Citus |
| Queries omit the partition key | **No (or redesign)** | Disables partition pruning and scans every partition |

**Critical constraints:**
- PostgreSQL has **no global unique indexes** across partitions: every `PRIMARY KEY` and `UNIQUE` constraint MUST include all partition key columns (e.g., `PRIMARY KEY (id, created_at)`).
- `DETACH PARTITION ... CONCURRENTLY` (PG 14+) takes `SHARE UPDATE EXCLUSIVE` (non-blocking), must run **outside** an explicit `BEGIN...COMMIT` block, and **fails if a `DEFAULT` partition exists**.

```sql
-- DO: Non-blocking retention drop (outside transaction block, no DEFAULT partition)
ALTER TABLE audit_log DETACH PARTITION audit_log_2025_01 CONCURRENTLY;
DROP TABLE audit_log_2025_01;

-- DON'T: Bulk DELETE on a 200M-row audit table (causes WAL storms, bloat, vacuum lag)
-- DELETE FROM audit_log WHERE created_at < now() - INTERVAL '1 year';
```

---

## Authoritative Sources
- PostgreSQL Docs, Row Security Policies: https://www.postgresql.org/docs/current/ddl-row-security.html
- PostgreSQL Docs, Table Partitioning: https://www.postgresql.org/docs/current/ddl-partitioning.html
- PostgreSQL Docs, Explicit Locking & Deadlocks: https://www.postgresql.org/docs/current/explicit-locking.html
- PostgreSQL Docs, `INSERT ... ON CONFLICT`: https://www.postgresql.org/docs/current/sql-insert.html
- AWS Well-Architected SaaS Lens: https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/index.html
- AWS Database Blog, Multi-Tenant Data Isolation with PostgreSQL RLS: https://aws.amazon.com/blogs/database/multi-tenant-data-isolation-with-postgresql-row-level-security/
- Stripe Engineering, Idempotency & Ledger Design: https://stripe.com/blog/idempotency , https://stripe.com/blog/ledger-stripe-system-for-tracking-and-validating-money-movement
- Citus / Microsoft, Multi-Tenant SaaS Data Modeling: https://docs.citusdata.com/en/stable/use_cases/multi_tenant.html
- Brandur Leach, Soft Deletion Probably Isn't Worth It: https://brandur.org/soft-deletion
