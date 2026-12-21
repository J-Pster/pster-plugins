#!/usr/bin/env node
/**
 * Zero-dependency backend capacity & pool sizing calculator.
 * Verifies:
 *   1. PostgreSQL connection pool math (direct vs RDS Proxy, rolling-deploy 2x spike)
 *   2. SQS VisibilityTimeout >= 6 * Lambda Timeout ratio
 *   3. Sentry monthly span budget projection
 *
 * Exit codes:
 *   0 - All checked budgets PASS or WARN only
 *   1 - One or more checks FAIL
 *   2 - CLI usage error
 */

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function estimateRdsMaxConnections(ramGiB) {
  // AWS RDS PostgreSQL default formula: LEAST(DBInstanceClassMemory / 9531392, 5000)
  const ramBytes = ramGiB * 1024 * 1024 * 1024;
  return Math.min(Math.floor(ramBytes / 9_531_392), 5000);
}

export function evaluatePoolMath(input) {
  const checks = [];
  const hasPool = input.maxConnections != null || input.dbRamGiB != null;

  if (hasPool) {
    const maxConn = input.maxConnections ?? estimateRdsMaxConnections(input.dbRamGiB);
    const ecsMaxTasks = input.ecsMaxTasks ?? 2;
    const ecsPoolMax = input.ecsPoolMax ?? 10;
    const rollingMult = input.rollingMultiplier ?? 2;
    const lambdaMaxConc = input.lambdaMaxConc ?? 0;
    const lambdaPoolMax = input.lambdaPoolMax ?? 1;
    const adminReserve = input.adminReserve ?? Math.max(20, Math.ceil(maxConn * 0.1));

    const ecsRollingClientConns = ecsMaxTasks * rollingMult * ecsPoolMax;
    const lambdaClientConns = lambdaMaxConc * lambdaPoolMax;

    if (input.rdsProxy) {
      const proxyEcsPct = input.proxyEcsPct ?? 50;
      const proxyLambdaPct = input.proxyLambdaPct ?? 35;
      const totalProxyPct = proxyEcsPct + proxyLambdaPct;
      const proxyTotalBackendConns = Math.floor((maxConn * totalProxyPct) / 100);
      const adminHeadroom = maxConn - proxyTotalBackendConns;

      let status = 'PASS';
      const notes = [];
      if (totalProxyPct > 90) {
        status = 'FAIL';
        notes.push(`Total RDS Proxy MaxConnectionsPercent (${totalProxyPct}%) exceeds 90%, starving admin/migration sessions.`);
      } else if (totalProxyPct > 85) {
        status = 'WARN';
        notes.push(`Total RDS Proxy MaxConnectionsPercent (${totalProxyPct}%) leaves tight admin/migration headroom (${adminHeadroom} conns).`);
      }

      if (input.borrowTimeoutS != null && input.apiTimeoutS != null && input.borrowTimeoutS >= input.apiTimeoutS) {
        status = 'FAIL';
        notes.push(`RDS Proxy ConnectionBorrowTimeout (${input.borrowTimeoutS}s) >= API timeout (${input.apiTimeoutS}s); align to 10-15s to prevent dead-client pileups.`);
      }

      const ecsProxyCap = Math.floor((maxConn * proxyEcsPct) / 100);
      if (ecsRollingClientConns > ecsProxyCap * 2) {
        notes.push(`ECS rolling peak clients (${ecsRollingClientConns}) > 2x ECS proxy backend cap (${ecsProxyCap}); verify zero session pinning or lower ecsPoolMax.`);
        if (status === 'PASS') status = 'WARN';
      }

      checks.push({
        check: 'postgres-rds-proxy-pool',
        status,
        metrics: {
          maxConnections: maxConn,
          totalProxyPct,
          proxyTotalBackendConns,
          ecsProxyBackendCap: ecsProxyCap,
          lambdaProxyBackendCap: Math.floor((maxConn * proxyLambdaPct) / 100),
          adminHeadroom,
          ecsRollingClientConns,
          lambdaClientConns,
        },
        notes,
      });
    } else {
      const totalPeakDirect = ecsRollingClientConns + lambdaClientConns + adminReserve;
      const availableForEcs = Math.max(0, maxConn - adminReserve - lambdaClientConns);
      const safeDirectPoolMaxPerTask = Math.floor(availableForEcs / Math.max(1, ecsMaxTasks * rollingMult));
      let status = 'PASS';
      const notes = [];
      if (totalPeakDirect > maxConn) {
        status = 'FAIL';
        notes.push(
          `Direct rolling-deploy peak (${totalPeakDirect} = ${ecsRollingClientConns} ECS + ${lambdaClientConns} Lambda + ${adminReserve} admin) exceeds max_connections (${maxConn}). Safe ecsPoolMax <= ${safeDirectPoolMaxPerTask} or adopt RDS Proxy.`,
        );
      } else if (totalPeakDirect > maxConn * 0.85) {
        status = 'WARN';
        notes.push(`Direct peak (${totalPeakDirect}) uses >85% of max_connections (${maxConn}). Safe ceiling per task: ${safeDirectPoolMaxPerTask}.`);
      }

      checks.push({
        check: 'postgres-direct-pool',
        status,
        metrics: {
          maxConnections: maxConn,
          ecsRollingClientConns,
          lambdaClientConns,
          adminReserve,
          totalPeakDirect,
          safeDirectPoolMaxPerTask,
        },
        notes,
      });
    }
  }

  if (input.lambdaTimeoutS != null && input.sqsVisibilityS != null) {
    const recommendedMin = input.lambdaTimeoutS * 6;
    const status = input.sqsVisibilityS < recommendedMin ? 'FAIL' : 'PASS';
    const notes = status === 'FAIL'
      ? [`SQS VisibilityTimeout (${input.sqsVisibilityS}s) < 6x Lambda timeout (${recommendedMin}s); risks duplicate redelivery storms.`]
      : [];
    checks.push({
      check: 'sqs-visibility-ratio',
      status,
      metrics: {
        lambdaTimeoutS: input.lambdaTimeoutS,
        sqsVisibilityS: input.sqsVisibilityS,
        recommendedMinVisibilityS: recommendedMin,
        ratio: Number((input.sqsVisibilityS / Math.max(1, input.lambdaTimeoutS)).toFixed(2)),
      },
      notes,
    });
  }

  if (input.rps != null && input.sampleRate != null) {
    const spansPerReq = input.spansPerReq ?? 25;
    const monthlySpans = Math.round(input.rps * 86_400 * 30 * input.sampleRate * spansPerReq);
    let status = 'PASS';
    const notes = [];
    if (input.monthlyBudget != null && monthlySpans > input.monthlyBudget) {
      status = 'FAIL';
      const maxSafeSample = Number(
        (input.monthlyBudget / Math.max(1, input.rps * 86_400 * 30 * spansPerReq)).toFixed(4),
      );
      notes.push(`Projected ${monthlySpans.toLocaleString('en-US')} spans/mo exceeds budget ${input.monthlyBudget.toLocaleString('en-US')}. Lower sampleRate <= ${maxSafeSample} or strip noisy middleware spans.`);
    }
    checks.push({
      check: 'sentry-span-budget',
      status,
      metrics: {
        rps: input.rps,
        sampleRate: input.sampleRate,
        spansPerReq,
        monthlySpans,
        monthlyBudget: input.monthlyBudget ?? null,
      },
      notes,
    });
  }

  const overall = checks.some((c) => c.status === 'FAIL')
    ? 'FAIL'
    : checks.some((c) => c.status === 'WARN')
      ? 'WARN'
      : 'PASS';

  return { overall, checks };
}

