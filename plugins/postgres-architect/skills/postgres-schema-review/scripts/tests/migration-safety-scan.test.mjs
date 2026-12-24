import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanMigrationText, scanPaths } from '../migration-safety-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'migration-safety-scan.mjs');

function rulesOf(findings) {
  return findings.map((f) => f.rule);
}

test('drop-add-rename: detects TypeORM DROP COLUMN + ADD COLUMN on same table', () => {
  const src = `
    export class RenameUserEmail1700000000000 {
      public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(\`ALTER TABLE "users" DROP COLUMN "email_addr"\`);
        await queryRunner.query(\`ALTER TABLE "users" ADD "email" text\`);
      }
      public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(\`ALTER TABLE "users" DROP COLUMN "email"\`);
        await queryRunner.query(\`ALTER TABLE "users" ADD "email_addr" text\`);
      }
    }
  `;
  const findings = scanMigrationText(src, '1700000000000-RenameUserEmail.ts');
  assert.deepEqual(rulesOf(findings), ['drop-add-rename']);
  assert.equal(findings[0].severity, 'error');
});

test('drop-add-rename: clean when DROP and ADD target different tables or ADD CONSTRAINT', () => {
  const sql = `
    ALTER TABLE users DROP COLUMN legacy_col;
    ALTER TABLE orders ADD COLUMN notes text;
    ALTER TABLE users ADD CONSTRAINT fk_users_org FOREIGN KEY (org_id) REFERENCES orgs(id) NOT VALID;
  `;
  const findings = scanMigrationText(sql, '001_clean.sql');
  assert.equal(findings.length, 0);
});

test('non-concurrent-index: detects CREATE INDEX, CREATE UNIQUE INDEX, and DROP INDEX without CONCURRENTLY', () => {
  const sql = `
    CREATE INDEX idx_orders_org ON orders (organization_id);
    CREATE UNIQUE INDEX uq_users_email ON users (email);
    DROP INDEX idx_old_orders;
  `;
  const findings = scanMigrationText(sql, '002_idx.sql');
  assert.equal(findings.length, 3);
  assert.ok(findings.every((f) => f.rule === 'non-concurrent-index' && f.severity === 'error'));
});

test('non-concurrent-index: clean with CONCURRENTLY or file-level ignore comment', () => {
  const concurrentSql = `
    CREATE INDEX CONCURRENTLY idx_orders_org ON orders (organization_id);
    DROP INDEX CONCURRENTLY IF EXISTS idx_old_orders;
  `;
  assert.equal(scanMigrationText(concurrentSql, '003_ok.sql').length, 0);

  const ignoredSql = `
    -- pg-scan:ignore non-concurrent-index
    CREATE TABLE fresh_table (id uuid PRIMARY KEY, org_id uuid NOT NULL);
    CREATE INDEX idx_fresh_table_org ON fresh_table (org_id);
  `;
  assert.equal(scanMigrationText(ignoredSql, '004_ignored.sql').length, 0);
});

test('non-concurrent-index: exempts tables created in same migration and scopes pg-scan:ignore to line', () => {
  const sameMigration = `
    CREATE TABLE fresh_table (id uuid PRIMARY KEY, org_id uuid NOT NULL);
    CREATE INDEX idx_fresh_table_org ON fresh_table (org_id);
    CREATE INDEX idx_existing_org ON existing_table (org_id);
  `;
  const f1 = scanMigrationText(sameMigration, '005_mixed.sql');
  assert.deepEqual(rulesOf(f1), ['non-concurrent-index']);
  assert.equal(f1[0].line, 4);

  const lineScopedIgnore = `
    -- pg-scan:ignore non-concurrent-index
    CREATE INDEX idx_first ON existing_a (org_id);
    CREATE INDEX idx_second ON existing_b (org_id);
  `;
  const f2 = scanMigrationText(lineScopedIgnore, '006_line_scoped.sql');
  assert.deepEqual(rulesOf(f2), ['non-concurrent-index']);
  assert.equal(f2[0].line, 4);

  const fileIgnoreOtherRule = `
    -- pg-scan:ignore-file set-not-null-direct
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    ALTER TABLE orders ALTER COLUMN status SET NOT NULL;
  `;
  assert.equal(scanMigrationText(fileIgnoreOtherRule, '007_file_ignore.sql').length, 0);
});

