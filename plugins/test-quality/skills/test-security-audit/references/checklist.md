# Security inventory and matrix

Ids: OWASP API Security Top 10 2023 (API1 to API10), ASVS 5.0 requirement numbers, CWE. Each item lists what a
covering test must do. A "deny" test always uses a **valid wrong identity** (tenant B's token on tenant A's row, a
second user of the same tenant, a lower role); a request with no credentials proves only authentication.

## Inventory (what to enumerate first)

| Surface | How to find it |
|---|---|
| Routes, guards, roles, public routes | a ~40-line spec using Nest `DiscoveryService` and `Reflector` that prints every route with its guards, roles metadata and `@Public()`; write it yourself, do not install route-map packages |
| Id-taking routes | params named `id`, `*Id`, nested resources, batch bodies with id arrays, exports and downloads |
| Tenant-owned entities | entities with `organizationId`/`hoaId`/association FK columns |
| Repository access by id without tenant | AST or grep: `findOne({ where: { id } })`, `findOneBy({ id })`, `findBy`, `update(id, ...)`, `delete(id)`, `createQueryBuilder` on tenant tables without the tenant column in the `where`; also unique indexes on tenant tables that do not include the tenant column |
| Raw SQL | `dataSource.query`, `manager.query`, `queryRunner.query`, template strings in SQL |
| Permission model | permission action names in code vs role rows in the DB seed |
| Webhooks | Stripe, Twilio, QBWC, UniFi, any `@Post` that skips auth |
| Outbound HTTP with user-influenced URLs | `fetch`, `axios`, `got`, `HttpService` call sites |
| Env-conditional production branches | `smell-scan.mjs` `TEST_BRANCH_IN_PROD` |
| Frontend sinks | `bypassSecurityTrust*`, `innerHTML` bindings, redirect handling (`returnUrl`) |
| Mobile storage and links | `SecureStore` vs `AsyncStorage` writes, deep-link and push-notification handlers |
| Encrypted columns | `src/common/security/encrypted-columns.ts` and its spec |

## Matrix

1. **Tenant isolation (API1 BOLA; ASVS 8.2.2, 8.4.1).** Two tenants, a user per role in each, one record of every
   tenant-owned entity, unique marker strings in B's data. For every id-taking route: as A, read, update and delete B's
   id; expect the pinned 403/404, no B marker in the body, B's row unchanged when re-read through the repository.
   Cover both doors: foreign tenant in path/header/body, and own tenant with a foreign child id. Also lists, filters,
   search, sort, pagination, aggregates, exports, reports, caches (tenant in the cache key), and background jobs and SQS
   consumers (re-check the tenant from the message; a shared queue is not an isolation boundary). Real Postgres only.
2. **Role matrix (API5 BFLA; ASVS 8.2.1).** Build the matrix from the DB permission rows so it cannot drift; for every
   (role, action) assert the exact allow or deny; an action name with no row is denied; a lower role never gets more
   than a higher one.
3. **Field-level authorization and mass assignment (API3 BOPLA; ASVS 8.2.3).** Extra properties (`role`, `isAdmin`,
   `organizationId`, `ownerId`, `status`, `amount`, `price`, `verified`) on POST, PUT and PATCH separately; re-read the
   object and assert protected fields unchanged (a 200 proves nothing; unknown fields are often dropped silently);
   `__proto__` and `constructor` keys; exact response key sets and `not.toHaveProperty` for `password`, `cognito_sub`,
   encrypted columns. The test app must use the same `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`
   setup as `main.ts` (a shared bootstrap function); a bare test pipeline tests something else.
4. **Authentication, Cognito specifics (API2).** Real tokens signed by a local JWKS, never a mocked verifier. No token
   401; expired; wrong `iss`; wrong `client_id`/`aud`; `token_use` mismatch (id token on an access-token route);
   unknown `kid`; `alg: none` and HS256; tampered signature; JWKS fetch failure fails closed; disabled or deleted user
   with a still-valid token (document the revocation window); refresh-token revocation. Authorization must key on
   `sub`, not `username` or email. `cognito:groups` and `custom:*` claims: if an app client can write a `custom:*`
   attribute that the backend reads as a role or tenant, a user can escalate; test that the backend ignores
   client-writable attributes for authorization and check the client's write-attribute list. Grep for
   `clientId: null` / `tokenUse: null` (disables checks in aws-jwt-verify).
5. **Webhook authenticity and replay (API2 for inbound authenticity; ASVS).** Valid signature gives 2xx and exactly one
   side effect; missing header, wrong secret, tampered body and stale timestamp give 4xx (Stripe tolerance 300 s;
   `constructEvent(..., 0)` disables the recency check); duplicate delivery, sequential and concurrent
   (`Promise.all`), gives one side effect, enforced by a unique constraint on real Postgres; idempotency keyed on object
   id and type, not only event id; a Connect event for an unmapped account is ignored and an account mapped to org A
   cannot mutate org B; raw body through the real HTTP stack (`rawBody: true`). Smells: `jest.mock('stripe')`
   stubbing `constructEvent`, env flags skipping verification, secrets defaulting to a literal.
