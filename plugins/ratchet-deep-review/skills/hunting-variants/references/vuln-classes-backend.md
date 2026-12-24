# Backend vulnerability classes (NestJS 11, TypeORM 0.3, Postgres, multi-tenant)

Each class has Find (where to look), Confirm (what proves it), Fix, Test. Report a class only with a confirmed path from attacker input to the operation; a pattern hit alone is a candidate.

## Contents
1. BOLA / IDOR
2. Tenant context
3. Joins, relations, raw SQL escaping scope
4. TypeORM undefined and null in where
5. Postgres RLS as last line
6. Function-level authorization
7. Public routes and guard bypass
8. Mass assignment / BOPLA
9. SQL injection in QueryBuilder
10. Static API keys and service-to-service auth
11. Webhooks: signature and idempotency
12. Races and TOCTOU
13. Money
14. SSRF
15. File upload
16. JWT and Cognito validation
17. Secrets and PII in logs
18. Lifecycle states
19. Encrypted fields leaking
20. Input trust table
21. Sources

## 1. BOLA / IDOR
- **Find:** every `@Param`, `@Query`, `@Body` id that reaches a read, update, or delete. `rg -n "findOne(By|OrFail)?\(|findByIds|findOneBy\(|\.where\('\w+\.id = :" src`. Flag lookups by id alone on a tenant entity. Also fetch-then-compare: `if (row.organizationId !== user.organizationId)` after an unscoped load.
- **Confirm:** two-tenant e2e: tenant A creates a row, tenant B calls GET, PUT, PATCH, DELETE, list filters, and bulk endpoints with A's id. Any 200, any changed row, or a 403 versus 404 difference proves it.
- **Fix:** put the tenant in the query (`WHERE id = :id AND organization_id = :org`), same for update and delete; return 404 for not found and not yours; use a scoped base repository so callers cannot forget.
- **Check also:** bulk ids (arrays), nested child ids under a parent that was authorised (`/orgs/:org/items/:itemId` verifies the org but loads the item by id alone), and every client-supplied foreign key (vendor, category, unit, user) validated to belong to the same tenant before save.
- **Test:** generated test over the route inventory asserting 404 for cross-tenant ids on every verb. Comparing the JWT user id to the id param is not authorization. Random ids are not authorization.

## 2. Tenant context from verified identity
- **Find:** tenant read from a header, body, or query (`rg -n "headers\['x-|dto\.organizationId|query\.org|body\.tenant" src`). Non-HTTP entry points: SQS handlers, cron jobs, websocket gateways, lambdas, scripts that run service methods without a request.
- **Confirm:** send a request with another tenant's id in the client-controlled field while holding a valid token for your own; or invoke the consumer with a message naming another tenant that the producer did not authorise.
- **Fix:** tenant from the verified token plus a current membership lookup; the client value only selects among memberships. Missing tenant context throws (fail closed), never runs unscoped. Queue messages carry the tenant id set by the producer from verified identity, and the consumer re-checks it. Cache keys include the tenant id.
- **Test:** unit test that the tenant provider throws when empty; e2e with mismatched header and token; cache test that two tenants asking for the same key get separate entries. Watch for `[object Object]` or `undefined` interpolated into cache keys, which collides tenants.

## 3. Joins, relations, and raw SQL escaping scope
- **Find:** `rg -n "relations:\s*\[|leftJoinAndSelect|innerJoinAndSelect|eager:\s*true|getRawMany|\.query\(|queryRunner\.query|manager\.query" src`, plus subqueries and `IN (SELECT ...)`.
- **Confirm:** the joined or subquery table can be reached through a row of another tenant (the FK is client-chosen, or the join has no tenant predicate); show a response or write containing another tenant's data.
- **Fix:** explicit tenant predicate on the join (`andWhere('child.organization_id = :org')`) or reach the child only through a same-tenant parent; avoid eager relations on tenant entities; raw SQL always carries the tenant predicate and bound parameters. App-layer scoping hooks do not cover raw SQL, joins, or subqueries.
- **Test:** two-tenant fixture where tenant B's row references tenant A's id; assert it is rejected or not returned.

