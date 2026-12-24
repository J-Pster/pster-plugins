# PostgreSQL Data Types, Keys, Constraints & Modeling Reference (PG 16-18)

Universal PostgreSQL Enterprise Doctrine applies by default. **Repo house rules take precedence** where explicitly defined. For example, in BidChex (`bidchex-backend`):
- Primary keys use `@PrimaryGeneratedColumn('uuid')` (`bidchex/uuid-primary-key`).
- Business rules and cross-column invariants live in DTOs and services, not `@Check` constraints (`bidchex/no-check-constraint`).
- Money uses `bigint` in `*_cents` and rates/coordinates use `numeric(p,s)` (`bidchex/no-float-or-money-column`).
- Instants use `timestamptz` ending in `_at`; calendar dates use `date` ending in `_date` (never `_on`).
- Booleans are `NOT NULL` with explicit defaults and positive prefixes (`is_`, `has_`, `can_`, `should_`).
- JSONB defaults omit the `::jsonb` cast (`'{}'`, `'[]'`) to avoid TypeORM diff churn (`bidchex/jsonb-default-without-cast`).

---

## 1. Primary Keys: `BIGINT IDENTITY` vs `UUIDv7` vs `UUIDv4`

PostgreSQL stores heaps and B-tree indexes in 8 KB pages. Key order directly drives leaf fill factor, buffer-cache hit ratio, and post-checkpoint Write-Ahead Log (WAL) Full-Page Image (FPI) volume.

| Strategy | Width | B-Tree Insert Pattern | Leaf Density | Relative WAL/Row | Best For |
|---|---|---|---|---|---|
| `BIGINT GENERATED ALWAYS AS IDENTITY` | 8 B | Rightmost append | ~90% | 1.00x | Single-writer OLTP, high-throughput tables, narrow FKs (add a separate public UUID if IDs must not be enumerable) |
| `UUID` with `uuidv7()` (PG 18+) or app UUIDv7 | 16 B | Rightmost append (48-bit ms timestamp prefix) | ~90% | ~1.26x (width only) | Distributed/client-generated IDs, multi-region, repos mandating UUID PKs on high-write tables |
| `UUID` with `gen_random_uuid()` (v4) | 16 B | Random walk across all leaves | ~66-70% | 1.35x-2.3x+ (FPI storms) | Unguessable public tokens/secrets only; avoid on >10M-row write-heavy PKs |

**Why `IDENTITY` beats `serial`:** `serial`/`bigserial` is a legacy pseudo-type with sequence ownership and `GRANT` quirks. `GENERATED ALWAYS AS IDENTITY` is SQL-standard (PG 10+).

```sql
-- DO: Narrow internal PK + optional external handle (universal OLTP default)
CREATE TABLE orders (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    public_id UUID NOT NULL DEFAULT uuidv7(), -- PG 18 native UUIDv7
    CONSTRAINT uq_orders_public_id UNIQUE (public_id)
);

-- DO: Distributed or UUID-standard repo with time-ordered UUIDv7 (PG 18+ or app-generated)
CREATE TABLE ledger_events (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    payload JSONB NOT NULL
);

-- DON'T: Random UUIDv4 PK on high-write / >10M-row tables (50/50 page splits + FPI WAL bloat)
CREATE TABLE ledger_events_bad (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid()
);
```

---

## 2. Strings: `text` vs `varchar(n)` vs `char(n)`

| Type | Storage / Speed | Behavior | Guidance |
|---|---|---|---|
| `text` | Identical to `varchar` (varlena) | No arbitrary length cap | Default for all strings; pair with `CHECK (char_length(col) <= n)` or DTO validation when a cap is needed |
| `varchar(n)` | Identical to `text` | Rejects longer strings; raising `n` needs DDL | Use only for hard external protocol widths (e.g., NACHA fixed-width fields) |
| `char(n)` | Blank-padded to `n` | Trailing spaces break comparisons, indexes, and drivers | Never use in PostgreSQL |

```sql
-- DO: text by default; validate business max lengths in DTO or CHECK (where repo permits CHECK)
CREATE TABLE vendors (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    display_name TEXT NOT NULL,
    iso_country_code TEXT NOT NULL -- e.g., 'US'
);

-- DON'T: char(n) blank-padding or arbitrary varchar(255)
CREATE TABLE vendors_bad (
    id SERIAL PRIMARY KEY,
    display_name VARCHAR(255) NOT NULL,
    iso_country_code CHAR(2) NOT NULL
);
```

