# False-positive precedents

Seed file. Copy it into the target repo, then verify each precedent once per repo and attach evidence. A precedent is a hypothesis with a stop-holding condition, not a license. Every precedent used to close an entry must be cited in the triage record, and the condition checked.

## Contents

1. HARD EXCLUSIONS
2. SIGNAL QUALITY CRITERIA
3. PRECEDENTS
4. Classes never to blanket-exclude
5. Sources

## 1. HARD EXCLUSIONS

Narrow, mechanical, and still only applied after a path check. These are the only classes where "usually not a finding" may be applied without a full trace.

| Exclusion | Applies only if | Stops holding when |
|---|---|---|
| Findings in test files, fixtures, mocks, storybook and seed scripts | The file is excluded from the production build and bundle (check the build config). | The file is imported by production code, or the seed script runs in a deployed environment. |
| Generated code (client stubs, migrations scaffolds, compiled output) | The generator and its input are in the repo and the output is never hand edited. | The generated file was edited by hand, or the generator input is attacker influenced. |
| Pure style rules with no runtime consequence | You named the consequence you checked and it is nil. | The rule guards a behavior (for example a floating promise, a unbound method using `this`). |
| Values from env vars, config service, parameter store, command line flags | Set by operators at deploy time and not writable by tenants or users. | A tenant-editable setting is stored in the same place, or the value is echoed from a request. |
| Documentation and comment text | Not executed. | A tool or agent reads it as instructions (treat as untrusted data anyway). |

## 2. SIGNAL QUALITY CRITERIA

A candidate is worth a human's time only when it passes these. Failing one moves it to LATENT_RISK or UNDETERMINED, not to HARMLESS.

- Has a concrete actor (role and tenant), a reachable entry and a concrete result (the six-item gate).
- The cited code exists and says what the claim says (every file:line opened).
- The result is something the actor could not already do.
- The path does not depend on an unverified mitigation.
- A reproduction is described, ideally an executed test with two tenants.
- Evidence class and confidence are recorded; severity respects the cap.
- It is not a duplicate of an entry already fixed or scheduled.

## 3. PRECEDENTS

Each precedent: the fact, how to verify it in this repo, and when it stops holding.

### 3.1 Angular templates escape by default

- Fact: interpolation and property bindings are sanitized by the framework. Only code that bypasses it can create an XSS sink.
- Counts as a sink: any call to the framework trust-bypass methods (the `bypassSecurityTrust*` family), `innerHTML` or `outerHTML` assignment through the DOM, `document.write`, creating script or iframe nodes, building templates or components from strings, and trusting a URL for resource contexts.
- Verify: search for the bypass calls and raw DOM writes; trace the value to its source; check whether any tenant user can write it (names, notes, messages, uploaded file names, rich text).
- Stops holding: the bypass is applied to data that any tenant user can influence, or a custom pipe or directive wraps the bypass so the call site looks clean.

### 3.2 Client-side missing authorization is not a vulnerability on its own

- Fact: hiding a button or skipping a route guard in the browser or app does not grant access if the server enforces it.
- Verify: find the server route, its guard and its permission check by action name, and its tenant scoping. Do not assume; open them.
- Stops holding: the server route lacks the check, or the client is the only enforcement (a client-computed price, role or flag that the server trusts).

### 3.3 Unguessable ids are not authorization

- Fact: UUID and CUID primary keys cannot be enumerated, but they leak (logs, links, referrers, tickets, shared screenshots).
- Rule: an entry that relies on id secrecy for tenant isolation is a finding. The check must be an ownership or tenant predicate derived from the session.
- Stops holding: never; this precedent only reduces exploit likelihood, so rate it as a downgrade of likelihood, not a closure.

### 3.4 Environment and configuration values are trusted

- Fact: values from environment variables, secret stores, feature-flag stores and the config service are set by operators.
- Verify: confirm no tenant-facing admin page writes them, and no request value is copied into them.
- Stops holding: tenant-editable settings share the store; a flag is evaluated per tenant from tenant-supplied data; the value is concatenated into a command, query or URL.