const POSITIVE_FLAGS = new Set([
  '--max-connections',
  '--db-ram-gib',
  '--ecs-max-tasks',
  '--ecs-pool-max',
  '--rolling-multiplier',
  '--lambda-pool-max',
  '--borrow-timeout-s',
  '--api-timeout-s',
  '--lambda-timeout-s',
  '--sqs-visibility-s',
  '--rps',
  '--spans-per-req',
  '--monthly-budget',
]);

function parseNum(flag, raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`Invalid numeric value for ${flag}: ${JSON.stringify(raw)}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid numeric value for ${flag}: ${raw}`);
  }
  if (POSITIVE_FLAGS.has(flag) && n <= 0) {
    throw new Error(`${flag} must be > 0 (got ${raw})`);
  }
  if (flag === '--sample-rate' && n > 1) {
    throw new Error(`${flag} must be between 0 and 1 (got ${raw})`);
  }
  if ((flag === '--proxy-ecs-pct' || flag === '--proxy-lambda-pct') && n > 100) {
    throw new Error(`${flag} must be between 0 and 100 (got ${raw})`);
  }
  return n;
}

function parseArgs(argv) {
  const opts = { json: false, help: false, rdsProxy: false };
  const map = {
    '--max-connections': 'maxConnections',
    '--db-ram-gib': 'dbRamGiB',
    '--ecs-max-tasks': 'ecsMaxTasks',
    '--ecs-pool-max': 'ecsPoolMax',
    '--rolling-multiplier': 'rollingMultiplier',
    '--proxy-ecs-pct': 'proxyEcsPct',
    '--proxy-lambda-pct': 'proxyLambdaPct',
    '--lambda-max-conc': 'lambdaMaxConc',
    '--lambda-pool-max': 'lambdaPoolMax',
    '--admin-reserve': 'adminReserve',
    '--borrow-timeout-s': 'borrowTimeoutS',
    '--api-timeout-s': 'apiTimeoutS',
    '--lambda-timeout-s': 'lambdaTimeoutS',
    '--sqs-visibility-s': 'sqsVisibilityS',
    '--rps': 'rps',
    '--sample-rate': 'sampleRate',
    '--spans-per-req': 'spansPerReq',
    '--monthly-budget': 'monthlyBudget',
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--rds-proxy') opts.rdsProxy = true;
    else if (map[a] && argv[i + 1] != null) opts[map[a]] = parseNum(a, argv[++i]);
    else throw new Error(`Unknown or incomplete argument: ${a}`);
  }

  if (!opts.help) {
    if ((opts.lambdaTimeoutS != null) !== (opts.sqsVisibilityS != null)) {
      throw new Error('--lambda-timeout-s and --sqs-visibility-s must be provided together.');
    }
    if ((opts.rps != null) !== (opts.sampleRate != null)) {
      throw new Error('--rps and --sample-rate must be provided together.');
    }
    if ((opts.spansPerReq != null || opts.monthlyBudget != null) && (opts.rps == null || opts.sampleRate == null)) {
      throw new Error('--spans-per-req and --monthly-budget require both --rps and --sample-rate.');
    }
    const hasPoolTarget = opts.maxConnections != null || opts.dbRamGiB != null;
    const poolDependentFlags = [
      opts.rdsProxy && '--rds-proxy',
      opts.ecsMaxTasks != null && '--ecs-max-tasks',
      opts.ecsPoolMax != null && '--ecs-pool-max',
      opts.rollingMultiplier != null && '--rolling-multiplier',
      opts.proxyEcsPct != null && '--proxy-ecs-pct',
      opts.proxyLambdaPct != null && '--proxy-lambda-pct',
      opts.lambdaMaxConc != null && '--lambda-max-conc',
      opts.lambdaPoolMax != null && '--lambda-pool-max',
      opts.adminReserve != null && '--admin-reserve',
      opts.borrowTimeoutS != null && '--borrow-timeout-s',
      opts.apiTimeoutS != null && '--api-timeout-s',
    ].filter(Boolean);
    if (poolDependentFlags.length > 0 && !hasPoolTarget) {
      throw new Error(`${poolDependentFlags.join(', ')} require --max-connections or --db-ram-gib.`);
    }
    if ((opts.proxyEcsPct != null || opts.proxyLambdaPct != null) && !opts.rdsProxy) {
      throw new Error('--proxy-ecs-pct and --proxy-lambda-pct require --rds-proxy.');
    }
    if (opts.adminReserve != null && opts.rdsProxy) {
      throw new Error('--admin-reserve cannot be combined with --rds-proxy (RDS Proxy reserves headroom via MaxConnectionsPercent).');
    }
    if ((opts.borrowTimeoutS != null) !== (opts.apiTimeoutS != null)) {
      throw new Error('--borrow-timeout-s and --api-timeout-s must be provided together.');
    }
    if (opts.borrowTimeoutS != null && !opts.rdsProxy) {
      throw new Error('--borrow-timeout-s and --api-timeout-s require --rds-proxy.');
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node pool-math.mjs [options]

PostgreSQL Pool / RDS Proxy options:
  --max-connections <N>     RDS max_connections (or use --db-ram-gib <GiB>)
  --db-ram-gib <GiB>        Estimate RDS default max_connections from instance RAM
  --ecs-max-tasks <N>       Max ECS tasks under autoscaling (default: 2)
  --ecs-pool-max <N>        pg.Pool max per ECS task (default: 10)
  --rolling-multiplier <N>  Rolling deploy peak multiplier (default: 2)
  --admin-reserve <N>       Reserved admin/migration connections in direct mode (default: max(20, 10%))
  --rds-proxy               Evaluate RDS Proxy percentages instead of direct connections
  --proxy-ecs-pct <N>       ECS proxy MaxConnectionsPercent (default: 50)
  --proxy-lambda-pct <N>    Lambda proxy MaxConnectionsPercent (default: 35)
  --lambda-max-conc <N>     Max concurrent VPC Lambda invocations (default: 0)
  --lambda-pool-max <N>     Connections per Lambda container (default: 1)
  --borrow-timeout-s <N>    RDS Proxy ConnectionBorrowTimeout in seconds
  --api-timeout-s <N>       API Gateway / ingress timeout in seconds (e.g., 29)

SQS / Lambda options:
  --lambda-timeout-s <N>    Consumer Lambda timeout in seconds
  --sqs-visibility-s <N>    SQS queue VisibilityTimeout in seconds

Sentry Span Budget options:
  --rps <N>                 Average peak requests per second
  --sample-rate <0..1>      tracesSampler effective rate
  --spans-per-req <N>       Average spans per traced request (default: 25)
  --monthly-budget <N>      Monthly span budget cap

General:
  --json                    Emit structured JSON
  --help, -h                Show help
`);
}

export function runCli(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    printHelp();
    return 0;
  }
  const result = evaluatePoolMath(opts);
  if (result.checks.length === 0) {
    console.error('Error: Provide at least one check group (--max-connections/--db-ram-gib, --lambda-timeout-s + --sqs-visibility-s, or --rps + --sample-rate).');
    return 2;
  }

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[pool-math] Overall: ${result.overall}`);
    for (const c of result.checks) {
      console.log(`  [${c.status}] ${c.check}: ${JSON.stringify(c.metrics)}`);
      for (const note of c.notes) {
        console.log(`      - ${note}`);
      }
    }
  }
  return result.overall === 'FAIL' ? 1 : 0;
}

const isEntrypoint = (() => {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  process.exitCode = runCli(process.argv.slice(2));
}