---

## 3. Money & Exact Numerics

| Type | Exactness | Width | Multi-Currency | Best For |
|---|---|---|---|---|
| `BIGINT` minor units (`*_cents`, `amount_minor`) | Exact integer | 8 B | Mandatory ISO 4217 `currency_code` (USD=2, JPY=0, BHD=3) | Payment rails (Stripe), high-throughput ledgers, integer aggregations |
| `NUMERIC(p, s)` (e.g., `NUMERIC(19, 4)`) | Exact base-10 | Variable (~8-12 B) | Pair with ISO 4217 `currency_code` | Tax/interest rates, unit prices, fractional allocations, coordinates |
| `REAL` / `DOUBLE PRECISION` | Binary IEEE 754 approx | 4 / 8 B | N/A | Never for money or exact decimals (`0.1 + 0.2 = 0.30000000000000004`) |
| `MONEY` | Locale-bound | 8 B | Broken (`lc_monetary` global) | Never use (dump/restore across locales corrupts parsing; division truncates) |

```sql
-- DO: Exact integer minor units + explicit ISO 4217 currency, NUMERIC for rates
CREATE TABLE invoice_lines (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    currency_code TEXT NOT NULL,
    amount_cents BIGINT NOT NULL,
    tax_rate NUMERIC(7, 4) NOT NULL
);

-- DON'T: Binary float or locale-dependent money
CREATE TABLE invoice_lines_bad (
    amount DOUBLE PRECISION NOT NULL,
    total MONEY NOT NULL
);
```

---

## 4. Temporal Data, DST, Ranges & PG 18 `WITHOUT OVERLAPS`

`timestamptz` does **not** store a timezone; it normalizes input to an 8-byte UTC instant (microseconds since 2000-01-01) and renders in the session `TimeZone`.

| Need | Recommended Types | Query / Constraint Pattern |
|---|---|---|
| Past/present event or global instant | `timestamptz` | Half-open `[start, end)`: `>= start AND < end` (never `BETWEEN`) |
| Future local wall-clock schedule (DST-safe) | `timestamp` + `iana_timezone text` | Resolve dynamically via `local_time AT TIME ZONE iana_timezone` |
| Calendar date without time | `date` / `daterange` | `daterange` canonicalizes to `[start, end)` |
| Non-overlapping bookings / rates (PG <= 17) | `tstzrange` / `daterange` | `EXCLUDE USING gist (entity_id WITH =, period WITH &&)` (`btree_gist`) |
| Temporal PK / FK validity (PG 18+) | `tstzrange` / `daterange` | `PRIMARY KEY (id, valid_period WITHOUT OVERLAPS)` & `FOREIGN KEY (id, PERIOD p) REFERENCES ...` |

Never use `timetz` (a timezone without a calendar date cannot resolve DST). Never use `timestamp` (without time zone) for UTC instants.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- DO (PG 18+): Temporal PK and Temporal FK enforcing non-overlapping validity
CREATE TABLE rate_plans (
    plan_id BIGINT NOT NULL,
    valid_period DATERANGE NOT NULL,
    monthly_cents BIGINT NOT NULL,
    PRIMARY KEY (plan_id, valid_period WITHOUT OVERLAPS)
);

CREATE TABLE subscriptions (
    subscription_id BIGINT NOT NULL,
    plan_id BIGINT NOT NULL,
    active_period DATERANGE NOT NULL,
    PRIMARY KEY (subscription_id, active_period WITHOUT OVERLAPS),
    FOREIGN KEY (plan_id, PERIOD active_period)
        REFERENCES rate_plans (plan_id, PERIOD valid_period)
);

-- DO (PG <= 17): Non-overlapping bookings via GiST exclusion constraint
CREATE TABLE amenity_bookings (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    amenity_id BIGINT NOT NULL,
    during TSTZRANGE NOT NULL,
    EXCLUDE USING gist (amenity_id WITH =, during WITH &&)
);

-- DON'T: Closed-interval BETWEEN on timestamps (misses 2026-01-31 00:00:01..23:59:59)
-- WHERE created_at BETWEEN '2026-01-01' AND '2026-01-31'