## 4. TypeORM 0.3 undefined and null in where
- **Find:** `find`, `findOne`, `update`, `delete`, `count` calls whose where value can be `undefined` (missing JWT claim, absent query param, optional DTO field). In 0.3, `undefined` in a find-options where drops that condition, so `findOne({ where: { id: undefined } })` returns an arbitrary first row and `delete({ organizationId: undefined })` can hit all rows. Null is handled differently (`IsNull()` is needed for a null match).
- **Confirm:** call the code path with the value missing and observe the widened query (enable query logging, or assert the SQL).
- **Fix:** validate the value is present before the call (throw on undefined), type the parameter as non-optional, use `IsNull()` for intended null matches, never pass a client value straight into where.
- **Test:** call with undefined and assert it throws, not that it returns "some" row. Add a lint rule for update and delete calls whose criteria object may be empty.

## 5. Postgres row-level security as last line
- **Find:** `rg -n "ROW LEVEL SECURITY|CREATE POLICY|set_config|current_setting" src migrations`; list tenant tables without a policy; check the connection role.
- **Confirm:** policies exist but the app connects as owner or superuser (they bypass RLS unless FORCE is set; superusers and BYPASSRLS roles always bypass); setting stored with a session-level `set_config(..., false)` leaks across pooled connections.
- **Fix:** `ENABLE` and `FORCE ROW LEVEL SECURITY` on every tenant table; app role is NOSUPERUSER NOBYPASSRLS; policy `USING` and `WITH CHECK` on `organization_id = current_setting('app.tenant_id', true)::uuid` so an unset value yields no rows; set the value as the first statement of each transaction with `set_config('app.tenant_id', $1, true)` on the same connection as the queries.
- **Test:** connect as the app role, set tenant A, select tenant B's row, expect zero rows; unset the setting, expect zero rows; insert a row for another tenant, expect failure. This is defence in depth, not a replacement for scoped queries.

## 6. Function-level authorization
- **Find:** role-name string checks (`rg -n "role\s*===|roles\.includes\(|\.role ==|'admin'|isAdmin" src`), admin-only actions living outside an `/admin` prefix, handlers with no authorization metadata, and method swapping (a route allowed for GET reachable as PUT, `X-HTTP-Method-Override`).
- **Confirm:** call each privileged action as the lowest role and as another tenant's admin; any success proves it. Try a custom role named like a built-in privileged role.
- **Fix:** default deny: a global guard denies any handler without declared permission metadata. Check permission by action name through the permission service (roles are data bundles in the database). Authentication guard runs before authorization guard. Authorize each verb separately.
- **Test:** route-inventory test failing on any handler with neither a permission decorator nor an explicit public marker; per-role matrix test of allowed and denied actions.

## 7. Public routes and routes that skip guards
- **Find:** `rg -n "@Public\(" src` and list each with its reason. Registration: `APP_GUARD` providers versus `app.useGlobalGuards()` (the latter cannot inject dependencies and, in hybrid apps, does not apply to connected microservices unless `inheritAppConfig` is set). Other entry points where HTTP guards never run: websocket gateways (`@SubscribeMessage`), queue handlers, microservice message patterns, cron-triggered controllers, lambdas.
- **Confirm:** call the route unauthenticated or with a wrong-tenant token; confirm which guard actually ran (log or debugger).
- **Fix:** every public route has its own control (signature for webhooks, token for pre-login flows) and, behind the gateway, its own gateway resource with no authorizer, because the decorator alone is blocked upstream. Non-HTTP entry points apply their own authentication and tenant derivation.
- **Test:** inventory test comparing the list of public routes to a checked-in allowlist; websocket and consumer tests that reject unauthenticated messages.

