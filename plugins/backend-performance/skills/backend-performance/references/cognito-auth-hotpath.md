# AWS Cognito, API Gateway, and Auth Hot-Path Performance

## Table of Contents
- [1. Mapping the Pre-Handler Latency Budget](#1-mapping-the-pre-handler-latency-budget)
- [2. Cognito JWT Verification and Quota Traps](#2-cognito-jwt-verification-and-quota-traps)
- [3. API Gateway Authorizer Caching vs. Revocation](#3-api-gateway-authorizer-caching-vs-revocation)
- [4. Eliminating Redundant Per-Request DB Lookups](#4-eliminating-redundant-per-request-db-lookups)
- [5. Auth and Cognito Trigger Lambda Cold Starts](#5-auth-and-cognito-trigger-lambda-cold-starts)
- [6. Non-Negotiable Security vs. Performance Invariants](#6-non-negotiable-security-vs-performance-invariants)

## 1. Mapping the Pre-Handler Latency Budget

Every authenticated API request pays an invisible tax BEFORE controller code executes:

```
Client -> CloudFront/WAF -> API Gateway -> Lambda Authorizer -> VPC Link / NLB
       -> Express Middleware -> NestJS AuthGuard -> AuthZ/Tenant Guards -> Controller
```

Audit each hop by summing its p50/p95 spans in traces:
- Healthy target for total pre-handler AuthN + AuthZ overhead: **< 15-25 ms p95**.
- Red flags: > 50 ms spent before controller entry, > 1 DB query in guards, or any live AWS Cognito / KMS / STS network call on steady-state requests.

## 2. Cognito JWT Verification and Quota Traps

### 2.1 Never Call Cognito Read APIs on Hot Paths
AWS Cognito imposes strict per-User-Pool TPS quotas (`GetUser` ~120 RPS default, `AdminGetUser` ~50 RPS, `ListUsers` significantly lower ~5-30 RPS depending on tier) plus 40-150 ms cross-network RTT per call.
- **Anti-pattern 1:** Calling `GetUserCommand` inside a guard or authorizer to validate tokens.
- **Anti-pattern 2:** Calling `ListUsersCommand` inside interactive login/sync handlers (especially while holding a PostgreSQL `FOR UPDATE` / `pessimistic_write` row lock!).
- **Fix:** Validate RS256 Cognito JWTs **100% locally** using signature + `iss` + `aud`/`client_id` + `exp` + `token_use` checks with module-scoped **`aws-jwt-verify`** (caches JWKS in memory automatically with built-in background refresh and zero network calls per request).

### 2.2 Hardening `jwks-rsa` (If Already Used)
If a service still uses `jwks-rsa`, audit these three production traps:
1. **Unbounded 30s default timeout:** Always pass explicit `timeout: 3000` (ms). Without it, a transient JWKS fetch stall hangs requests for 30s (past API Gateway's 29s timeout).
2. **Unknown-`kid` DoS starvation:** Enabling `rateLimit: true` alone allows an attacker sending random `kid` headers to exhaust the JWKS refresh quota and starve real key rotations. Pre-validate token `iss` and reject unknown `kid`s cleanly with bounded negative caching.
3. **401 logout storms on JWKS blips:** Never collapse a JWKS network timeout or 5xx into `UnauthorizedException (401)` (which forces clients to clear tokens and log users out). Return `503 Service Unavailable` for transient JWKS fetch failures and reserve `401` strictly for cryptographically invalid/expired tokens.

### 2.3 Service-to-Service STS Calls
If Lambda-to-backend calls sign STS `GetCallerIdentity` (`x-iam-auth`), reuse a module-scope `https.Agent({ keepAlive: true })` (or AWS SDK v3 singleton client) when verifying callers so each internal call does not pay a fresh TLS handshake to STS.

## 3. API Gateway Authorizer Caching vs. Revocation

### 3.1 The `TTL = 0` Tax vs. `methodArn` Cache Poisoning
- **`authorizer_result_ttl_in_seconds = 0`** forces API Gateway to invoke the Lambda Authorizer on **every single HTTP request** (+5-20 ms warm, +300-800 ms cold, plus linear Lambda invocation cost and Provisioned Concurrency spend).
- **The `methodArn` trap:** Enabling `TTL > 0` (e.g., `300s`) while the authorizer returns `Resource: event.methodArn` (e.g., `.../GET/orders`) caches an Allow policy ONLY for that exact method+path, causing **false 403 Forbidden** when the same user hits `.../POST/orders` with the same token!
- **Safe caching pattern:**
  1. When enabling authorizer caching (`TTL = 300s` to `900s`), return a stage-scoped wildcard `Resource` (e.g., `arn:aws:execute-api:{region}:{acct}:{apiId}/{stage}/*/*`) for valid JWTs so AuthN caches cleanly across routes.
  2. Keep fine-grained RBAC and instant revocation checks inside the backend (or via a fast Redis/DynamoDB `session_version` lookup) so cached AuthN NEVER grants stale access after logout, account disable, or role demotion.
  3. Keep `TTL = 0` ONLY if the authorizer itself enforces per-request dynamic revocation/impersonation claims that cannot wait for TTL expiry, and document the explicit Provisioned Concurrency cost in a Decision Brief.

## 4. Eliminating Redundant Per-Request DB Lookups

A classic NestJS multi-tenant bottleneck is running 3 to 6 separate PostgreSQL queries before the controller runs:
1. `JwtAuthGuard` queries `users` by `cognito_sub` to check `active` / `revoked_at`.
2. `TenantLockGuard` queries `organizations` to check `is_locked`.
3. `AuthorizationGuard` / `RolesGuard` queries `memberships` + `roles` + `permissions`.
4. `AuditInterceptor` or `AppVersionInterceptor` queries `users` again.
5. Service method queries `users` by `cognito_sub` AGAIN to get `user.id`.

### The Request-Scoped Actor State Pattern
1. Perform **one narrow query** (or parallelized `Promise.all` of narrow indexed lookups) at the start of the request inside `JwtAuthGuard`, projecting ONLY needed columns (`id, cognito_sub, active, token_version, role_type`).
2. Store the immutable `ResolvedActorState` in Node's `AsyncLocalStorage` (never `Scope.REQUEST` DI providers!).
3. Every downstream guard, authorizer, interceptor, and service MUST read `getRequestActorState()` instead of re-querying `users` by `cognito_sub`.
4. **Ban unindexed JSONB auth queries:** Never query `audit_logs` or wide event tables with unindexed `metadata ->> 'key'` filters inside auth/revocation guards. Store revocation timestamps or monotonic `token_version` directly on an indexed column (or Redis denylist keyed by `jti` with TTL = remaining access token lifetime).
5. **Pipeline Redis rate-limit checks:** If an identity rate-limit guard runs 3-6 Redis commands sequentially in a loop, batch them into a single Redis `MULTI` / Lua script (1 RTT instead of 6 RTTs).

## 5. Auth and Cognito Trigger Lambda Cold Starts

Cognito synchronous triggers (`PreAuthentication`, `PreTokenGeneration`, `PostConfirmation`, `CustomMessage`) sit directly on the user login/signup critical path (Cognito enforces a hard **5-second** trigger timeout!).

Checklist for every Auth & Cognito Lambda:
1. **Bundle with `esbuild` (ESM, single file, minified):** Shrink deployment zips from 50-70 MB raw `node_modules` down to **< 1-2 MB** (cuts Node cold starts by 50-70%).
2. **Avoid duplicate SDK/Sentry layers:** Never attach a Lambda Layer containing `@sentry/aws-serverless` while also bundling `@sentry/aws-serverless` in `dependencies`.
3. **Move clients to module scope:** Instantiate `CognitoIdentityProviderClient`, `KMSClient`, `SSMClient`, `pg.Pool({ max: 1 })`, and `https.Agent({ keepAlive: true })` OUTSIDE `export const handler`.
4. **Use `arm64` (Graviton2) and right-size memory (512-1024 MiB):** Lambda CPU scales linearly with memory; 256 MiB starves TLS handshakes and JS parsing during cold starts.
5. **Keep authorizers out of VPC unless they must reach RDS/Redis:** Non-VPC Lambdas cold-start faster and avoid ENI/NAT contention.
6. **Never block trigger return on long telemetry flushes:** Bound `Sentry.flush(300)` or use async extension flushing instead of `Sentry.flush(2000)` on login triggers.
7. **Size Provisioned Concurrency to real burst:** Verify `ProvisionedConcurrencySpilloverInvocations` in CloudWatch; high spillover means users are still hitting cold starts during traffic peaks.

## 6. Non-Negotiable Security vs. Performance Invariants

Speed optimizations MUST NEVER weaken multi-tenant or auth boundaries:

| Data Class | Safe Caching Rule | Forbidden Pattern |
| :--- | :--- | :--- |
| **Cognito JWKS public keys** | Safe to cache in-process (`aws-jwt-verify`, hours TTL) with background refresh | Fetching JWKS on every request or hanging 30s on blip |
| **Access token revocation / `jti` blocklist** | Short access token TTL (15m) + Redis `jti` blocklist / `session_version` check (1 fast Redis RTT) or fail-closed DB check | Caching `isRevoked = false` in long-TTL in-memory `Map` without cross-instance pub/sub invalidation |
| **RBAC roles & org memberships** | Request-scoped `AsyncLocalStorage` (always safe). Cross-request L1/L2 ONLY with tenant + membership-ID key AND instant pub/sub or version invalidation on role mutation | Caching role/permission decisions by `userId` alone (drops tenant/membership scope!) or without invalidation on demotion |
| **KMS-decrypted secrets / PII** | Never cache plaintext in Redis or shared caches; use KMS Data Key caching only per AWS Encryption SDK spec if proven bottleneck | Storing decrypted secrets or plaintext PII in Redis / global Maps |
| **Org lock / suspension status** | Short TTL (10-30s) ONLY if backed by pub/sub invalidation on lock toggle, otherwise single narrow PK lookup | Unbounded cache that lets suspended tenants keep mutating data |