### 3.5 ORM parameterization

- Fact: repository `find`, `findOne`, `findBy` with an object `where` bind values as parameters. Passing a string value to these is not injection.
- Does not hold for: `query()`, `createQueryBuilder` with values interpolated into the string, `orderBy` or `select` strings built from input, table or column names from input, raw `LIKE` patterns without escaping wildcards.
- Separate trap: an `undefined` value inside a `where` object drops that condition, so the query returns rows without that filter. A missing tenant id or user id that becomes `undefined` turns a scoped query into an unscoped one. Null handling differs by version and setting; read the repo's version docs.
- Verify: for every tenant-scoped query, confirm the filter value cannot be `undefined` (validated DTO, non-optional type from the session, or an explicit guard).
- Stops holding: any string-built fragment, any optional filter value without a guard.

### 3.6 Publishable keys are not secrets

- Fact: keys designed for client use (payment provider publishable keys, mobile and web analytics DSNs, public web app config for a push or auth SDK, map keys with referrer restrictions) are public by design.
- Verify: check the key prefix and the provider's own statement; check restrictions are configured where the provider supports them.
- Stops holding: the value is a secret key, a service credential, a signing or webhook secret, or an unrestricted key that incurs cost; a publishable key is paired with a secret in the same file.

### 3.7 Certificate pinning absence is not a finding

- Fact: missing pinning is a hardening choice and has operational cost (rotation outages).
- Stops holding: a requirement in the product or compliance policy mandates pinning, or the app talks to a non-standard CA.

### 3.8 Type assertions and `any` from internal glue

- Fact: an `any` that originates in internal code with a known shape, with no untrusted source, is harmless for security.
- Stops holding: the origin is a parsed body, `JSON.parse`, a raw query result, a catch variable, a third-party response, device storage or a message payload; or an `as T` cast launders that data into a trusted type.

### 3.9 Global reference tables without a tenant column

- Fact: lookup tables shared by all tenants (countries, plan tiers) need no tenant id.
- Verify: the table holds no tenant-owned data and no writes by tenants. A child row scoped through its parent is safe only if every access joins through the parent.
- Stops holding: the table gains tenant data, or any code path reads the child by id without the parent join.

## 4. Classes never to blanket-exclude

Pull request review tools drop these classes to save reviewer time. In a frozen-debt review the entry already exists, the cost is a one-time read, and the repo may have a policy about it, so keep them in scope and triage each.

| Class | Why it stays in scope | Triage note |
|---|---|---|
| Denial of service (unbounded loops, unbounded payloads, regex backtracking, N+1 under tenant control) | One tenant can degrade all tenants. | Rate by blast radius; a per-tenant limit may be the control. |
| Open redirect | Used in phishing and token leak chains after login. | Check whether the target is allow-listed. |
| Logging of secrets, tokens, personal data | Logs have wider access than the database. | Check redaction config and the log destination. |
| Rate limiting | Where the policy says limiting lives at the edge (gateway or firewall), the absence in code is fine only if the owner confirms the edge rule exists. | Record the confirming fact in the threat model. |
| Hardcoded fallbacks for keys | Repo policy may forbid them outright. | Treat as a policy violation, rate by key class. |
| Memory or resource leaks in long-lived workers | Crashes affect all tenants. | Check lifecycle owner. |

## Sources

- https://github.com/anthropics/claude-code-security-review/blob/main/docs/custom-filtering-instructions.md
- https://github.com/anthropics/claude-code-security-review/blob/main/.claude/commands/security-review.md
- https://angular.dev/best-practices/security
- https://angular.dev/api/platform-browser/DomSanitizer
- https://github.com/microsoft/eslint-plugin-sdl/blob/main/docs/rules/no-angular-bypass-sanitizer.md
- https://typeorm.io/docs/data-source/null-and-undefined-handling/
- https://github.com/typeorm/typeorm/issues/9027
- https://cheatsheetseries.owasp.org/cheatsheets/Pinning_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://breachsweep.com/idor-testing
- https://arxiv.org/html/2610.32876