## 8. Mass assignment / BOPLA
- **Find:** global pipe settings (`rg -n "ValidationPipe" src`): need `whitelist`, `forbidNonWhitelisted`, `transform`, and preferably `forbidUnknownValues`. Then: `rg -n "extends PartialType\(|extends (Create|Update)\w+Dto" src` (inherits privileged fields), nested objects without `@ValidateNested()` plus `@Type(() => X)`, `@IsOptional()` on fields where null should be rejected, bodies typed as an interface or `any` (no runtime validation at all), `Object.assign(entity, dto)` and `repo.save({...dto})`.
- **Confirm:** send extra or privileged fields (role, organizationId, ownerId, status, amountPaid, isAdmin) in create and update; check what persists. Send null for optional fields and a nested object with extra keys.
- **Fix:** whitelist only strips undecorated fields, so decorated fields the client must not set are removed from the DTO or `OmitType`d; copy explicit fields, never spread; response DTOs also whitelist (no entity returned directly).
- **Test:** per DTO, a test posting privileged fields and asserting 400 or no effect; a test that the pipe is configured in the real app bootstrap, not only in a test module.

## 9. SQL injection in QueryBuilder and raw queries
- **Find:** template strings or `+` inside `where`, `andWhere`, `orderBy`, `addOrderBy`, `groupBy`, `select`, `addSelect`, `having`; `rg -n "\.query\(\`|orderBy\(\`|orderBy\(.*\+|sql\`" src`; LIKE patterns built by string. Values bound with `:name` are safe; identifiers (sort column, direction, table, alias) cannot be bound.
- **Confirm:** send a crafted sort or filter value and see changed SQL (query log) or a syntax error that echoes input.
- **Fix:** bind all values; map client sort keys through an allowlist object to fixed column names; direction forced to ASC or DESC by comparison; escape LIKE wildcards in user text.
- **Test:** table test with hostile sort and filter strings expecting 400; a lint rule banning interpolation in query builder calls.

