---
name: postgres-schema-review
description: Run read-only PostgreSQL schema and migration reviews with lock-safety scanners, cross-repo checks, and P0-P3 findings.
disable-model-invocation: true
user-invocable: false
---

# PostgreSQL Schema and Migration Review

> **Paths:** `${CLAUDE_SKILL_DIR}` is this skill\'s folder (on non-Claude harnesses, resolve `references/` and `scripts/` relative to this `SKILL.md`).

Read-only adversarial review of PostgreSQL schema changes, TypeORM entities, and
migrations. Never edit entities, SQL, or migrations while running this skill.

## Doctrine Precedence

1. **Repo House Rules Win:** If the repository defines schema governance rules
   (for example, BidChex's `.claude/rules/database-schema-approval.md` RULE 0,
   `bidchex-backend/src/database/AGENTS.md`, UUID PKs, no `CHECK` for business
   rules, TypeORM-only migrations, `pii-registry.ts`, `encrypted-columns.ts`),
   enforce those rules first.
2. **Universal PostgreSQL Enterprise Doctrine:** For everything not overridden
   by repo house rules, enforce zero-downtime lock safety, `timestamptz`, exact
   money types (`bigint` cents or `numeric`), `jsonb`, indexed foreign keys,
   explicit `ON DELETE`, tenant isolation, and Expand-and-Contract evolution.

## Review Workflow (Run in Order)

### Step 1: Run Deterministic Scanners

Run both zero-dependency scanners on all changed or target paths before reading
prose or forming opinions:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/migration-safety-scan.mjs" <migration-paths...> --json
node "${CLAUDE_SKILL_DIR}/scripts/entity-architecture-scan.mjs" <entity-or-ddl-paths...> --json
```

Use `--fail-on warn` for strict PR gates, or default `--fail-on error`.
Inline suppressions (`pg-scan:ignore <rule>`) must be inspected and challenged
if no justification is present.

### Step 2: Check Cross-Repo Consumers

Before signing off on any rename, drop, type change, enum edit, or nullability
tightening, grep every sibling repo that queries the same PostgreSQL cluster:

| Consumer Type | What to Check | Failure Mode |
|---|---|---|
| Hand-copied foreign ORM stubs (e.g., `bidchex-qbwc-soap` `entities/foreign/` covering 15 backend tables + `gl_accounts_type_enum`) | Column names, types, enum values, nullability | Silent runtime query failure; zero build-time CI warning |
| Raw-SQL workers and Lambdas (e.g., `bidchex-*-lambdas`, `bidchex-notification-processor`) | `SELECT`/`INSERT`/`UPDATE` column lists, table names, joins | Runtime SQL error during rolling deploy |
| Registries and security specs (e.g., `pii-registry.ts`, `encrypted-columns.ts`) | New PII or KMS-encrypted columns registered | Broken erasure compliance or secret leakage |

### Step 3: Dispatch Fresh-Context Read-Only Agents

Launch read-only subagents with clean context (pass only the diff, target files,
scanner JSON output, and relevant house-rules paths):

- **`schema-skeptic`**: Reviews entity and DDL diffs for data modeling flaws,
  tenant isolation gaps, missing indexes, polymorphic associations, wide tables,
  money/time/type traps, and PII/KMS registration gaps.
- **`migration-lock-auditor`**: Reviews migration SQL for lock modes, Lock Queue
  Amplification (`lock_timeout`), rolling-deploy Expand-and-Contract safety,
  `CONCURRENTLY` outside transactions, `NOT VALID` + `VALIDATE`, volatile
  defaults, table-rewriting `ALTER COLUMN TYPE`, and mixed DDL+DML.

### Step 4: Report Findings Strictly by Severity

Merge scanner findings, cross-repo checks, and agent verdicts into one
deduplicated report ordered `P0` -> `P3`. Cite exact `file:line`, lock mode or
failure mechanism, and concrete fix for every finding.

| Severity | Scope | Action |
|---|---|---|
| **P0** | Data loss (`DROP`+`ADD` rename, `CASCADE` on financial/audit history), cross-tenant leak / missing tenant scope, production lock outage (`ACCESS EXCLUSIVE` rewrite, non-concurrent index, missing `lock_timeout`, `TRUNCATE`/`VACUUM FULL`), unregistered KMS secret | **Block merge.** Must fix before deploy. |
| **P1** | Data integrity bugs (`timestamp` without tz, `float`/`money`, `json` vs `jsonb`, nullable/defaultless boolean), unindexed FK, missing `ON DELETE`, uncoordinated cross-repo breakage, missing RULE 0 approval | **Block merge** unless owner explicitly accepts risk. |
| **P2** | Performance and operability (bloat / wide table > 25 cols, `fk-without-not-valid`, `set-not-null-direct`, `data-dml-in-migration`, `enum-add-value-and-use`, missing `statement_timeout` reset) | **Fix in PR** or track with concrete follow-up. |
| **P3** | Naming and consistency (`varchar(255)` cargo-culting, polymorphic `*_type`/`*_id`, missing explicit `@Entity('name')`, constraint prefix drift) | **Advisory** unless repo lint fails on it. |

## Scanner Rule Reference

- **Migration scanner (`migration-safety-scan.mjs`):** `drop-add-rename`,
  `non-concurrent-index`, `concurrent-index-in-transaction`,
  `fk-without-not-valid`, `set-not-null-direct`, `alter-column-type`,
  `volatile-default`, `destructive-lock-statement`, `enum-add-value-and-use`,
  `data-dml-in-migration`, `cascade-delete-fk`.
- **Entity scanner (`entity-architecture-scan.mjs`):** `timestamp-without-tz`,
  `float-or-money-type`, `json-not-jsonb`, `unindexed-foreign-key`,
  `missing-on-delete`, `varchar-255-default`, `polymorphic-association`,
  `table-inheritance`, `boolean-nullable-or-no-default`, `wide-table`,
  `missing-explicit-entity-name`.

## Hard Boundaries

- **Never edit schema, entities, or migrations** inside this review skill.
- **Never waive a P0 or repo RULE 0 requirement** without explicit owner
  approval in the current conversation.
- **Never trust migration SQL without checking `up()` line by line** (ORMs
  silently emit `DROP`+`ADD` renames and phantom FK drops).
