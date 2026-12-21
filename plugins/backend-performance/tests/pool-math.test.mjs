import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateRdsMaxConnections, evaluatePoolMath } from '../skills/backend-performance/scripts/pool-math.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, '../skills/backend-performance/scripts/pool-math.mjs');

test('estimates RDS PostgreSQL default max_connections from RAM', () => {
  // 4 GiB db.t4g.medium -> ~450 conns (minus RDS overhead ~410-450)
  assert.equal(estimateRdsMaxConnections(4), 450);
  assert.equal(estimateRdsMaxConnections(64), 5000);
});

test('flags RDS Proxy borrow timeout >= API timeout and proxy oversubscription', () => {
  const failBorrow = evaluatePoolMath({
    maxConnections: 410,
    ecsMaxTasks: 6,
    ecsPoolMax: 10,
    rdsProxy: true,
    proxyEcsPct: 50,
    proxyLambdaPct: 35,
    borrowTimeoutS: 120,
    apiTimeoutS: 29,
  });
  assert.equal(failBorrow.overall, 'FAIL');
  assert.equal(failBorrow.checks[0].status, 'FAIL');

  const healthy = evaluatePoolMath({
    maxConnections: 410,
    ecsMaxTasks: 6,
    ecsPoolMax: 10,
    rdsProxy: true,
    proxyEcsPct: 50,
    proxyLambdaPct: 35,
    borrowTimeoutS: 10,
    apiTimeoutS: 29,
  });
  assert.equal(healthy.overall, 'PASS');
  assert.equal(healthy.checks[0].metrics.adminHeadroom, 62);
});

test('flags direct-to-RDS rolling-deploy connection exhaustion', () => {
  const res = evaluatePoolMath({
    maxConnections: 100,
    ecsMaxTasks: 6,
    ecsPoolMax: 10,
    rollingMultiplier: 2,
    adminReserve: 20,
    rdsProxy: false,
  });
  assert.equal(res.overall, 'FAIL');
  assert.equal(res.checks[0].metrics.totalPeakDirect, 140);
  assert.equal(res.checks[0].metrics.safeDirectPoolMaxPerTask, 6);
});

test('checks SQS visibility ratio >= 6x Lambda timeout', () => {
  const bad = evaluatePoolMath({ lambdaTimeoutS: 30, sqsVisibilityS: 60 });
  assert.equal(bad.overall, 'FAIL');
  assert.equal(bad.checks[0].metrics.recommendedMinVisibilityS, 180);

  const ok = evaluatePoolMath({ lambdaTimeoutS: 30, sqsVisibilityS: 180 });
  assert.equal(ok.overall, 'PASS');
});

test('projects Sentry monthly span budget and CLI exit codes', () => {
  const over = evaluatePoolMath({
    rps: 20,
    sampleRate: 0.25,
    spansPerReq: 30,
    monthlyBudget: 100_000_000,
  });
  assert.equal(over.overall, 'FAIL');

  const out = execFileSync(
    process.execPath,
    [CLI, '--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--json'],
    { encoding: 'utf8' },
  );
  assert.equal(JSON.parse(out).overall, 'PASS');

  let badStatus = 0;
  try {
    execFileSync(process.execPath, [CLI, '--lambda-timeout-s', '30', '--sqs-visibility-s', '60'], {
      encoding: 'utf8',
    });
  } catch (err) {
    badStatus = err.status;
  }
  assert.equal(badStatus, 1);
});

test('rejects invalid numeric values, out-of-range sample rates, and half-specified flag pairs with exit 2', () => {
  const invalidCases = [
    ['--max-connections', ''],
    ['--max-connections', '   '],
    ['--max-connections', '0'],
    ['--lambda-timeout-s', '0', '--sqs-visibility-s', '60'],
    ['--rps', '10', '--sample-rate', '1.5'],
    ['--max-connections', '410', '--lambda-timeout-s', '30'],
    ['--max-connections', '410', '--sqs-visibility-s', '180'],
    ['--max-connections', '410', '--rps', '20'],
    ['--max-connections', '410', '--sample-rate', '0.5'],
    ['--max-connections', '410', '--rds-proxy', '--borrow-timeout-s', '120'],
    ['--max-connections', '410', '--rds-proxy', '--api-timeout-s', '29'],
    ['--max-connections', '410', '--borrow-timeout-s', '10', '--api-timeout-s', '29'],
  ];

  for (const args of invalidCases) {
    let status = 0;
    try {
      execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      status = err.status;
    }
    assert.equal(status, 2, `Expected exit code 2 for args: ${JSON.stringify(args)}`);
  }

  // Valid boundary: sample-rate 0 and 1 are allowed
  const zeroSample = execFileSync(process.execPath, [CLI, '--rps', '10', '--sample-rate', '0', '--json'], {
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(zeroSample).overall, 'PASS');
});

test('rejects orphaned pool/proxy/Sentry flags, proxy pct > 100, and --admin-reserve with --rds-proxy', () => {
  const invalidCases = [
    // Pool/proxy flags without --max-connections or --db-ram-gib (even alongside another valid group)
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--rds-proxy', '--borrow-timeout-s', '120', '--api-timeout-s', '29'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--ecs-max-tasks', '4'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--ecs-pool-max', '20'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--rolling-multiplier', '2'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--lambda-max-conc', '50'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--lambda-pool-max', '2'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--admin-reserve', '20'],
    // --proxy-ecs-pct / --proxy-lambda-pct without --rds-proxy or > 100
    ['--max-connections', '410', '--proxy-ecs-pct', '50'],
    ['--max-connections', '410', '--proxy-lambda-pct', '35'],
    ['--max-connections', '410', '--rds-proxy', '--proxy-ecs-pct', '101'],
    ['--max-connections', '410', '--rds-proxy', '--proxy-lambda-pct', '150'],
    // --admin-reserve combined with --rds-proxy
    ['--max-connections', '410', '--rds-proxy', '--admin-reserve', '30'],
    // Sentry budget flags without --rps + --sample-rate
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--monthly-budget', '1000000'],
    ['--lambda-timeout-s', '30', '--sqs-visibility-s', '180', '--spans-per-req', '20'],
  ];

  for (const args of invalidCases) {
    let status = 0;
    try {
      execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      status = err.status;
    }
    assert.equal(status, 2, `Expected exit code 2 for args: ${JSON.stringify(args)}`);
  }

  // Help documents --admin-reserve
  const helpOut = execFileSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.ok(helpOut.includes('--admin-reserve'));
});