## 10. Static API keys and service-to-service auth
- **Find:** `rg -n "x-api-key|process\.env\.\w*(KEY|SECRET|TOKEN)|config\.get\(.*(KEY|SECRET)" src`; comparisons with `===` or `==`; keys in query strings; one key shared by all callers.
- **Confirm:** timing difference is rarely provable; the proof is a shared, non-rotatable, identity-less secret on a route that mutates data, or a key that appears in logs or URLs.
- **Fix:** internal callers sign a request tied to their cloud identity (the repo's STS caller-identity scheme), verified server-side with an allowlist of principals; partner keys are stored hashed, per caller, scoped, rotatable; compare with a constant-time function over equal-length digests; no fallback literal when the secret is missing (fail startup).
- **Test:** request with no, wrong, and other-principal credentials is rejected; startup test fails without the secret.

## 11. Webhooks: signature and idempotency
- **Find:** handlers for payment and other provider callbacks, queue consumers, retried jobs. Check: raw body enabled (`rawBody: true`) and the HMAC computed over raw bytes, not re-serialised JSON; constant-time compare; timestamp tolerance (about five minutes); support for two secrets during rotation; generic 401 on failure.
- **Idempotency find:** is there a unique constraint on provider event id (or provider plus event id) inserted in the same transaction as the state change? Or a conditional UPDATE (`... WHERE status = 'pending'` and check affected rows)? A read-then-write dedupe is a race.
- **Confirm:** replay the same signed event twice, concurrently, and see two credits or two emails; send a body that verifies against a re-serialised copy but differs in raw bytes; send an old timestamp.
- **Fix:** inbox table with a unique key, insert and apply in one transaction, return 200 on duplicate; verify before parsing.
- **Test:** replay and parallel-delivery tests asserting one effect; tampered body and stale timestamp tests asserting 401.

## 12. Races and TOCTOU
- **Find:** a read followed by a write on status, balance, quota, paid flags, or counters in one method without a lock: `rg -n "findOne.*\n.*(save|update)" -U src` on money and status entities; check-then-act on uniqueness (`exists` then `insert`).
- **Confirm:** run the operation twice in parallel (Promise.all of two calls, or two processes) and observe double effect or a broken invariant.
- **Fix, in order of preference:** one conditional UPDATE with the invariant in the WHERE clause, checking affected rows is 1; unique constraint plus catching the violation; `SELECT ... FOR UPDATE` (pessimistic write lock) inside a transaction; optimistic version column with retry. Application mutexes do not work across instances.
- **Test:** parallel-request test that fails without the fix; assert final state and exactly one side effect.

## 13. Money
- **Find:** `rg -n "parseFloat\(|Number\(|\* 100|/ 100|toFixed\(|Math\.round\(|type: '(float|double precision|real)'" src`, decimal columns without a transformer, numeric values read from the driver (returned as strings; parsing as float reintroduces rounding, for example 1.005 * 100 is not 100.5), client-sent totals or fees trusted by the server.
- **Confirm:** show a concrete input where the computed amount differs from the exact one (a cent lost or gained), or where a client-sent amount is stored and charged.
- **Fix:** integer minor units end to end; parse decimal strings by splitting digits, never through float; rates as integer basis points; one rounding point with one rounding mode, per-currency exponent; the server recomputes totals from authoritative data and ignores client totals; reject negative and zero where invalid.
- **Test:** property test: sum of parts equals total, round trip parse and format, many inputs including 0.1 + 0.2 style cases; test that a tampered client total is ignored.

## 14. SSRF
- **Find:** HTTP clients whose URL derives from a DTO or a DB field a tenant controls (`rg -n "axios\.|fetch\(|got\(|HttpService|undici" src`), webhooks-out, import-from-URL, image fetch, link preview.
- **Confirm:** point the URL at loopback, a private range, link-local metadata addresses (169.254.169.254 and the container metadata endpoint), a DNS name that resolves to them, and a redirect to them.
- **Fix:** prefer fixed hosts with a path built by code; otherwise parse with the WHATWG URL class, allow only http and https, resolve DNS yourself, reject loopback, private, link-local and other reserved ranges, connect to the resolved address (pin it), disable redirects or revalidate each hop, set timeouts and size caps, and require metadata service v2 only on the infrastructure side.
- **Test:** table of hostile URLs expecting rejection, including decimal, hex and IPv6-mapped forms.

## 15. File upload
- **Find:** upload handlers and presigned URL issuers: `rg -n "FileInterceptor|multer|getSignedUrl|createPresignedPost" src`.
- **Confirm:** upload without size limit (Multer has no default; memory storage holds the whole file), a spoofed content type, a path-bearing filename, an object key chosen by the client, completing or reading another tenant's key.
- **Fix:** limits on size and count; detect type from magic bytes, not the client mimetype or name (a file can be a valid image and valid HTML); server-generated key under a tenant prefix; serve with a fixed content type, attachment disposition, and a separate origin when possible; the completion or download step verifies the key belongs to the caller's tenant; presigned URLs short-lived and bound to key and size.
- **Test:** oversize, wrong type, traversal name, other-tenant key, each expecting rejection.

## 16. JWT and Cognito validation
- **Find:** where tokens are verified (`rg -n "jwt\.verify|jwtVerify|CognitoJwtVerifier|decode\(" src`) and what is trusted afterwards. A gateway authorizer does not excuse the app: internal and queue paths may skip it.
- **Confirm:** token with wrong issuer, wrong pool, wrong client id or audience, wrong `token_use` (id token where access is expected), expired, `alg: none` or a different algorithm; also a token whose tenant claim is changed in a user-editable attribute.
- **Fix:** use the maintained verifier with explicit user pool id, `tokenUse`, and client id; pin RS256; fetch keys by `kid` with cache and refresh on unknown kid; check `iss`, `exp`, `aud` (id token) or `client_id` (access token), `token_use`. Take the tenant and role from database membership for the subject, not from a mutable claim. Do not use `decode` for decisions.
- **Test:** table of tampered tokens each rejected; test that changing a custom attribute does not change tenant.

## 17. Secrets and PII in logs
- **Find:** `rg -n "logger\.(log|debug|info|warn|error)\(.*(dto|body|req|error|err)\b|console\.log|JSON\.stringify\((req|body|dto)" src`; logging whole error objects from HTTP clients (they carry request headers including authorization); pino without `redact`.
- **Confirm:** run the path with a canary secret (a unique string in a password, token, bank, or PIN field) and grep captured logs, error reports, and the response.
- **Fix:** explicit redact paths for authorization, cookie, set-cookie, and known body fields; log ids and codes, not payloads; sanitise errors before logging; keep encrypted-field plaintext out of any log.
- **Test:** canary test: submit a canary in each sensitive field, capture all log sinks, assert it does not appear.

## 18. Lifecycle states
- **Find:** entities with status, expiry, or revocation (invites, tokens, sessions, memberships, subscriptions, bids, leases, vendors): `rg -n "status\s*===|expiresAt|revokedAt|endedAt|deletedAt" src`. Check each use site, not only the main one: does the code that consumes the object check the state?
- **Confirm:** use an expired invite, a revoked token, an ended membership, a cancelled bid, or a soft-deleted row through each route; any success is the bug. Check that soft-deleted rows are excluded from joins and counts.
- **Fix:** central helper or query scope `isActive`; state transitions through one function with allowed-transition table; conditional UPDATE for the transition.
- **Test:** state-by-route matrix test.

## 19. Encrypted fields leaking
- **Find:** the registry of encrypted columns in the repo (the encrypted-columns file and its spec); then DTOs, mappers and serializers that include those fields, entities returned directly, `select *` in raw SQL and scripts, exports, logs, and error messages. Ciphertext or decrypted values must leave only through an admin-only service method.
- **Confirm:** call each endpoint and export for a row with a canary value in the column; grep the response and raw SQL results.
- **Fix:** explicit response DTOs; `select: false` or an exclude serializer on the column; decryption only in a dedicated method that checks permission and writes an audit record; keys from the managed key service, never a local fallback.
- **Test:** canary test per endpoint family; the registry spec that fails when a DTO names a registered column.

## 20. Input trust table

| Attacker-controlled | Server-controlled |
|---|---|
| Body, query, path params, headers (including forwarded-for, host, origin, content type) | Config service values, environment variables, parameter-store flags |
| JWT claims that users can edit (custom attributes), unverified token fields | Verified token subject and issuer; database membership and role rows |
| Uploaded file bytes, name, type, size | Server-generated storage keys, server-measured size and sniffed type |
| Queue message body when the producer is a tenant-reachable endpoint | Queue messages from a trusted internal producer that set the tenant itself (still re-check) |
| Webhook payload before signature verification | Webhook payload after verification (fields still untrusted for tenant mapping: look up by provider id) |
| Any column a tenant user can write (names, notes, URLs, custom role names) | Columns written only by server code |
| URLs, redirect targets, callback addresses supplied by users | Fixed allowlisted hosts |

A value is trusted only if no attacker-controlled path can write it, directly or through another record. Config is trusted; data a tenant can store is not, even when read back from the database.

## 21. Sources
- https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/
- https://github.com/OWASP/API-Security/blob/master/editions/2023/en/0xa3-broken-object-property-level-authorization.md
- https://github.com/OWASP/API-Security/blob/master/editions/2023/en/0xa5-broken-function-level-authorization.md
- https://wstg.owasp.org/latest/16-API_Testing/02-API_Broken_Object_Level_Authorization/
- https://wstg.owasp.org/latest/16-API_Testing/07-Mass_Assignment/
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://www.postgresql.org/docs/current/sql-createpolicy.html
- https://docs.nestjs.com/tutorials/multi-tenant-saas
- https://docs.nestjs.com/application/validation
- https://docs.nestjs.com/faq/hybrid-application
- https://docs.nestjs.com/faq/request-lifecycle
- https://docs.nestjs.com/security/authorization
- https://docs.nestjs.com/http/file-upload
- https://docs.nestjs.com/tutorials/payments-webhooks
- https://typeorm.io/docs/data-source/null-and-undefined-handling/
- https://github.com/typeorm/typeorm/issues/9027
- https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html
- https://www.lochana.co/blog/nestjs-dto-whitelist
- https://www.hibug.me/javascript-floating-point-money-rounding