test('concurrent-index-in-transaction: flags CONCURRENTLY in TypeORM migration without transaction = false', () => {
  const bad = `
    export class AddIdx1700000000001 {
      public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(\`CREATE INDEX CONCURRENTLY idx_tasks_org ON tasks (organization_id)\`);
      }
    }
  `;
  const badFindings = scanMigrationText(bad, '1700000000001-AddIdx.ts');
  assert.deepEqual(rulesOf(badFindings), ['concurrent-index-in-transaction']);
  assert.equal(badFindings[0].severity, 'error');

  const good = `
    export class AddIdx1700000000001 {
      public transaction = false;
      public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(\`CREATE INDEX CONCURRENTLY idx_tasks_org ON tasks (organization_id)\`);
      }
    }
  `;
  assert.equal(scanMigrationText(good, '1700000000001-AddIdx.ts').length, 0);
});

test('fk-without-not-valid: warns when FOREIGN KEY lacks NOT VALID and passes with NOT VALID', () => {
  const bad = `
    ALTER TABLE orders ADD CONSTRAINT fk_orders_org FOREIGN KEY (organization_id) REFERENCES organizations (id);
  `;
  const findings = scanMigrationText(bad, 'fk_bad.sql');
  assert.deepEqual(rulesOf(findings), ['fk-without-not-valid']);
  assert.equal(findings[0].severity, 'warn');

  const good = `
    ALTER TABLE orders ADD CONSTRAINT fk_orders_org FOREIGN KEY (organization_id) REFERENCES organizations (id) NOT VALID;
    ALTER TABLE orders VALIDATE CONSTRAINT fk_orders_org;
  `;
  assert.equal(scanMigrationText(good, 'fk_good.sql').length, 0);
});

test('set-not-null-direct: warns on direct SET NOT NULL and combined DROP CONSTRAINT, passes when staged after VALIDATE', () => {
  const bad = `ALTER TABLE users ALTER COLUMN email SET NOT NULL;`;
  const f1 = scanMigrationText(bad, 'nn_bad.sql');
  assert.deepEqual(rulesOf(f1), ['set-not-null-direct']);
  assert.equal(f1[0].severity, 'warn');

  const combined = `
    ALTER TABLE users VALIDATE CONSTRAINT chk_users_email_nn;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL, DROP CONSTRAINT chk_users_email_nn;
  `;
  const f2 = scanMigrationText(combined, 'nn_combined.sql');
  assert.deepEqual(rulesOf(f2), ['set-not-null-direct']);

  const staged = `
    ALTER TABLE users ADD CONSTRAINT chk_users_email_nn CHECK (email IS NOT NULL) NOT VALID;
    ALTER TABLE users VALIDATE CONSTRAINT chk_users_email_nn;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    ALTER TABLE users DROP CONSTRAINT chk_users_email_nn;
  `;
  assert.equal(scanMigrationText(staged, 'nn_staged.sql').length, 0);

  const pg18Staged = `
    ALTER TABLE users ADD CONSTRAINT nn_users_email NOT NULL email NOT VALID;
    ALTER TABLE users VALIDATE CONSTRAINT nn_users_email;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
  `;
  assert.equal(scanMigrationText(pg18Staged, 'nn_pg18.sql').length, 0);

  const unrelatedFkValidated = `
    ALTER TABLE users ADD CONSTRAINT fk_users_org FOREIGN KEY (org_id) REFERENCES orgs(id) NOT VALID;
    ALTER TABLE users VALIDATE CONSTRAINT fk_users_org;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
  `;
  assert.deepEqual(rulesOf(scanMigrationText(unrelatedFkValidated, 'nn_unrelated_fk.sql')), [
    'set-not-null-direct',
  ]);

  const otherColValidated = `
    ALTER TABLE users ADD CONSTRAINT chk_users_name_nn CHECK (name IS NOT NULL) NOT VALID;
    ALTER TABLE users VALIDATE CONSTRAINT chk_users_name_nn;
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
  `;
  assert.deepEqual(rulesOf(scanMigrationText(otherColValidated, 'nn_other_col.sql')), [
    'set-not-null-direct',
  ]);
});

test('alter-column-type: errors on rewriting type changes and warns on varchar -> text widening', () => {
  const rewrite = `ALTER TABLE orders ALTER COLUMN amount TYPE bigint;`;
  const f1 = scanMigrationText(rewrite, 'type_err.sql');
  assert.deepEqual(rulesOf(f1), ['alter-column-type']);
  assert.equal(f1[0].severity, 'error');

  const widen = `ALTER TABLE orders ALTER COLUMN notes TYPE text;`;
  const f2 = scanMigrationText(widen, 'type_warn.sql');
  assert.deepEqual(rulesOf(f2), ['alter-column-type']);
  assert.equal(f2[0].severity, 'warn');

  const multiAction = `ALTER TABLE orders ALTER COLUMN notes TYPE text, ALTER COLUMN amount TYPE bigint;`;
  const f3 = scanMigrationText(multiAction, 'type_multi.sql');
  assert.deepEqual(rulesOf(f3), ['alter-column-type', 'alter-column-type']);
  assert.deepEqual(
    f3.map((f) => f.severity),
    ['warn', 'error'],
  );
});

