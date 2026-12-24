import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanEntityText, scanPaths } from '../entity-architecture-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'entity-architecture-scan.mjs');

function rulesOf(findings) {
  return findings.map((f) => f.rule);
}

test('TypeORM clean entity passes with 0 findings', () => {
  const clean = `
    @Entity('vendor_ach_change_requests')
    @Index('idx_vendor_ach_vendor_id', ['vendorId'])
    export class VendorAchChangeRequest {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @Column({ name: 'vendor_id', type: 'uuid' })
      vendorId!: string;

      @ManyToOne(() => Vendor, { onDelete: 'RESTRICT' })
      @JoinColumn({ name: 'vendor_id', foreignKeyConstraintName: 'FK_vendor_ach_vendor' })
      vendor!: Vendor;

      @Column({ name: 'amount_cents', type: 'bigint' })
      amountCents!: string;

      @Column({ name: 'payload', type: 'jsonb', default: '{}' })
      payload!: Record<string, unknown>;

      @Column({ name: 'is_verified', type: 'boolean', default: false })
      isVerified!: boolean;

      @Column({ name: 'notes', type: 'text', nullable: true })
      notes!: string | null;

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt!: Date;
    }
  `;
  const findings = scanEntityText(clean, 'vendor-ach.entity.ts');
  assert.deepEqual(findings, []);
});

test('TypeORM: detects timestamp-without-tz, float-or-money-type, json-not-jsonb, varchar-255-default', () => {
  const src = `
    @Entity('invoices')
    export class Invoice {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @Column({ name: 'issued_at', type: 'timestamp' })
      issuedAt!: Date;

      @CreateDateColumn({ name: 'created_at' })
      createdAt!: Date;

      @Column({ name: 'amount', type: 'double precision' })
      amount!: number;

      @Column({ name: 'legacy_fee', type: 'money' })
      legacyFee!: string;

      @Column({ name: 'raw_data', type: 'json' })
      rawData!: unknown;

      @Column({ name: 'title', type: 'varchar', length: 255 })
      title!: string;

      @Column()
      settledAt!: Date;

      @Column('timestamptz')
      verifiedAt!: Date;
    }
  `;
  const findings = scanEntityText(src, 'invoice.entity.ts');
  assert.deepEqual(rulesOf(findings), [
    'timestamp-without-tz',
    'timestamp-without-tz',
    'float-or-money-type',
    'float-or-money-type',
    'json-not-jsonb',
    'varchar-255-default',
    'timestamp-without-tz',
  ]);
  assert.equal(findings[0].severity, 'error');
  assert.equal(findings[2].severity, 'error');
  assert.equal(findings[4].severity, 'error');
  assert.equal(findings[5].severity, 'warn');
});

test('TypeORM: detects unindexed-foreign-key (including non-leading composite index) and missing-on-delete', () => {
  const src = `
    @Entity('charge_attempts')
    @Index('idx_charge_attempts_attempt_req', ['attemptNo', 'scheduleRequestId'])
    export class ChargeAttempt {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @Column({ name: 'attempt_no', type: 'int' })
      attemptNo!: number;

      @Column({ name: 'schedule_request_id', type: 'uuid' })
      scheduleRequestId!: string;

      @ManyToOne(() => ScheduleRequest)
      @JoinColumn({ name: 'schedule_request_id' })
      scheduleRequest!: ScheduleRequest;
    }
  `;
  const findings = scanEntityText(src, 'charge-attempt.entity.ts');
  assert.deepEqual(rulesOf(findings).sort(), ['missing-on-delete', 'unindexed-foreign-key']);
  const fkFinding = findings.find((f) => f.rule === 'unindexed-foreign-key');
  assert.equal(fkFinding.severity, 'error');

  const partialIdxEntity = `
    @Entity('payments')
    @Index('idx_payments_vendor_active', ['vendorId'], { where: '"deleted_at" IS NULL' })
    export class Payment {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @Column({ name: 'vendor_id', type: 'uuid' })
      vendorId!: string;

      @ManyToOne(() => Vendor, { onDelete: 'RESTRICT' })
      @JoinColumn({ name: 'vendor_id' })
      vendor!: Vendor;

      @Index({ where: '"deleted_at" IS NULL' })
      @Column({ name: 'org_id', type: 'uuid' })
      orgId!: string;

      @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
      @JoinColumn({ name: 'org_id' })
      org!: Organization;
    }
  `;
  const partialFindings = scanEntityText(partialIdxEntity, 'payment.entity.ts');
  assert.deepEqual(rulesOf(partialFindings), ['unindexed-foreign-key', 'unindexed-foreign-key']);
});