6. **Third-party responses (API10 unsafe consumption).** Responses from Stripe, Twilio, Cognito, QuickBooks and UniFi
   are validated before use (shape, ids belong to the right tenant), and failures do not fail open.
7. **Payment rails and sensitive business flows (API6; CLAUDE.md payment invariant).** Homeowner to HOA only `CARD` or
   `ACH_STRIPE` behind `cardPaymentsAvailable`; NACHA only HOA to vendor; platform billing on BidChex's own Stripe.
   Tests: wrong rail rejected (`PayDuesRail`), no Connect means no rail, amount tampering, double submit, idempotency
   key scoped by tenant, two concurrent refund or payout requests produce one write (TOCTOU), bid spamming, invite and
   email flooding at the business-flow level.
8. **Service-to-service auth.** A lambda acting for a user cannot reach other tenants by passing an arbitrary org id;
   the STS `GetCallerIdentity` signature (`x-bidchex-iam-auth`) is verified, never a shared static key.
9. **Public endpoints and inventory (API9).** Each `@Public()` route has its own API Gateway resource with
   `authorizationType: NONE` (supertest cannot see API Gateway: propose a cross-repo contract test of backend public
   routes vs `bidchex-tofu` resources). Pin the public-route list so a new one needs review. Dev-only routes
   (`/dev/login-as`) must be unreachable in production builds; prove it.
10. **Input handling and injection (ASVS V1; CWE-89, CWE-943, CWE-79).** Raw SQL parameterized; DTO boundaries fuzzed
    through supertest with `fc.jsonValue()` bodies: status in 2xx or 4xx, never 5xx (small `numRuns`, pinned seed);
    injection tests assert the dangerous side effect did not happen.
11. **Resource consumption (API4).** Max page size, body size, array length, upload limits, expensive queries without
    pagination.
12. **SSRF (API7).** Every server-side fetch of a user-influenced URL: `http://169.254.169.254/`, localhost, private
    ranges, IPv6-mapped addresses, redirects, non-http schemes, DNS-rebinding hosts.
13. **Security misconfiguration (API8; CWE-295, CWE-489).** No `rejectUnauthorized: false` or
    `NODE_TLS_REJECT_UNAUTHORIZED=0` outside tests (and not leaking from test setup into shared config); test-only
    branches in `src` reachable in production are S0 for auth, crypto or payment paths; CORS and security headers
    asserted on the real bootstrap.
14. **Secrets and PII.** KMS-encrypted fields (UniFi PINs, bank data, mailbox credentials) never leave through raw SQL
    or a DTO (the encrypted-columns registry spec); no real secrets or prod-derived PII in fixtures, snapshots,
    cassettes, `.env.test` or seeds (local DBs may hold prod dumps from `db-dump-migrate-local`); secret scanners do not
    exclude spec folders; no literal fallback secrets.
15. **Frontend (Angular).** Every `bypassSecurityTrust*` site has a spec with payloads (`<img src=x onerror=...>`,
    `javascript:` URLs, SVG) asserting no executable attribute in the rendered DOM; open redirect via `returnUrl`
    (`https://evil.com`, `//evil.com`, `javascript:`); no tokens in `localStorage`.
16. **Mobile (MASVS).** Tokens only through `expo-secure-store` (assert `SecureStore.setItemAsync` is called and
    `AsyncStorage.setItem` is not, for token, secret and password keys); deep-link parser table with hostile URLs
    (unknown host, `javascript:`, `../`, open-redirect params) leads to no navigation or a safe fallback, and sensitive
    actions (accept invite, pay, confirm) require re-auth; no token or PII in logs; no secrets in `EXPO_PUBLIC_*`;
    biometric failure paths tested (jest-expo mocks default to success). Jest cannot prove keychain behavior, pinning or
    screenshot protection; say so.
17. **Authorization switched off in tests.** `overrideGuard(...).useValue({ canActivate: () => true })` or a permission
    mock returning true is fine for business-logic tests but never as the only coverage: require at least one real-token
    negative per controller. A high override ratio in a module (`smell-scan.mjs` `guardOverride`) means its authz is
    untested. A global `APP_GUARD` registered with `useClass` cannot be overridden this way; check which guard the test
    actually disabled. Loose negatives are broken tests: expected status sets that include 5xx, `not.toBe(200)`,
    `toBeGreaterThanOrEqual(400)`; an empty 200 may be a filter that found nothing, so assert status and body.
