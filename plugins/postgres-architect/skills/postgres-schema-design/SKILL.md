---
name: postgres-schema-design
description: Design PostgreSQL tables, keys, types, enums, constraints, and multi-tenant domain schemas following repo doctrine.
disable-model-invocation: true
user-invocable: false
---

# PostgreSQL Schema Design

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill\'s folder (on non-Claude harnesses, resolve `references/` and `scripts/` relative to this `SKILL.md`).

Apply Universal PostgreSQL Enterprise Doctrine first. **Repo house rules always win over generic defaults** when they conflict. For example, in BidChex: `.claude/rules/database-schema-approval.md` RULE 0 requires owner approval via `AskUserQuestion (or ask in plain text in harnesses without it)` (`Approve as proposed`) before writing any entity or migration; primary keys are UUID; `CHECK` constraints are banned for business rules (`bidchex/no-check-constraint`); migrations are TypeORM-only; PII and KMS columns must be registered.

## Workflow

### 1. Check Repo House Rules and Existing Schema First
1. Read the repo's schema governance rules, linter config, and database `AGENTS.md` before designing.
2. Check approval gates (e.g., RULE 0: subagents and proposals never write entities or migrations until the owner approves the exact design).
3. Inspect existing tables in the same domain. Prefer extending a clean existing table only when cardinality is strictly 1:1 and lifecycle matches; create a new table when lifecycle, write frequency, or ownership differs.
4. Check cross-repo consumers before changing any existing table (hand-copied entities such as `bidchex-qbwc-soap`'s 15 tables, lambdas, read replicas, ETL/BI views).

### 2. Define the Domain Contract
State these seven facts before choosing columns:
- **Row meaning (1 sentence):** "One row represents `<exact domain fact>`."
- **Writers and readers:** Which services, jobs, webhooks, or UIs write and read it.
- **Lifecycle and retention:** States, immutability, archival, or legal retention window (e.g., 7 years for financial records).
- **Cardinality:** Now vs 3 years (1:1, 1:N, N:M, expected rows per tenant and total).
- **Tenant boundary:** Tenant-owned (`organization_id NOT NULL` + FK + leading index) or explicitly global (must justify and allowlist if repo requires it).
- **Sensitivity:** Money, legal evidence, Direct/Indirect PII, or KMS-encrypted secrets.
- **External IDs:** Third-party provider keys (Stripe, Twilio, UniFi, QuickBooks) and their uniqueness scope.

### 3. Map Access Patterns First
List 3 to 8 concrete queries the application will run, with filters, sort order, and expected frequency, plus 1-year row volume and retention:
- Every proposed index must map to a listed query or to a foreign key delete/update scan.
- Do not add speculative indexes. Lead tenant-scoped indexes with `organization_id`.
- Every foreign key must be the leading column of an index (PostgreSQL does not auto-index FKs).

### 4. Compare at Least Two Design Alternatives
Never jump to the first schema. Evaluate at least two viable shapes on the key trade-off axes:

| Decision Axis | Option A (Default) | Option B (When Justified) |
|---|---|---|
| Table shape | Narrow core table + 1:1 side table for cold/wide columns | Single table only if columns share lifecycle and stay narrow |
| Value sets | `text` + named `CHECK` (or native enum if repo bans `CHECK`) | Lookup table + FK when values carry metadata, i18n, or admin edits |
| Flexible data | Typed columns for queried, joined, or constrained attributes | `jsonb` (with LZ4 TOAST) only for sparse metadata or raw provider payloads |
| History | Append-only ledger / history table for money, legal, or audits | Current-state mutable table only for non-audited operational state |
| Deletion | Hard delete + `AFTER DELETE` JSONB archive table | Soft delete (`deleted_at`) + partial unique index only for user Trash/Undo |

### 5. Run the 10-Scenario Future Stress Test
Test the preferred design against all 10 scenarios and record any schema adjustment:
1. **Second consumer:** Another feature, worker, or API reads this table. Are names domain-level rather than UI-specific?
2. **Cardinality flip:** Does a 1:1 become 1:N, or 1:N become N:M, without rewriting primary keys?
3. **100x scale and retention:** How do index size, autovacuum, and purging behave at 100x rows? Is range partitioning needed (>50-100 GB or bulk time drops)?
4. **Retries, races, and idempotency:** What happens on duplicate webhooks, double-clicks, or concurrent workers? Which `UNIQUE` constraint or lock prevents corruption?
5. **Parent deletion:** What is the exact `ON DELETE` behavior (`RESTRICT`, `CASCADE`, `SET NULL`) for every FK, and is the FK indexed?
6. **Historical audit:** If a price, address, or user name changes later, do past invoices/decisions stay intact via snapshots?
7. **Time, timezones, and DST:** Are instants `timestamptz` (`*_at`), calendar dates `date` (`*_date`), and future local schedules `timestamp` + IANA timezone?
8. **Second external provider:** If Stripe/Twilio/QBO is joined by a second provider, do provider columns isolate cleanly?
9. **Rolling deploy:** Can the change roll out with expand-and-contract (nullable/default first, backfill separately, enforce later) without breaking running code?
10. **Clean removal and GDPR:** Can a tenant or user be erased/anonymized cleanly without breaking financial FKs or leaving PII behind?

### 6. Red-Team Checklist and Proposal Output
Verify every item before presenting the design:
- [ ] Primary key follows repo rule (UUID/UUIDv7 vs `BIGINT GENERATED ALWAYS AS IDENTITY`); never random UUIDv4 on >10M-row write-heavy tables without justification.
- [ ] No `float`/`real`/`double precision`/`money` for money or rates; use `bigint` minor units (`*_cents`) + currency or `numeric(p,s)`.
- [ ] No `char(n)`, no `timestamp` without time zone for instants, no `timetz`, no polymorphic `*_type` + `*_id`, no EAV.
- [ ] Booleans are `NOT NULL` with explicit defaults and positive prefixes (`is_`, `has_`, `can_`, `should_`).
- [ ] Multi-tenant tables carry `organization_id NOT NULL`, FK to `organizations`, leading `organization_id` index, and composite FKs `(organization_id, parent_id)` where cross-tenant linkage must be impossible.
- [ ] All constraints and indexes carry explicit names (`idx_`, `uq_`, `FK_`), and soft-deleted unique keys use partial indexes (`WHERE deleted_at IS NULL`).
- [ ] PII columns and KMS-encrypted columns are mapped to repo registries (`pii-registry.ts`, `encrypted-columns.ts` in BidChex).

Present the design in this exact structure:
1. **Domain Contract** (7 bullets from Step 2)
2. **Access Patterns & Volume** (query table + 1-year row/retention estimate)
3. **Alternatives Considered** (2+ options with trade-offs and chosen option)
4. **Proposed Schema** (tables, columns, types, nullability, defaults, PK/FK/`ON DELETE`, indexes, unique keys, explicit names)
5. **10-Scenario Stress-Test Notes** (only scenarios that shaped the design or carry residual risk)
6. **House-Rules, PII/KMS & Cross-Repo Impact** (approval gate, registry updates, downstream repos)

## Deep Technical References
- `${CLAUDE_SKILL_DIR}/references/types-and-keys.md` - Primary keys (UUIDv7 vs BIGINT IDENTITY vs UUIDv4), strings, money/numerics, temporal/DST/ranges/PG 18 `WITHOUT OVERLAPS`, enums vs lookup vs CHECK, JSONB/TOAST/LZ4, NULL/3-valued logic, and polymorphic/EAV replacements.
- `${CLAUDE_SKILL_DIR}/references/multitenancy-and-patterns.md` - Shared-schema vs schema/DB-per-tenant, composite FKs, RLS and PgBouncer pitfalls, immutable ledgers, soft vs hard delete, concurrency/idempotency/outbox, PII/GDPR/KMS/blind indexes, least-privilege roles, and declarative partitioning.
