# Threat model template

Fill this in once per repo before triaging, and keep it next to the triage records. It tells the triager which boundaries exist, which invariants must hold and which controls live outside the code. Edit it with the owner; do not invent answers.

## How to use

- Every claim you write here is marked `assumption` until the owner confirms it. The owner (a human) changes the mark to `confirmed`, with the date and who confirmed.
- A HARMLESS verdict that depends on a control listed here is valid only if that control is `confirmed`. If it is still `assumption`, the verdict is UNDETERMINED or "mitigated elsewhere, pending confirmation".
- Re-review after any architecture change, new entry point, new tenant type or new integration.

## 1. System sketch

| Item | Value | Status |
|---|---|---|
| Components (API, web app, mobile app, workers, queues, scheduled jobs, webhooks) | | assumption |
| Data stores (relational database, object storage, cache, secret store, key service) | | assumption |
| Identity provider and token types | | assumption |
| Tenancy model (shared schema with a tenant id column, schema per tenant, database per tenant) | | assumption |
| Data classes (credentials, bank data, personal data, documents, payments) | | assumption |

## 2. Actors

| Actor | Capability | Entry points | Realistic? | Status |
|---|---|---|---|---|
| Anonymous internet user | Reach public routes, send any bytes | Public endpoints, login, webhooks | yes | assumption |
| Tenant user, lowest role | Authenticated calls as own tenant | All authenticated routes | yes | assumption |
| Tenant user, higher role (name each) | Role-gated actions | | yes | assumption |
| Tenant administrator | Manage tenant users and settings | | yes | assumption |
| User of another tenant | Authenticated, wants the first tenant's data | Same routes, foreign ids | yes | assumption |
| Compromised vendor or integration | Sends signed or unsigned payloads | Webhooks, queues, connectors | | assumption |
| Insider (support, operator) | Broad read, possible write | Admin tools, database | | assumption |
| Malicious device owner (mobile) | Controls the device, storage and network | Device storage, deep links | | assumption |

## 3. Trust boundaries

For each boundary: what crosses, what validates it, and who owns the control.

| Boundary | Crosses | Validated by | Gaps known | Status |
|---|---|---|---|---|
| Internet to edge (gateway, firewall) | Requests | | | assumption |
| Edge to API (authorizer, guards) | Identity, claims | | | assumption |
| API to database | Queries | Parameter binding, tenant predicate | | assumption |
| API to secret and key services | Keys | Access policy | | assumption |
| Queue or webhook to worker | Messages | Signature, idempotency | | assumption |
| Browser or app to API | Everything the client sends | Server checks | | assumption |
| Device storage | Tokens, cached data | Storage class | | assumption |
| Service to service | Internal calls | Signed identity | | assumption |

## 4. Invariants

State each as a sentence that can be tested. Each is a candidate regression test.

| Invariant | Test idea | Status |
|---|---|---|
| Every tenant-owned row carries the tenant id column, and every query scopes by the tenant derived from the verified session, never from client input. | Two-tenant test: read, update, delete, list, batch ids. | assumption |
| Authorization is decided by the permission service using an action name, never by comparing role names in code. | Custom role named like a privileged one gets nothing extra. | assumption |
| Every route carries authentication and a permission check unless it is explicitly public. | Route inventory against peer routes. | assumption |
| Money is stored and computed in whole minor units; rounding happens once, at a defined step. | Property test on conversions. | assumption |
| Payment and webhook handlers are idempotent. | Replay the same event twice. | assumption |
| Secrets and keys come from the key or secret service, never from a literal fallback. | Search for fallback literals. | assumption |
| Encrypted fields never leave through a response object or raw query. | DTO and query review. | assumption |
| Errors on writes and external calls are surfaced or recorded, never swallowed. | Failure injection. | assumption |
| Per-tenant limits exist for expensive operations. | Load or limit test. | assumption |

Add invariants from the repo's own rules documents; cite their location.

## 5. Compensating controls not visible in code

List anything outside the repository that the code relies on. Each needs an owner who can confirm it.

| Control | What it covers | Where it lives | Confirmed by and date | Status |
|---|---|---|---|---|
| Web application firewall rules | Rate limits, injection filters | Infrastructure repo or console | | assumption |
| API gateway authorizer | Authentication on routes | Infrastructure repo | | assumption |
| Network policy and private subnets | Database and queue exposure | Infrastructure repo | | assumption |
| Database role and row-level security | Tenant isolation under the app's database role | Database | | assumption |
| Content security policy and trusted types | Browser script injection | Web server or CDN headers | | assumption |
| Key service policies, rotation | Encrypted fields | Infrastructure repo | | assumption |
| Logging redaction and retention | Secret leakage in logs | Logging config | | assumption |
| Mobile build settings (backup, screen capture, link verification) | Device-side exposure | App config | | assumption |

## 6. Facts-for-owner questions

Ask these in one batch. Mark answers with date and owner. Unanswered ones keep dependent verdicts at UNDETERMINED.

1. Which routes are intentionally public, and does the gateway also expose them without authentication?
2. Is rate limiting enforced only at the edge? Where are the rules, and who changes them?
3. Does the database enforce row-level security, and does the application connect with a role that is subject to it?
4. Which roles may legitimately read across tenants (support, compliance), and through which routes?
5. Where may money be rounded, and which unit is the source of truth?
6. Are tokens meant to live in web or device storage by design? What is the content security policy status?
7. Which webhooks and queues are signed, and which are trusted by network position only?
8. Which flags or settings can tenants edit, and where are they stored?
9. Which accepted risks already exist, with owner and expiry?
10. Does any change here need a schema change? (That needs the owner's explicit design approval first.)

## 7. Review log

| Date | Reviewer (human) | Changes | Items moved from assumption to confirmed |
|---|---|---|---|
| | | | |

## Sources

- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://github.com/OWASP/API-Security/blob/master/editions/2023/en/0xa3-broken-object-property-level-authorization.md
- https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- https://openai.com/index/introducing-aardvark/
- https://github.com/cloudflare/security-audit-skill/blob/main/skills/security-audit/SKILL.md
- https://breachsweep.com/idor-testing
