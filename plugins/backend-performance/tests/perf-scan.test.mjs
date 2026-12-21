import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RULES, scanPath } from '../skills/backend-performance/scripts/perf-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '../skills/backend-performance/scripts/perf-scan.mjs');

function withTempWorkspace(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-scan-test-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function rulesFound(res) {
  return res.findings.map((f) => f.rule);
}

test('exports 20 deterministic performance rules', () => {
  assert.equal(Object.keys(RULES).length, 20);
});

test('typeorm entity rules: eager, lazy Promise, unindexed FK, json-not-jsonb, wide-table churn', () => {
  const cols = Array.from({ length: 26 }, (_, i) => `  @Column() col${i}: string;`).join('\n');
  withTempWorkspace(
    {
      'src/entities/bad.entity.ts': `
        @Entity('orders')
        export class BadOrder {
          @PrimaryGeneratedColumn('uuid') id: string;
          @ManyToOne(() => Org, { eager: true })
          @JoinColumn({ name: 'organization_id' })
          organization: Org;

          @OneToMany(() => Item, (i) => i.order)
          items: Promise<Item[]>;

          @Column({ type: 'json' })
          payload: Record<string, unknown>;

          @Column()
          retryCount: number;
${cols}
        }
      `,
      'src/entities/good.entity.ts': `
        @Entity('clean_orders')
        @Index('idx_clean_orders_org', ['organizationId'])
        export class CleanOrder {
          @PrimaryGeneratedColumn('uuid') id: string;
          @Column({ name: 'organization_id' }) organizationId: string;
          @ManyToOne(() => Org)
          @JoinColumn({ name: 'organization_id' })
          organization: Org;

          @Column({ type: 'jsonb' })
          payload: Record<string, unknown>;
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const badRules = new Set(res.findings.filter((f) => f.file.includes('bad.entity')).map((f) => f.rule));
      const goodRules = res.findings.filter((f) => f.file.includes('good.entity'));

      assert.ok(badRules.has('orm-eager-relation'));
      assert.ok(badRules.has('orm-lazy-promise-relation'));
      assert.ok(badRules.has('orm-unindexed-foreign-key'));
      assert.ok(badRules.has('orm-json-not-jsonb'));
      assert.ok(badRules.has('orm-wide-table-mvcc-churn'));
      assert.deepEqual(goodRules, []);
    },
  );
});

test('query & runtime rules: N+1 loop, Cartesian multi-join, SELECT */OFFSET, tx I/O, session pinning', () => {
  withTempWorkspace(
    {
      'src/orders.service.ts': `
        export class OrdersService {
          async bad(ids: string[]) {
            for (const id of ids) {
              const row = await this.ordersRepo.findOne({ where: { id } });
            }
            await Promise.all(ids.map(async (id) => this.ordersRepo.findOne({ where: { id } })));

            await this.ordersRepo.createQueryBuilder('o')
              .leftJoinAndSelect('o.items', 'i')
              .leftJoinAndSelect('o.payments', 'p')
              .skip(offset)
              .getMany();

            await this.dataSource.query('SELECT * FROM orders');
            await this.dataSource.query("SET work_mem = '64MB'");
            await this.dataSource.query('SELECT pg_advisory_lock(42)');

            await this.dataSource.transaction(async (manager) => {
              await manager.save(order);
              await fetch('https://api.example.com/webhook');
            });
          }

          async good() {
            // Safe UPDATE ... SET (must NOT trigger session SET), SET LOCAL, pg_advisory_xact_lock
            await this.dataSource.query("UPDATE orders SET status = 'paid' WHERE id = $1");
            await this.dataSource.query("SET LOCAL statement_timeout = '5000'");
            await this.dataSource.query('SELECT pg_advisory_xact_lock(42)');
            await this.ordersRepo.find({
              relations: ['a', 'b', 'c'],
              relationLoadStrategy: 'query',
            });
            await this.ordersRepo.createQueryBuilder('o').skip(0).getMany();
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const found = rulesFound(res);
      assert.equal(found.filter((r) => r === 'orm-query-in-loop').length, 2);
      assert.equal(found.filter((r) => r === 'orm-cartesian-multi-join').length, 1);
      assert.equal(found.filter((r) => r === 'orm-select-star-or-offset').length, 2);
      assert.equal(found.filter((r) => r === 'pool-io-in-transaction').length, 1);
      assert.equal(found.filter((r) => r === 'pool-session-state-in-tx-pool').length, 2);
    },
  );
});

test('node & nestjs rules: sync blocker (skips scripts/), keepAliveTimeout, Scope.REQUEST', () => {
  withTempWorkspace(
    {
      'src/main.ts': `
        import { NestFactory } from '@nestjs/core';
        async function bootstrap() {
          const app = await NestFactory.create(AppModule);
          await app.listen(3000);
        }
      `,
      'src/reports.service.ts': `
        @Injectable({ scope: Scope.REQUEST })
        export class ReportsService {
          run() {
            return fs.readFileSync('/tmp/data.csv', 'utf8');
          }
        }
      `,
      'scripts/cli-tool.ts': `
        // Sync fs is allowed in CLI scripts
        export const cfg = fs.readFileSync('config.json', 'utf8');
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const byFile = (needle) => res.findings.filter((f) => f.file.includes(needle)).map((f) => f.rule);
      assert.deepEqual(byFile('main.ts'), ['node-missing-keepalive-timeout']);
      assert.deepEqual(byFile('reports.service.ts').sort(), ['nest-scope-request-bubbling', 'node-sync-eventloop-blocker']);
      assert.deepEqual(byFile('cli-tool.ts'), []);
    },
  );
});

test('cognito, auth, lambda, and cache rules with FP guards', () => {
  withTempWorkspace(
    {
      'src/auth/jwt.guard.ts': `
        export class JwtAuthGuard implements CanActivate {
          private jwks = jwksRsa({ jwksUri: 'https://example.com/.well-known/jwks.json', cache: true });
          private safeJwks = jwksRsa({ jwksUri: 'https://example.com/.well-known/jwks.json', timeout: 3000 });
          async canActivate() {
            await this.cognito.send(new GetUserCommand({ AccessToken: 'x' }));
            await this.redis.set('user:1', 'ok');
            await this.redis.set('user:2', 'ok', { EX: 60 });
            await this.redis.set('user:3', 'ok', TTL_SECONDS);
            this.cache.set('k', await this.kms.decrypt(blob));
          }
        }
      `,
      'lambdas/auth/index.ts': `
        const goodClient = new KMSClient({});
        export const handler = async (event: any) => {
          const badClient = new CognitoIdentityProviderClient({});
          return { ok: Boolean(goodClient && badClient) };
        };
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const found = rulesFound(res);
      assert.equal(found.filter((r) => r === 'auth-cognito-hotpath-api').length, 1);
      assert.equal(found.filter((r) => r === 'auth-jwks-missing-timeout').length, 1);
      assert.equal(found.filter((r) => r === 'lambda-sdk-client-in-handler').length, 1);
      assert.equal(found.filter((r) => r === 'cache-unsafe-or-unbounded').length, 2);
    },
  );
});

test('terraform/opentofu IaC rules: SQS ratio, API GW perf, RDS/Redis/NLB', () => {
  withTempWorkspace(
    {
      'infra/bad.tf': `
        resource "aws_sqs_queue" "jobs" {
          name                       = "jobs"
          visibility_timeout_seconds = 60
        }
        resource "aws_lambda_event_source_mapping" "jobs_esm" {
          event_source_arn = aws_sqs_queue.jobs.arn
          function_name    = "worker"
        }
        resource "aws_api_gateway_authorizer" "auth" {
          name                           = "auth"
          authorizer_result_ttl_in_seconds = 0
        }
        resource "aws_api_gateway_rest_api" "api" {
          name = "api"
        }
        resource "aws_db_instance" "db" {
          parameter_group_name = "default.postgres15"
        }
        resource "aws_elasticache_parameter_group" "redis" {
          parameter {
            name  = "maxmemory-policy"
            value = "noeviction"
          }
        }
        resource "aws_lb" "nlb" {
          load_balancer_type               = "network"
          enable_cross_zone_load_balancing = false
        }
      `,
      'infra/good.tf': `
        resource "aws_sqs_queue" "good_jobs" {
          name                       = "good-jobs"
          visibility_timeout_seconds = 360
        }
        resource "aws_sqs_queue" "good_jobs_dlq" {
          name                       = "good-jobs-dlq"
          visibility_timeout_seconds = 30
        }
        resource "aws_lambda_event_source_mapping" "good_esm" {
          event_source_arn = aws_sqs_queue.good_jobs.arn
          scaling_config {
            maximum_concurrency = 15
          }
        }
        resource "aws_api_gateway_rest_api" "good_api" {
          name                     = "good-api"
          minimum_compression_size = 1024
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const bad = res.findings.filter((f) => f.file.includes('bad.tf')).map((f) => f.rule);
      const good = res.findings.filter((f) => f.file.includes('good.tf'));
      assert.equal(bad.filter((r) => r === 'iac-sqs-visibility-ratio').length, 2);
      assert.equal(bad.filter((r) => r === 'iac-apigw-perf-config').length, 2);
      assert.equal(bad.filter((r) => r === 'iac-rds-redis-perf-config').length, 3);
      assert.deepEqual(good, []);
    },
  );
});

test('inline suppression, baseline ratchet, and CLI exit codes', () => {
  withTempWorkspace(
    {
      'src/service.ts': `
        export class Svc {
          async run(ids: string[]) {
            // perf-scan:ignore orm-query-in-loop
            for (const id of ids) {
              await this.ordersRepo.findOne({ where: { id } });
            }
            return fs.readFileSync('x');
          }
        }
      `,
    },
    (dir) => {
      // Inline suppression hides orm-query-in-loop, leaving only node-sync-eventloop-blocker
      const res = scanPath(dir);
      assert.deepEqual(rulesFound(res), ['node-sync-eventloop-blocker']);

      // CLI fails with exit code 1 on error
      let exitCode = 0;
      try {
        execFileSync(process.execPath, [CLI, '--root', dir, '--json'], { encoding: 'utf8' });
      } catch (err) {
        exitCode = err.status;
      }
      assert.equal(exitCode, 1);

      // Write baseline, then re-run with --baseline -> exit 0
      const baselineFile = path.join(dir, '.perf-baseline.json');
      execFileSync(process.execPath, [CLI, '--root', dir, '--write-baseline', baselineFile], { encoding: 'utf8' });
      const writtenBaseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
      assert.equal(writtenBaseline.count, 1);
      assert.equal(typeof writtenBaseline.fingerprints, 'object');
      assert.ok(!Array.isArray(writtenBaseline.fingerprints));

      const out = execFileSync(process.execPath, [CLI, '--root', dir, '--baseline', baselineFile, '--json'], {
        encoding: 'utf8',
      });
      const parsed = JSON.parse(out);
      assert.equal(parsed.counts.total, 0);
      assert.equal(parsed.counts.suppressedByBaseline, 1);
    },
  );
});

test('baseline ratchet tracks occurrence counts and remains backward-compatible with string arrays', () => {
  withTempWorkspace(
    {
      'src/dup.service.ts': `
        export class DupService {
          run() {
            const a = fs.readFileSync('a', 'utf8');
            return a;
          }
        }
      `,
    },
    (dir) => {
      const baselineFile = path.join(dir, '.perf-baseline.json');
      execFileSync(process.execPath, [CLI, '--root', dir, '--write-baseline', baselineFile], { encoding: 'utf8' });

      // Add a second occurrence with the exact same fingerprint (same rule, file, message)
      fs.writeFileSync(
        path.join(dir, 'src/dup.service.ts'),
        `
        export class DupService {
          run() {
            const a = fs.readFileSync('a', 'utf8');
            const b = fs.readFileSync('b', 'utf8');
            return a + b;
          }
        }
      `,
        'utf8',
      );

      let exitCode = 0;
      let stdout = '';
      try {
        execFileSync(process.execPath, [CLI, '--root', dir, '--baseline', baselineFile, '--json'], {
          encoding: 'utf8',
        });
      } catch (err) {
        exitCode = err.status;
        stdout = err.stdout;
      }
      assert.equal(exitCode, 1);
      const parsed = JSON.parse(stdout);
      assert.equal(parsed.counts.suppressedByBaseline, 1);
      assert.equal(parsed.counts.total, 1);
      assert.equal(parsed.counts.staleBaselineCount, 0);

      // Re-write baseline with 2 occurrences and confirm count === sum of occurrences
      execFileSync(process.execPath, [CLI, '--root', dir, '--write-baseline', baselineFile], { encoding: 'utf8' });
      const b2 = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
      assert.equal(b2.count, 2);
      const fpKey = Object.keys(b2.fingerprints)[0];
      assert.equal(b2.fingerprints[fpKey], 2);

      // Legacy plain-array baseline defaults each entry to count 1
      const legacyFile = path.join(dir, '.legacy-baseline.json');
      fs.writeFileSync(legacyFile, JSON.stringify({ version: 1, fingerprints: [fpKey] }), 'utf8');
      let legacyExit = 0;
      let legacyStdout = '';
      try {
        execFileSync(process.execPath, [CLI, '--root', dir, '--baseline', legacyFile, '--json'], {
          encoding: 'utf8',
        });
      } catch (err) {
        legacyExit = err.status;
        legacyStdout = err.stdout;
      }
      assert.equal(legacyExit, 1);
      const legacyParsed = JSON.parse(legacyStdout);
      assert.equal(legacyParsed.counts.suppressedByBaseline, 1);
      assert.equal(legacyParsed.counts.total, 1);
    },
  );
});

test('regex literals with quotes and // do not corrupt loop or transaction scanning', () => {
  withTempWorkspace(
    {
      'src/regex.service.ts': `
        export class RegexService {
          async cleanLoops(items: string[]) {
            for (const s of items) {
              const stripped = s.replace(/'/g, '').replace(/https?:\\/\\//i, '');
              const quotes = s.replace(/['"]/g, '');
              const ratio = stripped.length / 2;
              if (ratio > 0 && quotes.length > 0) {
                continue;
              }
            }
            // DB call AFTER loop must NOT be attributed to the loop
            await this.ordersRepo.findOne({ where: { id: '1' } });
          }

          async txWithRegex() {
            await this.dataSource.transaction(async (manager) => {
              const cleaned = 'https://a.com'.replace(/https?:\\/\\//, '').replace(/'/g, '');
              await manager.save({ cleaned });
            });
            // External fetch AFTER transaction must NOT trigger pool-io-in-transaction
            await fetch('https://api.example.com/after-tx');
          }

          async badTxWithRegex() {
            await this.dataSource.transaction(async (manager) => {
              const cleaned = 'a'.replace(/'/g, '').replace(/https?:\\/\\//, '');
              await manager.save({ cleaned });
              await fetch('https://api.example.com/inside-tx');
            });
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      assert.deepEqual(rulesFound(res), ['pool-io-in-transaction']);
      assert.ok(res.findings[0].message.includes('fetch'));
    },
  );
});

test('typeorm FK index and lazy Promise relation edge cases', () => {
  withTempWorkspace(
    {
      'src/entities/multiline-and-typed-index.entity.ts': `
        @Entity('invoices')
        @Index((e: Invoice) => [e.organizationId, e.createdAt])
        export class Invoice {
          @PrimaryGeneratedColumn('uuid') id: string;

          @Column({ name: 'organization_id' })
          organizationId: string;

          @ManyToOne(() => Org)
          @JoinColumn({
            name: 'organization_id',
          })
          organization: Org;

          @OneToMany(() => Item, (i) => i.invoice)
          @ApiProperty({ type: () => Item })
          items: Promise<Item[]>;
        }
      `,
      'src/entities/false-negative-guards.entity.ts': `
        @Entity('payments')
        @Index(['status', 'organizationId'])
        @Index(['otherCol'])
        export class Payment {
          @PrimaryGeneratedColumn('uuid') id: string;

          @Column({ name: 'organization_id' })
          organizationId: string;

          @ManyToOne(() => Org)
          @JoinColumn({
            name: 'organization_id',
          })
          organization: Org;
        }
      `,
      'src/entities/scalar-prop-index.entity.ts': `
        @Entity('receipts')
        export class Receipt {
          @PrimaryGeneratedColumn('uuid') id: string;

          @Index()
          @Column({ name: 'organization_id' })
          organizationId: string;

          @ManyToOne(() => Org)
          @JoinColumn({
            name: 'organization_id',
          })
          organization: Org;
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const byFile = (needle) => res.findings.filter((f) => f.file.includes(needle));

      // Invoice: covered by typed arrow @Index, multi-line @JoinColumn does not emit "nameId",
      // non-lazy @ManyToOne does NOT emit duplicate orm-lazy-promise-relation, only @OneToMany does.
      const invFindings = byFile('multiline-and-typed-index');
      assert.deepEqual(invFindings.map((f) => f.rule), ['orm-lazy-promise-relation']);
      assert.equal(invFindings[0].message, 'items: Promise<...>');

      // Payment: trailing composite index col and class-level @Index(['otherCol']) do NOT cover organization_id
      const payFindings = byFile('false-negative-guards');
      assert.deepEqual(payFindings.map((f) => f.rule), ['orm-unindexed-foreign-key']);
      assert.ok(payFindings[0].message.includes('"organization_id"'));

      // Receipt: property-level @Index() on scalar organizationId covers @ManyToOne
      assert.deepEqual(byFile('scalar-prop-index'), []);
    },
  );
});

test('lambda-sdk-client-in-handler detects typed handlers, destructured params, and inline object types', () => {
  withTempWorkspace(
    {
      'lambdas/api/index.ts': `
        export const handler: APIGatewayProxyHandler = async (event, _ctx) => {
          const s3 = new S3Client({});
          return { statusCode: 200, body: String(Boolean(s3)) };
        };
      `,
      'lambdas/sqs/index.ts': `
        export const handler: SQSHandler = async ({ Records }) => {
          const sqs = new SQSClient({});
          return { count: Records.length, ok: Boolean(sqs) };
        };
      `,
      'lambdas/inline-types/index.ts': `
        export const handler = async (event: { id: string }): Promise<{ statusCode: number }> => {
          const db = new DynamoDBClient({});
          return { statusCode: db && event.id ? 200 : 500 };
        };
      `,
      'lambdas/fn-decl/index.ts': `
        export async function handler({ id }: { id: string }): Promise<{ ok: boolean }> {
          const pool = new Pool({});
          return { ok: Boolean(id && pool) };
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const lambdaFindings = res.findings.filter((f) => f.rule === 'lambda-sdk-client-in-handler');
      assert.equal(lambdaFindings.length, 4);
    },
  );
});

test('cache-unsafe-or-unbounded allows Redis jtiBlocklist with TTL while blocking in-process revocation and KMS cache', () => {
  withTempWorkspace(
    {
      'src/auth/revocation.service.ts': `
        export class RevocationService {
          async run(jti: string, blob: Buffer) {
            // Valid per cognito-auth-hotpath.md: Redis JTI blocklist with explicit TTL
            await this.redis.set(\`jtiBlocklist:\${jti}\`, '1', { EX: 900 });
            // Invalid: Redis JTI blocklist WITHOUT TTL
            await this.redis.set(\`jtiBlocklist:\${jti}\`, '1');
            // Invalid: in-process cache storing revocation state
            this.lruCache.set(\`isRevoked:\${jti}\`, true);
            // Invalid: KMS decrypt written to Redis (even with TTL)
            await this.redisClient.set('sec:1', await this.kms.decrypt(blob), { EX: 60 });
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const cacheFindings = res.findings.filter((f) => f.rule === 'cache-unsafe-or-unbounded');
      assert.equal(cacheFindings.length, 3);
      assert.ok(cacheFindings.some((f) => f.message.includes('without explicit TTL')));
      assert.ok(cacheFindings.some((f) => f.message.includes('in-process cache')));
      assert.ok(cacheFindings.some((f) => f.message.includes('KMS/envelope')));
    },
  );
});

test('orm-query-in-loop handles non-awaited call before awaited call and deduplicates nested loops', () => {
  withTempWorkspace(
    {
      'src/loops.service.ts': `
        export class LoopsService {
          async masked(items: any[]) {
            for (const item of items) {
              const q = qb.update(Order);
              await this.ordersRepo.save(item);
            }
          }

          async nested(orgs: any[]) {
            for (const org of orgs) {
              for (const id of org.ids) {
                await this.ordersRepo.findOne({ where: { id } });
              }
            }
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const loopFindings = res.findings.filter((f) => f.rule === 'orm-query-in-loop');
      assert.equal(loopFindings.length, 2);
      assert.ok(loopFindings.some((f) => f.message.includes('ordersRepo.save')));
      assert.ok(loopFindings.some((f) => f.message.includes('ordersRepo.findOne')));
    },
  );
});

test('orm-cartesian-multi-join QueryBuilder message recommends separate In(parentIds) queries', () => {
  withTempWorkspace(
    {
      'src/qb.service.ts': `
        export class QbService {
          async load() {
            return this.ordersRepo.createQueryBuilder('o')
              .leftJoinAndSelect('o.items', 'i')
              .leftJoinAndSelect('o.payments', 'p')
              .getMany();
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const qbFindings = res.findings.filter((f) => f.rule === 'orm-cartesian-multi-join');
      assert.equal(qbFindings.length, 1);
      assert.ok(qbFindings[0].message.includes('In(parentIds)'));
      assert.ok(!qbFindings[0].message.includes("without relationLoadStrategy: 'query'"));
    },
  );
});

test('CLI validation: empty --rules, corrupt baseline/allowlist JSON, and --write-baseline I/O error exit 2', () => {
  withTempWorkspace(
    {
      'src/ok.ts': 'export const ok = 1;\n',
    },
    (dir) => {
      const expectExit2 = (args) => {
        let status = 0;
        try {
          execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', stdio: 'pipe' });
        } catch (err) {
          status = err.status;
        }
        assert.equal(status, 2, `Expected exit 2 for args: ${JSON.stringify(args)}`);
      };

      // Empty parsed --rules list
      expectExit2(['--root', dir, '--rules', ',']);
      expectExit2(['--root', dir, '--rules', ' , , ']);

      // Corrupt baseline / allowlist payloads (null, primitive, plain object without fingerprints)
      for (const [name, content] of [
        ['null.json', 'null'],
        ['num.json', '42'],
        ['str.json', '"oops"'],
        ['empty-obj.json', '{}'],
        ['null-fps.json', '{"fingerprints": null}'],
      ]) {
        const fp = path.join(dir, name);
        fs.writeFileSync(fp, content, 'utf8');
        expectExit2(['--root', dir, '--baseline', fp]);
        expectExit2(['--root', dir, '--allowlist', fp]);
      }

      // --write-baseline I/O error (target path is an existing directory)
      const dirAsFile = path.join(dir, 'existing-dir');
      fs.mkdirSync(dirAsFile);
      expectExit2(['--root', dir, '--write-baseline', dirAsFile]);
    },
  );
});

test('HCL heredocs with apostrophes/backticks/braces and JS nested template literals lex cleanly', () => {
  withTempWorkspace(
    {
      'infra/heredoc.tf': `
        resource "aws_sqs_queue" "heredoc_jobs" {
          name = "heredoc-jobs"
          policy = <<-EOF
            # Not a comment; Don't break on apostrophe, \`backtick\`, or } brace
            {
              "Version": "2012-10-17",
              "Statement": [{ "Effect": "Allow" }]
            }
          EOF
          visibility_timeout_seconds = 60
        }
      `,
      'src/templates.service.ts': `
        export class TemplatesService {
          async loops(items: string[], cond: boolean) {
            for (const item of items) {
              const label = \`item \${\`it's ok\`}\`;
              const url = \`\${cond ? \`https://a.com\` : \`https://b.com\`}\`;
              if (label && url) continue;
            }
            // DB call AFTER loop must NOT trigger orm-query-in-loop
            await this.ordersRepo.findOne({ where: { id: '1' } });
          }

          async tx(cond: boolean) {
            await this.dataSource.transaction(async (manager) => {
              const s = \`prefix \${cond ? \`https://a.com\` : \`it's ok\`}\`;
              await manager.save({ s });
            });
            // External fetch AFTER transaction must NOT trigger pool-io-in-transaction
            await fetch('https://api.example.com/after-tx');
          }

          async badTx(cond: boolean) {
            await this.dataSource.transaction('SERIALIZABLE', async (manager) => {
              const s = \`prefix \${\`it's \${cond ? \`https://a.com\` : \`ok\`}\`}\`;
              await manager.save({ s });
              await fetch('https://api.example.com/inside-tx');
            });
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const tfFindings = res.findings.filter((f) => f.file.includes('heredoc.tf')).map((f) => f.rule);
      const tsFindings = res.findings.filter((f) => f.file.includes('templates.service.ts')).map((f) => f.rule);
      assert.deepEqual(tfFindings, ['iac-sqs-visibility-ratio']);
      assert.deepEqual(tsFindings, ['pool-io-in-transaction']);
    },
  );
});

test('rule accuracy: ioredis NX/XX/GET without TTL, SET SESSION/TIME ZONE, tx isolation arg, @Unique/@Column(unique), semi:false entities', () => {
  withTempWorkspace(
    {
      'src/redis-and-sql.service.ts': `
        export class RedisAndSqlService {
          async run() {
            // Must flag: ioredis non-TTL flags without EX/PX/KEEPTTL
            await this.redis.set('lock:1', '1', 'NX');
            await this.redis.set('lock:2', '1', 'XX', 'GET');
            // Must NOT flag: ioredis flags with explicit TTL
            await this.redis.set('lock:3', '1', 'NX', 'EX', 30);
            await this.redis.set('lock:4', '1', 'KEEPTTL');

            // Must flag: SET SESSION and SET [SESSION] TIME ZONE
            await this.dataSource.query("SET SESSION work_mem = '64MB'");
            await this.dataSource.query("SET TIME ZONE 'UTC'");
            await this.dataSource.query("SET SESSION TIME ZONE 'America/Sao_Paulo'");
            // Must NOT flag: SET LOCAL TIME ZONE
            await this.dataSource.query("SET LOCAL TIME ZONE 'UTC'");

            // Must flag: TypeORM transaction overload with isolation level
            await this.dataSource.transaction('REPEATABLE READ', async (manager) => {
              await manager.save({ ok: true });
              await fetch('https://api.example.com/notify');
            });
          }
        }
      `,
      'src/entities/unique-covered.entity.ts': `
        @Entity('unique_orders')
        @Unique(['organizationId', 'code'])
        export class UniqueOrder {
          @PrimaryGeneratedColumn('uuid') id: string

          @Column({ name: 'organization_id' })
          organizationId: string

          @ManyToOne(() => Org)
          @JoinColumn({ name: 'organization_id' })
          organization: Org

          @Column({ name: 'external_account_id', unique: true })
          externalAccountId: string

          @ManyToOne(() => Account)
          @JoinColumn({ name: 'external_account_id' })
          externalAccount: Account
        }
      `,
      'src/entities/semi-false-no-bleed.entity.ts': `
        @Entity('semi_false_orders')
        export class SemiFalseOrder {
          @PrimaryGeneratedColumn('uuid') id: string

          @Column({ name: 'organization_id' })
          organizationId: string

          @Index()
          @Column()
          code: string

          @ManyToOne(() => Org)
          @JoinColumn({ name: 'organization_id' })
          organization: Org
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const byFile = (needle) => res.findings.filter((f) => f.file.includes(needle)).map((f) => f.rule);

      const svcRules = byFile('redis-and-sql.service.ts');
      assert.equal(svcRules.filter((r) => r === 'cache-unsafe-or-unbounded').length, 2);
      assert.equal(svcRules.filter((r) => r === 'pool-session-state-in-tx-pool').length, 3);
      assert.equal(svcRules.filter((r) => r === 'pool-io-in-transaction').length, 1);

      assert.deepEqual(byFile('unique-covered.entity.ts'), []);
      assert.deepEqual(byFile('semi-false-no-bleed.entity.ts'), ['orm-unindexed-foreign-key']);
    },
  );
});

test('orm-cartesian-multi-join bounds QueryBuilder slices in semi:false files without cross-method bleed', () => {
  withTempWorkspace(
    {
      'src/semi-false-good.service.ts': `
        export class SemiFalseGoodService {
          async loadItems() {
            return this.ordersRepo
              .createQueryBuilder('o')
              .leftJoinAndSelect('o.items', 'i')
              .getMany()
          }

          async loadPayments() {
            return this.ordersRepo
              .createQueryBuilder('o')
              .leftJoinAndSelect('o.payments', 'p')
              .getOne()
          }

          applyExtraJoin(qb: any) {
            return qb.leftJoinAndSelect('o.notes', 'n').getCount()
          }

          baseItemsBuilder() {
            return this.ordersRepo
              .createQueryBuilder('o')
              .leftJoinAndSelect('o.items', 'i')
          }

          basePaymentsBuilder() {
            return this.ordersRepo
              .createQueryBuilder('o')
              .leftJoinAndSelect('o.payments', 'p')
          }
        }
      `,
      'src/semi-false-bad.service.ts': `
        export class SemiFalseBadService {
          async loadBoth() {
            return this.ordersRepo
              .createQueryBuilder('o')
              .leftJoinAndSelect('o.items', 'i')
              .leftJoinAndSelect('o.payments', 'p')
              .getManyAndCount()
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const goodFindings = res.findings.filter((f) => f.file.includes('semi-false-good.service.ts'));
      const badFindings = res.findings.filter((f) => f.file.includes('semi-false-bad.service.ts'));
      assert.deepEqual(goodFindings, []);
      assert.deepEqual(
        badFindings.map((f) => f.rule),
        ['orm-cartesian-multi-join'],
      );
    },
  );
});

test('pool-io-in-transaction ignores member .fetch() methods while catching standalone and global fetch()', () => {
  withTempWorkspace(
    {
      'src/tx-fetch.service.ts': `
        export class TxFetchService {
          async safeMemberFetch(id: string) {
            await this.dataSource.transaction(async (manager) => {
              await this.fetch(id);
              await this.repo.fetch(id);
              await this.loader?.fetch(id);
              await this.wrapper.globalThis.fetch(id);
              await manager.save({ id });
            });

            await this.qr.startTransaction();
            await this.repo.fetch(id);
            await this.qr.commitTransaction();
          }

          async unsafeGlobalFetch(id: string) {
            await this.dataSource.transaction(async (manager) => {
              await this.fetch(id);
              await fetch('https://api.example.com/a');
              await manager.save({ id });
            });

            await this.dataSource.transaction(async (manager) => {
              await globalThis.fetch('https://api.example.com/b');
              await manager.save({ id });
            });

            await this.qr.startTransaction();
            await window.fetch('https://api.example.com/c');
            await this.qr.commitTransaction();
          }
        }
      `,
    },
    (dir) => {
      const res = scanPath(dir);
      const txFindings = res.findings.filter((f) => f.rule === 'pool-io-in-transaction');
      assert.equal(txFindings.length, 3);
      assert.ok(txFindings.some((f) => f.message.includes('(fetch(')));
      assert.ok(txFindings.some((f) => f.message.includes('(globalThis.fetch(')));
      assert.ok(txFindings.some((f) => f.message.includes('(window.fetch(')));
    },
  );
});