test('TypeORM: class-level @Index/@Unique resolves relation and aliased scalar property names to SQL FK columns', () => {
  const src = `
    @Entity('orders')
    @Index('idx_orders_vendor', ['vendor'])
    @Index('idx_orders_org', ['orgId'])
    @Unique('uq_orders_account', ['account'])
    export class Order {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @ManyToOne(() => Vendor, { onDelete: 'RESTRICT' })
      @JoinColumn({ name: 'vendor_id' })
      vendor!: Vendor;

      @Column({ name: 'organization_id', type: 'uuid' })
      orgId!: string;

      @ManyToOne(() => Organization, { onDelete: 'RESTRICT' })
      @JoinColumn({ name: 'organization_id' })
      organization!: Organization;

      @ManyToOne(() => Account, { onDelete: 'RESTRICT' })
      account!: Account;
    }
  `;
  const findings = scanEntityText(src, 'order.entity.ts');
  assert.deepEqual(findings, []);
});

test('TypeORM: detects polymorphic-association, table-inheritance, boolean-nullable-or-no-default, missing-explicit-entity-name', () => {
  const src = `
    @Entity()
    @TableInheritance({ column: { type: 'varchar', name: 'kind' } })
    export class Comment {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      @Column({ name: 'target_type', type: 'text' })
      targetType!: string;

      @Column({ name: 'target_id', type: 'uuid' })
      targetId!: string;

      @Column({ name: 'is_pinned', type: 'boolean', nullable: true })
      isPinned!: boolean | null;

      @Column({ name: 'is_archived', type: 'boolean' })
      isArchived!: boolean;
    }
  `;
  const findings = scanEntityText(src, 'comment.entity.ts');
  assert.deepEqual(rulesOf(findings), [
    'missing-explicit-entity-name',
    'table-inheritance',
    'polymorphic-association',
    'boolean-nullable-or-no-default',
    'boolean-nullable-or-no-default',
  ]);
  assert.equal(findings.find((f) => f.rule === 'table-inheritance').severity, 'error');
});

test('TypeORM: detects wide-table (> 25 columns)', () => {
  const cols = Array.from({ length: 26 }, (_, i) => `
      @Column({ name: 'col_${i}', type: 'text' })
      col${i}!: string;`).join('\n');
  const src = `
    @Entity('mega_table')
    export class MegaTable {
      ${cols}
    }
  `;
  const findings = scanEntityText(src, 'mega-table.entity.ts');
  assert.deepEqual(rulesOf(findings), ['wide-table']);
  assert.equal(findings[0].severity, 'warn');
});

test('SQL DDL: clean table with indexed FK, timestamptz, numeric, jsonb, NOT NULL boolean passes', () => {
  const sql = `
    CREATE TABLE payments (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
      amount_cents bigint NOT NULL,
      fee_rate numeric(6, 4) NOT NULL,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      is_settled boolean NOT NULL DEFAULT false,
      memo text,
      kind text NOT NULL DEFAULT 'timestamp',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamp(6) with time zone NOT NULL DEFAULT now()
    );
    CREATE INDEX idx_payments_organization_id ON payments (organization_id);
  `;
  const findings = scanEntityText(sql, 'payments.sql');
  assert.deepEqual(findings, []);

  const precisionNoTz = `
    CREATE TABLE events (
      id uuid PRIMARY KEY,
      occurred_at timestamp(6) NOT NULL,
      recorded_at timestamp(3) without time zone NOT NULL
    );
  `;
  assert.deepEqual(rulesOf(scanEntityText(precisionNoTz, 'events.sql')), [
    'timestamp-without-tz',
    'timestamp-without-tz',
  ]);

  const partialIdxSql = `
    CREATE TABLE payments (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
      deleted_at timestamptz
    );
    CREATE INDEX idx_payments_org_active ON payments (organization_id) WHERE deleted_at IS NULL;
  `;
  assert.deepEqual(rulesOf(scanEntityText(partialIdxSql, 'partial_idx.sql')), [
    'unindexed-foreign-key',
  ]);
});

