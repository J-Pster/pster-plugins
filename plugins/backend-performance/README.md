# backend-performance

End-to-end backend performance auditing, bottleneck hunting, and evidence-backed optimization for production **PostgreSQL + NestJS + TypeORM + Node.js + AWS Cognito + AWS (ECS Fargate, RDS/RDS Proxy, ElastiCache Redis, API Gateway, NLB/ALB, Lambda, SQS)** architectures.

## What is included

| Component | Path | Purpose |
| :--- | :--- | :--- |
| **Domain Router Skill** | `skills/backend-performance/SKILL.md` | Routes performance work across 7 modes (`audit`, `postgres`, `nestjs-runtime`, `cognito-auth`, `aws-infra`, `caching`, `benchmark-review`) with a mandatory script-first and measure-before-fix loop. |
| **Static Performance Scanner** | `skills/backend-performance/scripts/perf-scan.mjs` | Zero-dependency Node 22+ CLI scanning TypeScript/NestJS/TypeORM/Lambda code and OpenTofu/Terraform `.tf` files across 20 deterministic performance rules with `--json`, `--fail-on`, `--baseline` ratchet, and inline `perf-scan:ignore <rule>` suppressions. |
| **Pool & Sizing Calculator** | `skills/backend-performance/scripts/pool-math.mjs` | Zero-dependency Node 22+ CLI verifying PostgreSQL connection pool math (direct and RDS Proxy), rolling-deploy headroom, SQS visibility ratios, and Sentry span budgets. |
| **L3 Deep Reference Manuals** | `skills/backend-performance/references/*.md` | 6 focused manuals: PostgreSQL 15-18 runtime tuning, NestJS/TypeORM/Node runtime, Cognito/auth hot path, AWS topology audit, multi-tier caching & concurrency, and benchmarking + Enterprise Decision Brief rubric. |
| **Read-Only Review Agents** | `agents/perf-skeptic.md`, `agents/query-plan-auditor.md` | Fresh-context adversarial reviewers that red-team performance PRs, `EXPLAIN (ANALYZE, BUFFERS)` plans, and Sentry span waterfalls before shipping. |
| **Unit Tests** | `tests/perf-scan.test.mjs`, `tests/pool-math.test.mjs` | `node:test` suites covering all 20 scanner rules, false-positive guards, baseline ratchet workflows, and capacity math. |

## Quick start

```bash
# 1. Run deterministic static performance scan across backend + IaC repos
node plugins/backend-performance/skills/backend-performance/scripts/perf-scan.mjs \
  --root /path/to/backend --json

# 2. Freeze legacy findings into a shrink-only ratchet baseline
node plugins/backend-performance/skills/backend-performance/scripts/perf-scan.mjs \
  --root /path/to/backend --write-baseline .perf-baseline.json

# 3. Verify connection pool, RDS Proxy, SQS, and Sentry span budgets
node plugins/backend-performance/skills/backend-performance/scripts/pool-math.mjs \
  --max-connections 410 --ecs-max-tasks 6 --ecs-pool-max 10 \
  --rds-proxy --proxy-ecs-pct 50 --proxy-lambda-pct 35 \
  --lambda-timeout-s 30 --sqs-visibility-s 60 --json

# 4. Run plugin unit tests
node --test plugins/backend-performance/tests/*.test.mjs
```

## Boundaries and composition

- **Universal doctrine + house rules:** Always inspect target-repo rules (`AGENTS.md`, `CLAUDE.md`, `.claude/rules/`) first. Repo governance (such as owner approval before DDL/index changes or IaC guard wrappers) always takes precedence.
- **Composes with `postgres-architect`:** This plugin owns runtime latency, throughput, memory, query plans, indexing access patterns, pooling, ORM runtime queries, Cognito/auth hot paths, caching, and AWS performance topology. Schema modeling, data types, and zero-downtime DDL execution hand off to `postgres-architect` / `postgres-safe-migrations` when installed.

## License

MIT