-- DO: Half-open interval
-- WHERE created_at >= '2026-01-01'::timestamptz AND created_at < '2026-02-01'::timestamptz
```

---

## 5. Enums vs Lookup Tables vs `text` + `CHECK`

| Approach | Add Value | Remove / Retire Value | Extra Metadata / i18n | Best For |
|---|---|---|---|---|
| `TEXT` + named `CHECK` | `ADD CONSTRAINT ... NOT VALID` + `VALIDATE` + `DROP` old | Same (zero table rewrite) | None | Universal default for evolving single-table statuses |
| Lookup Table + FK | `INSERT` | `DELETE` or `is_active = false` | Full (labels, sort order, flags) | Admin-editable lists, UI metadata, shared cross-table taxonomies |
| Native `CREATE TYPE ... AS ENUM` | `ALTER TYPE ... ADD VALUE` | Unsupported (requires full `ACCESS EXCLUSIVE` table rewrite) | None | Closed static sets, or repos that standardize on native enums |

**Repo House-Rule Precedence (BidChex):** BidChex enforces `bidchex/no-check-constraint` (schema holds structure only; business rules live in DTOs + services). In BidChex, use native Postgres enums for closed domain types (without setting a redundant `enumName` matching `<table>_<column>_enum`) or lookup tables + FKs for extensible sets.

```sql
-- DO (Universal PG): Zero-downtime evolution with TEXT + CHECK
CREATE TABLE tickets (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'open',
    CONSTRAINT chk_tickets_status CHECK (status IN ('open', 'in_progress', 'closed'))
);

ALTER TABLE tickets
    ADD CONSTRAINT chk_tickets_status_v2
    CHECK (status IN ('open', 'in_progress', 'blocked', 'closed')) NOT VALID;
ALTER TABLE tickets VALIDATE CONSTRAINT chk_tickets_status_v2;
ALTER TABLE tickets DROP CONSTRAINT chk_tickets_status;

-- DO (Metadata-rich or admin-managed values): Lookup table + FK
CREATE TABLE ticket_categories (
    code TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true
);
```

---

## 6. JSONB Discipline, TOAST/LZ4 & Generated Columns

- Keep queried, joined, constrained, or frequently updated attributes in **typed columns**.
- Restrict `jsonb` to genuinely sparse metadata, third-party webhook payloads, or immutable snapshots. Updating one key inside a `jsonb` document rewrites the entire blob and its TOAST chunks (heavy WAL and MVCC bloat).
- Never use `json` (stores raw text, re-parses on every read, no GIN indexing).
- **TOAST threshold (~2 KB):** Large values compress and move out-of-line into `pg_toast_*` (leaving an 18-byte pointer in the heap). Switch high-read `jsonb` columns from default `pglz` to **`lz4`** for faster decompression.
- **PG 17/18 controls:** Use PG 17 `JSON_TABLE` to project JSON arrays into typed rows; use PG 18 `GENERATED ALWAYS AS (...) VIRTUAL` (default, zero disk cost) for computed reads or `STORED` when a B-tree index is needed.

```sql
-- DO: LZ4 TOAST + STORED generated column for indexed lookup + VIRTUAL (PG 18) for zero-cost read
CREATE TABLE webhook_events (
    id UUID PRIMARY KEY DEFAULT uuidv7(),
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    payload JSONB NOT NULL DEFAULT '{}',
    event_type TEXT GENERATED ALWAYS AS (payload ->> 'event_type') STORED,
    request_id TEXT GENERATED ALWAYS AS (payload ->> 'request_id') VIRTUAL
);
ALTER TABLE webhook_events ALTER COLUMN payload SET COMPRESSION lz4;
CREATE INDEX idx_webhook_events_type ON webhook_events (event_type);

-- DO (PG 17+): Project nested JSON arrays with JSON_TABLE
SELECT w.id, jt.item_sku, jt.qty
FROM webhook_events w,
     JSON_TABLE(
         w.payload, '$.items[*]'
         COLUMNS (item_sku TEXT PATH '$.sku', qty INT PATH '$.quantity')
     ) AS jt;