test('volatile-default: errors on ADD COLUMN with volatile DEFAULT (including nextval and uuidv7), clean on SET DEFAULT or constant DEFAULT', () => {
  const bad = `ALTER TABLE invoices ADD COLUMN token uuid NOT NULL DEFAULT gen_random_uuid();`;
  const f1 = scanMigrationText(bad, 'vol_bad.sql');
  assert.deepEqual(rulesOf(f1), ['volatile-default']);
  assert.equal(f1[0].severity, 'error');

  const badNextval = `ALTER TABLE invoices ADD COLUMN seq_no bigint NOT NULL DEFAULT nextval('invoices_seq');`;
  const fNextval = scanMigrationText(badNextval, 'vol_nextval.sql');
  assert.deepEqual(rulesOf(fNextval), ['volatile-default']);
  assert.equal(fNextval[0].severity, 'error');

  const badUuidv7 = `ALTER TABLE invoices ADD COLUMN event_id uuid NOT NULL DEFAULT uuidv7();`;
  const fUuidv7 = scanMigrationText(badUuidv7, 'vol_uuidv7.sql');
  assert.deepEqual(rulesOf(fUuidv7), ['volatile-default']);
  assert.equal(fUuidv7[0].severity, 'error');

  const good = `
    ALTER TABLE invoices ADD COLUMN token uuid;
    ALTER TABLE invoices ALTER COLUMN token SET DEFAULT gen_random_uuid();
    ALTER TABLE invoices ADD COLUMN status text NOT NULL DEFAULT 'draft';
  `;
  assert.equal(scanMigrationText(good, 'vol_good.sql').length, 0);
});

test('destructive-lock-statement: errors on TRUNCATE, LOCK TABLE, CLUSTER, VACUUM FULL and ignores non-leading keywords', () => {
  const sql = `
    TRUNCATE TABLE temp_events;
    LOCK TABLE orders IN ACCESS EXCLUSIVE MODE;
    CLUSTER orders USING idx_orders_org;
    VACUUM FULL orders;
    VACUUM (FULL, ANALYZE) orders;
  `;
  const findings = scanMigrationText(sql, 'locks.sql');
  assert.equal(findings.length, 5);
  assert.ok(findings.every((f) => f.rule === 'destructive-lock-statement' && f.severity === 'error'));

  const safeDdl = `
    CREATE TRIGGER trg_audit AFTER TRUNCATE ON orders EXECUTE FUNCTION audit_fn();
    ALTER TABLE nodes ADD COLUMN cluster text DEFAULT 'cluster';
  `;
  assert.equal(scanMigrationText(safeDdl, 'safe_ddl.sql').length, 0);
});

test('enum-add-value-and-use: warns when new enum value is used in same migration, clean when isolated', () => {
  const bad = `
    ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';
    ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'archived';
  `;
  const f1 = scanMigrationText(bad, 'enum_bad.sql');
  assert.deepEqual(rulesOf(f1), ['enum-add-value-and-use']);
  assert.equal(f1[0].severity, 'warn');

  const good = `ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';`;
  assert.equal(scanMigrationText(good, 'enum_good.sql').length, 0);

  const multiAdd = `
    ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';
    ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'cancelled';
  `;
  assert.equal(scanMigrationText(multiAdd, 'enum_multi_add.sql').length, 0);

  const nonTxTypeOrm = `
    export class AddEnumAndDefault1700000000002 {
      public transaction = false;
      public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(\`ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived'\`);
        await queryRunner.query(\`ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'archived'\`);
      }
    }
  `;
  assert.equal(scanMigrationText(nonTxTypeOrm, '1700000000002-AddEnum.ts').length, 0);

  const splitSqlTx = `
    BEGIN;
    ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';
    COMMIT;
    ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'archived';
  `;
  assert.equal(scanMigrationText(splitSqlTx, 'enum_split_tx.sql').length, 0);

  const sameSqlTx = `
    BEGIN;
    ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'archived';
    ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'archived';
    COMMIT;
  `;
  assert.deepEqual(rulesOf(scanMigrationText(sameSqlTx, 'enum_same_tx.sql')), [
    'enum-add-value-and-use',
  ]);
});

test('TypeORM: ignores commented-out queryRunner.query calls and preserves line numbers', () => {
  const ts = `
    export class CommentedQueries1700000000003 {
      public async up(queryRunner: QueryRunner): Promise<void> {
        // await queryRunner.query(\`TRUNCATE TABLE orders\`);
        /*
          await queryRunner.query(\`DROP INDEX idx_old_orders\`);
        */
        await queryRunner.query(\`ALTER TABLE users ADD COLUMN homepage text DEFAULT 'https://example.com'\`);
        await queryRunner.query(\`CREATE INDEX idx_users_homepage ON users (homepage)\`);
      }
    }
  `;
  const findings = scanMigrationText(ts, '1700000000003-CommentedQueries.ts');
  assert.deepEqual(rulesOf(findings), ['non-concurrent-index']);
  assert.equal(findings[0].line, 9);
});

