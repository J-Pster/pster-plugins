# Authoritative PostgreSQL and Engineering Sources

Deduplicated list of primary official documentation and production engineering references backing `postgres-architect`.

## PostgreSQL Official Documentation and Wiki

- PostgreSQL Wiki, Don't Do This: https://wiki.postgresql.org/wiki/Don't_Do_This
- PostgreSQL 18 Release Notes (`uuidv7()`, virtual generated columns, `WITHOUT OVERLAPS`, `NOT NULL NOT VALID`, default `BUFFERS`): https://www.postgresql.org/docs/18/release-18.html
- PostgreSQL 18 Constraints (Temporal PK/FK, Exclusion, `UNIQUE NULLS NOT DISTINCT`): https://www.postgresql.org/docs/18/ddl-constraints.html
- PostgreSQL 18 Generated Columns (`VIRTUAL` vs `STORED`): https://www.postgresql.org/docs/18/ddl-generated-columns.html
- PostgreSQL 18 UUID Functions (`uuidv7()`): https://www.postgresql.org/docs/18/functions-uuid.html
- PostgreSQL 18 Date/Time Types and Time Zones: https://www.postgresql.org/docs/18/datatype-datetime.html
- PostgreSQL 18 Numeric Types (`numeric` vs `money` vs `float`): https://www.postgresql.org/docs/18/datatype-numeric.html
- PostgreSQL 18 TOAST and Compression (`pglz` vs `lz4`): https://www.postgresql.org/docs/18/storage-toast.html
- PostgreSQL 17 JSON Functions and `JSON_TABLE`: https://www.postgresql.org/docs/17/functions-json.html
- PostgreSQL Multicolumn Indexes: https://www.postgresql.org/docs/current/indexes-multicolumn.html
- PostgreSQL Index-Only Scans and Covering Indexes: https://www.postgresql.org/docs/current/indexes-index-only-scans.html
- PostgreSQL Partial Indexes: https://www.postgresql.org/docs/current/indexes-partial.html
- PostgreSQL Indexes on Expressions: https://www.postgresql.org/docs/current/indexes-expressional.html
- PostgreSQL Index Types (B-tree, GIN, GiST, BRIN, Hash): https://www.postgresql.org/docs/current/indexes-types.html
- PostgreSQL Heap-Only Tuples (HOT): https://www.postgresql.org/docs/current/storage-hot.html
- PostgreSQL Visibility Map: https://www.postgresql.org/docs/current/storage-vm.html
- PostgreSQL Routine Vacuuming and XID Wraparound: https://www.postgresql.org/docs/current/routine-vacuuming.html
- PostgreSQL Explicit Locking and Deadlocks: https://www.postgresql.org/docs/current/explicit-locking.html
- PostgreSQL `ALTER TABLE`: https://www.postgresql.org/docs/current/sql-altertable.html
- PostgreSQL `CREATE INDEX` (`CONCURRENTLY`): https://www.postgresql.org/docs/current/sql-createindex.html
- PostgreSQL `ALTER TYPE`: https://www.postgresql.org/docs/current/sql-altertype.html
- PostgreSQL `INSERT ... ON CONFLICT`: https://www.postgresql.org/docs/current/sql-insert.html
- PostgreSQL Row Security Policies (RLS): https://www.postgresql.org/docs/current/ddl-row-security.html
- PostgreSQL Declarative Table Partitioning: https://www.postgresql.org/docs/current/ddl-partitioning.html

## Zero-Downtime Migrations and Locking

- Strong Migrations (`ankane/strong_migrations`): https://github.com/ankane/strong_migrations
- Squawk PostgreSQL Migration Linter Rules: https://squawkhq.com/docs/rules
- GitLab Database Development Guidelines: https://docs.gitlab.com/development/database/
- GitLab Avoiding Downtime in Migrations: https://docs.gitlab.com/development/database/avoiding_downtime_in_migrations.html
- GitLab Migration Style Guide: https://docs.gitlab.com/development/database/migration_style_guide.html
- GitLab Batched Background Migrations: https://docs.gitlab.com/development/database/batched_background_migrations.html
- GoCardless, Zero-Downtime Postgres Migrations: https://gocardless.com/blog/zero-downtime-postgres-migrations-the-hard-parts/

## Indexing, Query Plans, and Deletion Patterns

- Use The Index, Luke: https://use-the-index-luke.com/
- Cybertec PostgreSQL Technical Blog: https://www.cybertec-postgresql.com/
- Crunchy Data PostgreSQL Engineering Blog: https://www.crunchydata.com/blog
- pgMustard Query Plan Guides: https://www.pgmustard.com/
- Brandur Leach, Soft Deletion Probably Isn't Worth It: https://brandur.org/soft-deletion
- Brandur Leach, Easy Alternative Soft Deletion (`deleted_record_insert`): https://brandur.org/fragments/deleted-record-insert

## Multi-Tenancy, Financial Ledgers, and Idempotency

- AWS Well-Architected SaaS Lens: https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/index.html
- AWS Database Blog, Multi-Tenant Data Isolation with PostgreSQL RLS: https://aws.amazon.com/blogs/database/multi-tenant-data-isolation-with-postgresql-row-level-security/
- Citus / Microsoft Multi-Tenant SaaS Data Modeling: https://docs.citusdata.com/en/stable/use_cases/multi_tenant.html
- Stripe Engineering, Designing Robust and Predictable APIs with Idempotency: https://stripe.com/blog/idempotency
- Stripe Engineering, Ledger: Tracking and Validating Money Movement: https://stripe.com/blog/ledger-stripe-system-for-tracking-and-validating-money-movement

## TypeORM and Agent Skill Architecture

- TypeORM Official Documentation: https://typeorm.io
- TypeORM GitHub Repository and Issues: https://github.com/typeorm/typeorm
- Agent Skills Specification: https://agentskills.io
- Anthropic Platform Documentation: https://platform.claude.com
- Anthropic Engineering, Equipping Agents for the Real World with Agent Skills: https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