-- DON'T: Storing core relational keys/money inside JSONB or using type json
CREATE TABLE orders_bad (
    id BIGINT PRIMARY KEY,
    data JSON NOT NULL -- contains customer_id, total_cents, status
);
```

---

## 7. NULL Semantics, 3-Valued Logic, Alignment & Vertical Partitioning

SQL uses Three-Valued Logic (`TRUE`, `FALSE`, `UNKNOWN`). `WHERE` keeps only `TRUE`; `CHECK` rejects only `FALSE` (so `NULL` passes a `CHECK` unless `NOT NULL` is also set).

- Replace `NOT IN (subquery)` with `NOT EXISTS` (a single `NULL` from the subquery makes `NOT IN` return 0 rows).
- Use `IS [NOT] DISTINCT FROM` when comparing nullable values.
- Use **`UNIQUE NULLS NOT DISTINCT` (PG 15+)** when at most one `NULL` is allowed per composite unique key.
- Use **`NOT NULL ... NOT VALID` (PG 18+)** to roll out `NOT NULL` on large tables without an `ACCESS EXCLUSIVE` scan lock.
- **Tuple alignment & vertical partitioning:** Order fixed-width columns descending by alignment (8 B `bigint`/`timestamptz` -> 4 B `int`/`date` -> 2 B `smallint` -> 1 B `boolean` -> varlena `text`/`numeric`/`jsonb`) to eliminate padding. Split cold wide blobs into a 1:1 satellite table so `UPDATE` on hot columns does not copy cold data.

```sql
-- DO (PG 15+): At most one NULL scope_id per (user_id, pref_key)
CREATE TABLE user_preferences (
    user_id BIGINT NOT NULL,
    scope_id BIGINT,
    pref_key TEXT NOT NULL,
    CONSTRAINT uq_user_preferences_scope UNIQUE NULLS NOT DISTINCT (user_id, scope_id, pref_key)
);

-- DO (PG 18+): Online NOT NULL rollout
ALTER TABLE users ADD CONSTRAINT nn_users_email NOT NULL email NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT nn_users_email;

-- DON'T: NOT IN on nullable subquery
-- SELECT * FROM users WHERE id NOT IN (SELECT user_id FROM bans);

-- DO: NULL-safe anti-join
SELECT u.* FROM users u
WHERE NOT EXISTS (SELECT 1 FROM bans b WHERE b.user_id = u.id);
```

---

## 8. Polymorphic Associations & EAV -> Clean Relational Replacements

Polymorphic associations (`target_type` + `target_id`) cannot declare foreign keys, guaranteeing orphaned rows. EAV (`entity_id`, `attr_name`, `attr_value`) destroys type safety, constraints, and index selectivity. PostgreSQL native `INHERITS` breaks FKs and unique constraints across hierarchies.

| Scenario | Clean Replacement | Referential Integrity | Cost to Add New Parent |
|---|---|---|---|
| 2-5 fixed parent types | **Exclusive Arc** (separate nullable FKs + `num_nonnulls(...) = 1` + partial indexes) | Native FK + `ON DELETE` | Add nullable FK column |
| Open-ended parent types | **Class Table Inheritance** (manual supertype table + subtype PK=FK) | Native FK on single `entity_id` | Zero changes to child table |
| Independent N:M links | **Explicit Bridge Tables** (`post_comments`, `photo_comments`) | Native FK | Create new bridge table |

```sql
-- DO: Exclusive Arc with native FKs and partial indexes
CREATE TABLE attachments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    storage_key TEXT NOT NULL,
    ticket_id BIGINT REFERENCES tickets(id) ON DELETE CASCADE,
    invoice_id BIGINT REFERENCES invoices(id) ON DELETE CASCADE,
    CONSTRAINT chk_attachments_single_parent
        CHECK (num_nonnulls(ticket_id, invoice_id) = 1)
);
CREATE INDEX idx_attachments_ticket_id ON attachments (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX idx_attachments_invoice_id ON attachments (invoice_id) WHERE invoice_id IS NOT NULL;

-- DON'T: Polymorphic target_type + target_id (no FK possible, orphans guaranteed)
CREATE TABLE attachments_bad (
    id BIGINT PRIMARY KEY,
    target_type TEXT NOT NULL,
    target_id BIGINT NOT NULL
);
```

---

## Authoritative Sources
- PostgreSQL Wiki, "Don't Do This": https://wiki.postgresql.org/wiki/Don't_Do_This
- PostgreSQL 18 Release Notes (`uuidv7`, virtual generated columns, `WITHOUT OVERLAPS`, `NOT NULL NOT VALID`): https://www.postgresql.org/docs/18/release-18.html
- PostgreSQL 18 Constraints & Temporal Keys: https://www.postgresql.org/docs/18/ddl-constraints.html
- PostgreSQL 18 Date/Time Types: https://www.postgresql.org/docs/18/datatype-datetime.html
- PostgreSQL 18 Numeric Types: https://www.postgresql.org/docs/18/datatype-numeric.html
- PostgreSQL 18 TOAST & Compression: https://www.postgresql.org/docs/18/storage-toast.html
- PostgreSQL 17 JSON & `JSON_TABLE`: https://www.postgresql.org/docs/17/functions-json.html
