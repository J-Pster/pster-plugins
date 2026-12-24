# TypeORM + PostgreSQL Production Pitfalls & Fixes

## Table of Contents
1. [Repo House-Rules Precedence](#1-repo-house-rules-precedence)
2. [Migration Generation Pitfalls](#2-migration-generation-pitfalls)
   - [2.1 DROP + ADD Column Rename Trap](#21-drop--add-column-rename-trap)
   - [2.2 Phantom FK, Index & Enum Churn](#22-phantom-fk-index--enum-churn)
   - [2.3 varchar(255) & timestamp (No TZ) Defaults](#23-varchar255--timestamp-no-tz-defaults)
   - [2.4 bigint and numeric/decimal Returned as JS Strings](#24-bigint-and-numericdecimal-returned-as-js-strings)
   - [2.5 transaction = false for CONCURRENTLY and Enum ADD VALUE](#25-transaction--false-for-concurrently-and-enum-add-value)
   - [2.6 synchronize: true Prohibition](#26-synchronize-true-prohibition)
3. [Runtime Query & Transaction Pitfalls](#3-runtime-query--transaction-pitfalls)
   - [3.1 save() SELECT+UPDATE Race & Field Clobbering](#31-save-selectupdate-race--field-clobbering)
   - [3.2 eager: true, N+1 & Cartesian Product Explosion](#32-eager-true-n1--cartesian-product-explosion)
   - [3.3 Missing Transaction EntityManager Propagation](#33-missing-transaction-entitymanager-propagation)
4. [Quick Decision Tables](#4-quick-decision-tables)
5. [Sources](#5-sources)

---

## 1. Repo House-Rules Precedence

Universal PostgreSQL + TypeORM doctrine applies everywhere. Where a repository defines stricter
house rules (for example, BidChex's RULE 0 owner approval, `typeorm:generate` only, `idx_`/`uq_`/`FK_`
prefix rules, `bidchex/no-data-in-migration`, `bidchex/no-check-constraint`, or `bigint` `*_cents`),
follow the repository's rules first.

---

## 2. Migration Generation Pitfalls

`typeorm migration:generate` diffs TypeScript entity metadata against live PostgreSQL catalog
introspection. Always treat its output as an **untrusted draft** and read every SQL statement line by line.

### 2.1 `DROP` + `ADD` Column Rename Trap

TypeORM has no rename-detection heuristic. Renaming a column generates `DROP COLUMN` + `ADD COLUMN`,
destroying all production data in that column.

```sql
-- DON'T: Default typeorm migration:generate output on column rename (DATA LOSS)
ALTER TABLE "users" DROP COLUMN "firstName";
ALTER TABLE "users" ADD "first_name" text;

-- DO (single-instance / maintenance window only):
ALTER TABLE "users" RENAME COLUMN "firstName" TO "first_name";

-- DO (zero-downtime rolling deploy): Expand-and-Contract across deploys
-- Migration 1: ADD COLUMN "first_name" text;
-- App v2: dual-write both, read COALESCE(first_name, "firstName") + out-of-band backfill
-- App v3: read/write only first_name, remove "firstName" from entity
-- Migration 2: DROP COLUMN "firstName";
```

### 2.2 Phantom FK, Index & Enum Churn

Without explicit names, TypeORM hashes table and column names with SHA1 (`FK_...`, `IDX_...`).
Metadata ordering shifts or catalog normalization differences cause `migration:generate` to emit
endless phantom `DROP CONSTRAINT`/`ADD CONSTRAINT` and `DROP INDEX`/`CREATE INDEX` loops.

**Mandatory naming rules:**
- Explicit table name on `@Entity('plural_snake_case')` and column name on every `@Column({ name: '...' })`.
- Explicit name on every `@Index('idx_...', [...])`, `@Unique('uq_...', [...])`, and `@JoinColumn({ name: '...', foreignKeyConstraintName: 'FK_...' })`.
- Never use `unique: true` on `@Column` (generates an unnamed constraint); use class-level `@Unique` or `@Index(..., { unique: true })`.
- Always set explicit `onDelete: 'RESTRICT' | 'CASCADE' | 'SET NULL'` on every owning `@ManyToOne`/`@OneToOne` (omitting it silently defaults to `NO ACTION`).
- Never set `enumName` equal to TypeORM's default `<table>_<column>_enum` (TypeORM reads default enum names back as `undefined` and emits infinite `DROP TYPE`/`CREATE TYPE` loops). Omit `enumName` or pick a distinct domain name.
- Never put `::jsonb` casts inside JSONB defaults (`default: () => "'[]'"`, not `"'[]'::jsonb"`), or TypeORM will emit spurious `SET DEFAULT` diffs on every run.
- Partial indexes with complex `WHERE` predicates drift because Postgres normalizes predicates in `pg_indexes`. Author complex partial/expression indexes carefully and verify `schema:diff` stays clean.

```ts
// DON'T: Unnamed FK/index, implicit onDelete, default-colliding enumName
@Entity()
export class Post {
  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Index({ unique: true })
  @Column({ unique: true })
  slug: string;

  @Column({ type: 'enum', enum: PostStatus, enumName: 'post_status_enum' })
  status: PostStatus;
}

// DO: Explicit entity, column, index, FK names, and onDelete
@Entity('posts')
@Index('idx_posts_user_id', ['userId'])
@Unique('uq_posts_slug', ['slug'])
export class Post {
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_posts_user_id' })
  user: User;

  @Column({ name: 'slug', type: 'text' })
  slug: string;

  @Column({ name: 'status', type: 'enum', enum: PostStatus })
  status: PostStatus;
}
```

### 2.3 `varchar(255)` & `timestamp` (No TZ) Defaults

- **`varchar` drift:** Bare `@Column()` on a `string` emits unbounded `character varying` in Postgres, while mixing `varchar(255)` and `text` triggers unnecessary `ALTER COLUMN` diffs. Prefer `type: 'text'` unless an external protocol requires a fixed width.
- **`timestamp` without time zone:** Bare `@Column()` on a `Date`, or bare `@CreateDateColumn()` / `@UpdateDateColumn()` / `@DeleteDateColumn()`, defaults to `timestamp without time zone`. `node-postgres` interprets those using the Node process or session timezone, causing silent DST and clock-skew bugs.

```ts
// DON'T: Defaults to `timestamp without time zone` and unbounded `character varying`
@Column()
scheduledAt: Date;

@CreateDateColumn()
createdAt: Date;

// DO: Explicit `timestamptz` on every instant column
@Column({ name: 'scheduled_at', type: 'timestamptz' })
scheduledAt: Date;

@CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
createdAt: Date;
```

### 2.4 `bigint` and `numeric`/`decimal` Returned as JS Strings

JavaScript `number` is an IEEE-754 double (safe integers only up to `2^53 - 1`) and cannot represent
exact base-10 decimals. `node-postgres` (`pg`) returns `int8` (`bigint`, OID 20) and `numeric`/`decimal`
(OID 1700) as **strings** at runtime even if the TypeScript property is typed as `: number`.
That causes silent string concatenation (`"100" + 50 === "10050"`) or `NaN`.

```ts
// DON'T: Lies to TypeScript; runtime value from pg is a string
@Column({ name: 'amount_cents', type: 'bigint' })
amountCents: number;

// DO: Type as string (or use a ValueTransformer / BigInt / decimal library)
@Column({ name: 'amount_cents', type: 'bigint' })
amountCents: string;

@Column({ name: 'tax_rate', type: 'numeric', precision: 8, scale: 6 })
taxRate: string;
```
Avoid global `pg.types.setTypeParser(20, Number)` unless you can prove no `bigint` in the entire
database will ever exceed `Number.MAX_SAFE_INTEGER`.

### 2.5 `transaction = false` for `CONCURRENTLY` and Enum `ADD VALUE`

Postgres forbids `CREATE INDEX CONCURRENTLY` and `DROP INDEX CONCURRENTLY` inside `BEGIN ... COMMIT`.
TypeORM wraps every migration in a transaction by default.

- Set `public transaction = false;` on the `MigrationInterface` class.
- **Isolate** the concurrent index in its own migration file so other DDL keeps transactional atomicity.
- If a concurrent build fails, check `pg_index.indisvalid = false` and `DROP INDEX CONCURRENTLY` before retrying.
- For `ALTER TYPE ... ADD VALUE`, commit the value in its own transaction/migration before any statement references it (PG12+ allows `ADD VALUE` in a tx, but forbids using the new value in the same tx).

```ts
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrdersOrgCreatedIdx1734000000000 implements MigrationInterface {
  public transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_orders_org_created" ON "orders" ("organization_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX CONCURRENTLY IF EXISTS "idx_orders_org_created"`,
    );
  }
}
```

### 2.6 `synchronize: true` Prohibition

`synchronize: true` runs destructive automatic schema diffing on every app boot. A branch switch,
entity rename, or metadata mismatch immediately executes `DROP COLUMN` or `DROP TABLE` against live
data with no review or rollback. Enforce `synchronize: false` in staging and production `DataSource`
configs (and via lint/CI checks).

---

## 3. Runtime Query & Transaction Pitfalls

### 3.1 `save()` `SELECT`+`UPDATE` Race & Field Clobbering

- `repo.save(entity)` executes a `SELECT` to check existence, then writes back the full in-memory
  entity. Two concurrent requests produce a **lost-update race** where the second write silently
  clobbers fields updated by the first.
- Passing an entity with unloaded relations or omitted `{ select: false }` columns into `save()`
  can nullify foreign keys or wipe hidden fields depending on cascade/hydration state.

**Fixes:**
- Use `repo.update(criteria, partial)` for targeted scalar updates (single `UPDATE`, no extra `SELECT`).
- Add `@VersionColumn()` on aggregate roots written with `save()` so TypeORM appends
  `WHERE id = $1 AND version = $2` and throws `OptimisticLockVersionMismatchError` on conflict.
  (Note: `repo.update()` does not auto-check `@VersionColumn`; include `version` in `criteria`.)

### 3.2 `eager: true`, N+1 & Cartesian Product Explosion

- **Ban `eager: true`:** It injects cascading `LEFT JOIN`s into every `find*()` call, inflating
  payloads, while `createQueryBuilder()` silently ignores `eager: true` (causing divergent behavior).
- **Ban lazy `Promise<T>` relations:** Iterating over entities triggers N+1 query storms.
- **Prevent Cartesian products:** TypeORM's default `relationLoadStrategy: 'join'` joins every
  requested relation in one SQL query. Loading 2+ `@OneToMany` or `@ManyToMany` collections
  multiplies rows ($M \times N$), spiking DB I/O, network bandwidth, and Node.js GC.

```ts
// DON'T: 1 SQL query returning (posts x memberships) duplicated rows
const users = await userRepo.find({
  relations: { posts: true, memberships: true },
});

// DO: Separate IN(...) queries per relation; zero row multiplication
const users = await userRepo.find({
  relations: { posts: true, memberships: true },
  relationLoadStrategy: 'query',
});
```

### 3.3 Missing Transaction `EntityManager` Propagation

TypeORM has **no ambient or thread-local transaction context**. Calling an injected repository
(`this.auditRepo`) or another service inside `dataSource.transaction(async (em) => ...)` runs on
the default pool **outside** the transaction. If a later step throws and rolls back, those detached
writes stay committed.

```ts
// DON'T: auditService uses its injected global repo and commits even on rollback
await this.dataSource.transaction(async (em) => {
  await em.save(Order, order);
  await this.auditService.record(order.id);
});

// DO: Pass EntityManager explicitly and derive repos from em.getRepository(...)
await this.dataSource.transaction(async (em) => {
  await em.save(Order, order);
  await this.auditService.record(order.id, em);
});
```

---

## 4. Quick Decision Tables

### Migration Authoring Strategy

| Change Type | `migration:generate`? | Required Action | `transaction = false`? |
| :--- | :---: | :--- | :---: |
| New table / additive column | Yes (as draft) | Verify explicit `idx_`/`uq_`/`FK_` names, `timestamptz`, `onDelete` | No |
| Column rename (rolling deploy) | No (edit draft) | Replace `DROP`+`ADD` with Expand-and-Contract | No |
| Production index (`CONCURRENTLY`) | Isolated migration | Put in its own file; check `pg_index.indisvalid` on retry | **Yes** |
| Enum `ADD VALUE` | Yes (isolated) | Commit in its own tx/migration before referencing new value | PG11: Yes; PG12+: No |

### Write & Relation Loading Strategy

| Scenario | Recommended TypeORM Pattern |
| :--- | :--- |
| Targeted scalar update (status, flag) | `repo.update(criteria, partial)` (with `version` guard if concurrent) |
| Full aggregate write with concurrency | `repo.save(entity)` + `@VersionColumn()` |
| Multi-step atomic write across services | `dataSource.transaction(async (em) => ...)` passing `em` to every callee |
| 1-to-1 / Many-to-1 or 1 collection | `relations` (default `join`) or `QueryBuilder` |
| 2+ `OneToMany` / `ManyToMany` collections | `relationLoadStrategy: 'query'` or separate targeted queries |

---

## 5. Sources
- TypeORM Documentation: Migrations, Relations, Locking, `relationLoadStrategy` (`https://typeorm.io`)
- PostgreSQL Official Docs: Date/Time Types & `CREATE INDEX CONCURRENTLY` (`https://www.postgresql.org/docs/current/`)
- `node-postgres` (`pg`) Type Parsing (`int8`/OID 20, `numeric`/OID 1700)
- TypeORM GitHub Issues: `enumName` phantom loops, `transaction = false`, `OptimisticLockVersionMismatchError` (`https://github.com/typeorm/typeorm`)
