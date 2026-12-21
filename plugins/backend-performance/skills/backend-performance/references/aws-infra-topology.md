# AWS Infrastructure Performance Topology Audit

## Table of Contents
- [1. Read-Only Policy and IaC Precedence](#1-read-only-policy-and-iac-precedence)
- [2. RDS PostgreSQL and RDS Proxy Inspection](#2-rds-postgresql-and-rds-proxy-inspection)
- [3. ECS Fargate Compute, Sidecars, and Autoscaling](#3-ecs-fargate-compute-sidecars-and-autoscaling)
- [4. API Gateway, WAF, NLB, and ALB Ingress](#4-api-gateway-waf-nlb-and-alb-ingress)
- [5. ElastiCache Redis Eviction and Topology](#5-elasticache-redis-eviction-and-topology)
- [6. Lambda, SQS, and VPC Networking](#6-lambda-sqs-and-vpc-networking)

## 1. Read-Only Policy and IaC Precedence

All AWS CLI commands below are **strictly read-only** (`describe-*`, `list-*`, `get-*`). Never mutate AWS infrastructure via CLI, never print secret values, and always route approved infrastructure changes through the target repository's IaC workflow (e.g., OpenTofu / Terraform plan & approval). Pass your environment's AWS profile/region flags (e.g., `--region us-east-1`).

## 2. RDS PostgreSQL and RDS Proxy Inspection

### Read-Only Inspection Commands
```bash
# Instance class, storage/IOPS, Multi-AZ, Performance Insights, Enhanced Monitoring, param group
aws rds describe-db-instances --query \
  'DBInstances[].{Id:DBInstanceIdentifier,Class:DBInstanceClass,Engine:EngineVersion,Storage:StorageType,IOPS:Iops,MultiAZ:MultiAZ,PI:PerformanceInsightsEnabled,PIDays:PerformanceInsightsRetentionPeriod,EnhMon:MonitoringInterval,ParamGroup:DBParameterGroups[0].DBParameterGroupName,LogExports:EnabledCloudwatchLogsExports}'

# Check non-default parameters (or verify if stuck on default.postgres*)
aws rds describe-db-parameters --db-parameter-group-name <GROUP_NAME> --source user

# RDS Proxy pooling caps, borrow timeout, and session pinning filters
aws rds describe-db-proxies --query \
  'DBProxies[].{Name:DBProxyName,IdleClientTimeout:IdleClientTimeout,Debug:DebugLogging,TLS:RequireTLS}'
aws rds describe-db-proxy-target-groups --db-proxy-name <PROXY_NAME> --query \
  'TargetGroups[].{Name:TargetGroupName,Config:ConnectionPoolConfig}'
```

### High-Impact Bottlenecks to Flag
1. **Default parameter group (`default.postgres*`):** Leaves `random_page_cost=4.0`, `statement_timeout=0`, `idle_in_transaction_session_timeout=24h`, `log_min_duration_statement=off`, `log_lock_waits=off`.
2. **Burstable `db.t4g.*` CPU credit exhaustion:** Check CloudWatch `AWS/RDS` `CPUCreditBalance` and `CPUUtilization`. If credits trend toward 0 during business hours, move to `db.m6g`/`db.m7g` (Type 1 decision).
3. **RDS Performance Insights blind spots:** Enable Enhanced Monitoring (`monitoring_interval = 60` or `15`) and CloudWatch `postgresql` log exports so slow queries and OS-level memory/I/O waits correlate with PI Average Active Sessions (`DBLoad` vs `vCPU`).
4. **RDS Proxy borrow timeout mismatch:** Default `ConnectionBorrowTimeout = 120s` exceeds API Gateway's 29s hard cap, causing queued requests to pile up behind already-aborted client connections. Align to `10s-15s`.
5. **RDS Proxy session pinning:** Compare CloudWatch `ClientConnections` vs `DatabaseConnectionsCurrentlyInUse` and check `QueryDatabaseResponseLatency`. Also verify `scripts/pool-math.mjs` for total proxy `MaxConnectionsPercent` across ECS + Lambda proxies (leave >=15% headroom for admin/migrations).

## 3. ECS Fargate Compute, Sidecars, and Autoscaling

### Read-Only Inspection Commands
```bash
# Service desired/running count, deploy circuit breaker, health check grace
aws ecs describe-services --cluster <CLUSTER> --services <SERVICE> --query \
  'services[].{Name:serviceName,Desired:desiredCount,Running:runningCount,Pending:pendingCount,DeployConfig:deploymentConfiguration,Grace:healthCheckGracePeriodSeconds}'

# Task CPU/memory, container limits, stopTimeout, env var NAMES only (never print values!)
aws ecs describe-task-definition --task-definition <TASK_DEF> --query \
  'taskDefinition.{CPU:cpu,Mem:memory,Containers:containerDefinitions[].{Name:name,CPU:cpu,Mem:memory,MemRes:memoryReservation,StopTimeout:stopTimeout,EnvNames:environment[].name}}'

# Autoscaling targets and policies
aws application-autoscaling describe-scalable-targets --service-namespace ecs
aws application-autoscaling describe-scaling-policies --service-namespace ecs
```

### High-Impact Bottlenecks to Flag
1. **Single-threaded Node.js + sidecar CPU contention:** A `1 vCPU` Fargate task running both a NestJS app and an OTel collector sidecar with no per-container `cpu`/`memory` reservations allows telemetry spikes to starve the Node event loop. Reserve explicit sidecar bounds (e.g., `cpu: 128`, `memory: 256`) or bump task to `2 vCPU` if sustained ELU > 0.7.
2. **Unset `NODE_OPTIONS` heap cap:** Without `--max-old-space-size` (set to ~70-75% of container memory, leaving room for V8 native/buffers/OS), Node's default heuristic can either under-allocate or push RSS straight into ECS OOMKill (`ExitCode 137`).
3. **CPU-only autoscaling blind spot:** Node.js I/O-bound or event-loop-blocked services can hit catastrophic p99 latency while average task CPU sits at 40-55% (below a 70% CPU target!). Pair CPU scaling with ALB `RequestCountPerTarget` or target-response-time/custom ELU scaling.
4. **Rolling deploy connection spike:** During deploys with `minimumHealthyPercent: 100` and `maximumPercent: 200`, live task count briefly **doubles** (`2 * MaxTasks`). Always size DB pools and RDS Proxy caps for the 2x peak!

## 4. API Gateway, WAF, NLB, and ALB Ingress

### Read-Only Inspection Commands
```bash
# API Gateway REST compression, endpoint type, and stage throttling/caching
aws apigateway get-rest-api --rest-api-id <API_ID> \
  --query '{Name:name,Compression:minimumCompressionSize,Endpoint:endpointConfiguration.types}'
aws apigateway get-stage --rest-api-id <API_ID> --stage-name <STAGE> \
  --query '{MethodSettings:methodSettings,CacheCluster:cacheClusterEnabled,Tracing:tracingEnabled}'
aws apigateway get-authorizers --rest-api-id <API_ID> \
  --query 'items[].{Name:name,Type:type,TTL:authorizerResultTtlInSeconds}'

# NLB/ALB attributes (cross-zone load balancing, idle timeout) and target group drain delay
aws elbv2 describe-load-balancers --query 'LoadBalancers[].{Name:LoadBalancerName,Type:Type,Scheme:Scheme,AZs:AvailabilityZones[].ZoneName}'
aws elbv2 describe-load-balancer-attributes --load-balancer-arn <LB_ARN>
aws elbv2 describe-target-group-attributes --target-group-arn <TG_ARN>
```

### High-Impact Bottlenecks to Flag
1. **Uncompressed API Gateway payloads (`minimumCompressionSize: null`):** Enabling `minimumCompressionSize = 1024` compresses JSON responses >= 1 KB at the edge, cutting mobile/web transfer latency dramatically on large list payloads.
2. **Low global throttle limits:** A low default stage throttle (e.g., `50 req/s` rate / `100` burst) causes premature `429 Too Many Requests` storms when dashboards fire parallel widgets or multiple tenants log in concurrently. Size throttles from measured peak RPS with headroom, and use WAF rate-based rules for abuse protection.
3. **Hard 29-second API Gateway timeout:** Never run bulk exports, multi-recipient notifications, or external sync loops synchronously behind API Gateway. Return `202 Accepted` + SQS job + poll/WebSocket completion.
4. **NLB `cross_zone_load_balancing = false`:** Across 2+ AZs, disabling cross-zone load balancing on an internal NLB behind VPC Link can send uneven traffic to one AZ's Fargate tasks during partial task replacement or uneven client distribution. Enable cross-zone (or verify balanced multi-AZ task counts and measure per-task CPU skew).
5. **Slow target group `deregistration_delay` (300s default):** Slows rolling deploys and keeps draining tasks holding DB connections longer than needed. Tune to `30s-60s` aligned with request timeout and graceful `stopTimeout`.

## 5. ElastiCache Redis Eviction and Topology

### Read-Only Inspection Commands
```bash
aws elasticache describe-cache-clusters --show-cache-node-info --query \
  'CacheClusters[].{Id:CacheClusterId,NodeType:CacheNodeType,Engine:EngineVersion,Nodes:NumCacheNodes,ParamGroup:CacheParameterGroup.CacheParameterGroupName}'
aws elasticache describe-cache-parameters --cache-parameter-group-name <GROUP> --source user
```

### High-Impact Bottlenecks to Flag
1. **The `noeviction` OOM cliff:** Running a small single-node Redis (e.g., `cache.t3.micro`, 0.5 GiB) with `maxmemory-policy = noeviction` means **every write fails with `OOM command not allowed`** the instant memory fills (taking down Socket.IO adapters, rate limiters, or cache writes simultaneously).
   - **Rule:** Every cache key written to Redis MUST have an explicit TTL (`EX`/`PX`). For pure cache clusters, use `allkeys-lru` or `volatile-lru`. Never mix unbounded non-TTL state and ephemeral caches on a tiny `noeviction` instance without strict memory alarms (`DatabaseMemoryUsagePercentage > 75%`).
2. **Single-node SPOF:** `num_cache_clusters = 1` with Multi-AZ/auto-failover disabled drops all Socket.IO/cache state during AWS maintenance windows. Design all app cache reads to **fail open** with a hard timeout (`AbortController`, e.g., 150-300 ms) so Redis hiccups never stall HTTP requests.

## 6. Lambda, SQS, and VPC Networking

### Read-Only Inspection Commands
```bash
# Lambda runtime, arch, memory, timeout, package size, VPC, tracing
aws lambda list-functions --query \
  'Functions[].{Name:FunctionName,Runtime:Runtime,Arch:Architectures[0],Mem:MemorySize,Timeout:Timeout,CodeBytes:CodeSize,InVPC:VpcConfig.VpcId,Tracing:TracingConfig.Mode}'

# SQS queue attributes (visibility timeout, retention, DLQ, depth)
aws sqs get-queue-attributes --queue-url <QUEUE_URL> \
  --attribute-names VisibilityTimeout DelaySeconds ReceiveMessageWaitTimeSeconds RedrivePolicy ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible

# Lambda ESM batching and concurrency caps
aws lambda list-event-source-mappings --query \
  'EventSourceMappings[].{Func:FunctionArn,BatchSize:BatchSize,MaxConc:ScalingConfig.MaximumConcurrency,RespTypes:FunctionResponseTypes}'
```

### High-Impact Bottlenecks to Flag
1. **SQS `VisibilityTimeout < 6 * Lambda Timeout`:** Causes premature message redelivery while a slow Lambda is still executing, creating duplicate work, lock contention, and retry storms! Verify with `scripts/pool-math.mjs`.
2. **Unbounded SQS Event Source Mapping concurrency:** Without `ScalingConfig.MaximumConcurrency` (e.g., `10-20`), a sudden backlog of 5,000 SQS messages scales Lambda to hundreds of concurrent workers, immediately saturating RDS Proxy and PostgreSQL!
3. **Missing `ReportBatchItemFailures`:** Without partial batch responses, 1 failing message in a batch of 10 forces all 9 already-succeeded messages to reprocess.
4. **Heavy x86_64 VPC Lambdas & Single-AZ NAT Gateway:** Migrate Node.js Lambdas to `arm64` + `esbuild` ESM bundles (<1-2 MB), route VPC Lambdas through RDS Proxy (never direct to RDS), and add free VPC Gateway Endpoints for S3/DynamoDB (plus Interface Endpoints where NAT data/throughput dominates) to avoid single-AZ NAT bottlenecks.