test('data-dml-in-migration: warns on INSERT/UPDATE/DELETE, ignores typeorm_migrations and SQL comments', () => {
  const bad = `
    -- UPDATE users SET active = true;
    INSERT INTO roles (id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'admin');
    UPDATE users SET status = 'active' WHERE status IS NULL;
    DELETE FROM stale_sessions WHERE expired_at < now();
    INSERT INTO typeorm_migrations (timestamp, name) VALUES (1, 'Init');
  `;
  const findings = scanMigrationText(bad, 'dml.sql');
  assert.equal(findings.length, 3);
  assert.ok(findings.every((f) => f.rule === 'data-dml-in-migration' && f.severity === 'warn'));

  const cteDml = `
    WITH target AS (SELECT id FROM users WHERE legacy = true)
    UPDATE users SET status = 'migrated' FROM target WHERE users.id = target.id;
  `;
  assert.deepEqual(rulesOf(scanMigrationText(cteDml, 'cte_dml.sql')), ['data-dml-in-migration']);

  const createTableWithTzAndOnUpdate = `
    CREATE TABLE memberships (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
      created_at timestamp with time zone NOT NULL DEFAULT now()
    );
  `;
  assert.equal(scanMigrationText(createTableWithTzAndOnUpdate, 'create_tz_fk.sql').length, 0);
});

test('cascade-delete-fk: warns on ON DELETE CASCADE for financial/audit tables, clean for non-sensitive tables', () => {
  const bad = `
    ALTER TABLE payment_receipts
      ADD CONSTRAINT fk_payment_receipts_org
      FOREIGN KEY (organization_id) REFERENCES organizations (id)
      ON DELETE CASCADE NOT VALID;
  `;
  const f1 = scanMigrationText(bad, 'cascade_bad.sql');
  assert.deepEqual(rulesOf(f1), ['cascade-delete-fk']);
  assert.equal(f1[0].severity, 'warn');

  const good = `
    ALTER TABLE user_bookmarks
      ADD CONSTRAINT fk_user_bookmarks_user
      FOREIGN KEY (user_id) REFERENCES users (id)
      ON DELETE CASCADE NOT VALID;
  `;
  assert.equal(scanMigrationText(good, 'cascade_good.sql').length, 0);
});

test('inline suppression pg-scan:ignore works on same line and previous line', () => {
  const sql = `
    -- pg-scan:ignore set-not-null-direct
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    TRUNCATE TABLE scratch_cache; -- pg-scan:ignore destructive-lock-statement
  `;
  assert.equal(scanMigrationText(sql, 'suppressed.sql').length, 0);
});

test('CLI --json, --fail-on, --help, and scanPaths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mig-scan-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'bad.sql'),
      'CREATE INDEX idx_a ON t (a);\nALTER TABLE t ALTER COLUMN b SET NOT NULL;\n',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'warn-only.sql'),
      'ALTER TABLE t ALTER COLUMN b SET NOT NULL;\n',
    );

    const direct = scanPaths([tmpDir]);
    assert.equal(direct.filesScanned, 2);
    assert.equal(direct.errorCount, 1);
    assert.equal(direct.warnCount, 2);

    // Default --fail-on error exits 1 when errors present
    const resErr = spawnSync(process.execPath, [SCRIPT_PATH, path.join(tmpDir, 'bad.sql'), '--json'], {
      encoding: 'utf8',
    });
    assert.equal(resErr.status, 1);
    const parsedErr = JSON.parse(resErr.stdout);
    assert.equal(parsedErr.errorCount, 1);
    assert.equal(parsedErr.warnCount, 1);

    // Default --fail-on error exits 0 when only warnings present
    const resWarnOk = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'warn-only.sql'), '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(resWarnOk.status, 0);

    // --fail-on warn exits 1 when warnings present
    const resWarnFail = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'warn-only.sql'), '--json', '--fail-on', 'warn'],
      { encoding: 'utf8' },
    );
    assert.equal(resWarnFail.status, 1);

    // --fail-on none exits 0 even with errors
    const resNone = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'bad.sql'), '--fail-on=none'],
      { encoding: 'utf8' },
    );
    assert.equal(resNone.status, 0);

    // --help exits 0
    const resHelp = spawnSync(process.execPath, [SCRIPT_PATH, '--help'], { encoding: 'utf8' });
    assert.equal(resHelp.status, 0);
    assert.match(resHelp.stdout, /Usage:/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