test('SQL DDL: ignores commented-out CREATE INDEX and CREATE TABLE blocks', () => {
  const commentedIndexSql = `
    CREATE TABLE orders (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
      vendor_id uuid NOT NULL REFERENCES vendors (id) ON DELETE RESTRICT
    );
    -- CREATE INDEX idx_orders_org ON orders (organization_id);
    /* CREATE INDEX idx_orders_vendor ON orders (vendor_id); */
  `;
  assert.deepEqual(rulesOf(scanEntityText(commentedIndexSql, 'commented_idx.sql')), [
    'unindexed-foreign-key',
    'unindexed-foreign-key',
  ]);

  const commentedTableSql = `
    -- CREATE TABLE ignored_line (id uuid PRIMARY KEY, created_at timestamp NOT NULL);
    /*
    CREATE TABLE ignored_block (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations (id),
      amount float8 NOT NULL,
      payload json NOT NULL
    );
    */
  `;
  assert.deepEqual(scanEntityText(commentedTableSql, 'commented_table.sql'), []);
});

test('SQL DDL: detects all applicable rules including wide-table', () => {
  const extraCols = Array.from({ length: 20 }, (_, i) => `  extra_${i} text`).join(',\n');
  const sql = `
    CREATE TABLE broken_records (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations (id),
      created_at timestamp NOT NULL,
      amount float8 NOT NULL,
      payload json NOT NULL,
      title varchar(255) NOT NULL,
      is_active boolean,
      entity_type text NOT NULL,
      entity_id uuid NOT NULL,
${extraCols}
    );
  `;
  const findings = scanEntityText(sql, 'broken.sql');
  const ruleSet = new Set(rulesOf(findings));
  assert.ok(ruleSet.has('wide-table'));
  assert.ok(ruleSet.has('unindexed-foreign-key'));
  assert.ok(ruleSet.has('missing-on-delete'));
  assert.ok(ruleSet.has('timestamp-without-tz'));
  assert.ok(ruleSet.has('float-or-money-type'));
  assert.ok(ruleSet.has('json-not-jsonb'));
  assert.ok(ruleSet.has('varchar-255-default'));
  assert.ok(ruleSet.has('boolean-nullable-or-no-default'));
  assert.ok(ruleSet.has('polymorphic-association'));
});

test('inline suppression pg-scan:ignore works on TypeORM and SQL DDL', () => {
  const ts = `
    @Entity('legacy_geo')
    export class LegacyGeo {
      @PrimaryGeneratedColumn('uuid')
      id!: string;

      // pg-scan:ignore float-or-money-type
      @Column({ name: 'lat', type: 'double precision' })
      lat!: number;

      @Column({ name: 'title', type: 'varchar', length: 255 }) // pg-scan:ignore varchar-255-default
      title!: string;
    }
  `;
  assert.deepEqual(scanEntityText(ts, 'legacy-geo.entity.ts'), []);

  const sql = `
    CREATE TABLE legacy_t (
      id uuid PRIMARY KEY,
      -- pg-scan:ignore timestamp-without-tz
      happened_at timestamp NOT NULL
    );
  `;
  assert.deepEqual(scanEntityText(sql, 'legacy.sql'), []);
});

test('CLI --json, --fail-on, --help, and scanPaths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-ent-scan-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'bad.entity.ts'),
      `@Entity()\nexport class Bad {\n  @Column({ name: 'ts', type: 'timestamp' })\n  ts!: Date;\n}\n`,
    );
    fs.writeFileSync(
      path.join(tmpDir, 'warn.sql'),
      `CREATE TABLE w (id uuid PRIMARY KEY, title varchar(255) NOT NULL);\n`,
    );
    fs.writeFileSync(path.join(tmpDir, 'ignored.ts'), 'export const x = 1;\n');

    const direct = scanPaths([tmpDir]);
    assert.equal(direct.filesScanned, 2);
    assert.equal(direct.errorCount, 1);
    assert.equal(direct.warnCount, 2);

    const resErr = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'bad.entity.ts'), '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(resErr.status, 1);
    const parsed = JSON.parse(resErr.stdout);
    assert.equal(parsed.errorCount, 1);
    assert.equal(parsed.warnCount, 1);

    const resWarnOk = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'warn.sql'), '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(resWarnOk.status, 0);

    const resWarnFail = spawnSync(
      process.execPath,
      [SCRIPT_PATH, path.join(tmpDir, 'warn.sql'), '--fail-on=warn'],
      { encoding: 'utf8' },
    );
    assert.equal(resWarnFail.status, 1);

    const resHelp = spawnSync(process.execPath, [SCRIPT_PATH, '--help'], { encoding: 'utf8' });
    assert.equal(resHelp.status, 0);
    assert.match(resHelp.stdout, /Usage:/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
