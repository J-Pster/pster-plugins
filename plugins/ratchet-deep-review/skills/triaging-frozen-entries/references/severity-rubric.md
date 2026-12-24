# Severity rubric for a multi-tenant SaaS

Severity says how bad the result is. Priority says when to fix. Confidence says how sure we are. Record all three separately, plus the evidence class.

## Contents

1. Severity anchors
2. Fully defeats vs weakens
3. Fix priority P0 to P3
4. CWE mapping table
5. Confidence bands and evidence classes
6. Upgrade and downgrade triggers
7. Recording format
8. Sources

## 1. Severity anchors

Rate the demonstrated result for the real attacker, not the scariest word in the rule name.

| Level | Anchor (multi-tenant SaaS) | Examples |
|---|---|---|
| Critical | Unauthenticated code execution, read or write of the whole datastore, takeover of any account. | Injection reachable without login; authentication bypass that mints sessions for any user. |
| High | Fully defeats an explicit control with real consequences. | Cross-tenant read or write; privilege escalation to admin; stored XSS that hits other users; money loss or double spend; token theft path. |
| Medium | A real boundary violation with limited blast radius or needed preconditions. | Same-tenant role bypass for low-value actions; leak of non-sensitive cross-tenant metadata; reflected issue needing a victim click; swallowed error that hides a failed payment from operators but not from the ledger. |
| Low | Non-secret disclosure, hardening gaps, or effort for little gain. | Verbose error text; missing defense-in-depth layer with a primary control intact; type-safety gap with no untrusted source. |

If the result cannot be stated in the boundary-and-result gate, severity is not assigned (verdict LATENT_RISK or UNDETERMINED).

## 2. Fully defeats vs weakens

Use this to split High from Medium.

| Question | Yes means |
|---|---|
| Does the actor obtain a result the control exists to forbid, with no further step? | Fully defeats: High or above. |
| Does the actor only make an attack easier, cheaper or more likely, while the control still holds? | Weakens: Medium or below. |
| Does a second, independent control still stop the result (verified in code, not assumed)? | Weakens. |
| Does it need another bug to matter? | Weakens now; rate the chain separately and link both entries. |

A weakened control that guards money, tenant data or credentials moves up one level.

## 3. Fix priority

| Priority | Meaning | Typical content | Target |
|---|---|---|---|
| P0 | Cross-tenant data or authorization bypass, money loss, authentication bypass. | Missing tenant predicate; un-awaited permission check in a conditional; money rounding that loses cents on real flows. | Fix now, before other work. |
| P1 | Credential or token exposure, stored XSS, privilege escalation inside a tenant. | Tokens in web storage without a compensating CSP; trusted-HTML bypass fed by user data. | Current sprint. |
| P2 | Integrity or reliability bugs behind authentication. | Swallowed errors, races without money impact, broken error mapping. | Scheduled. |
| P3 | Hardening and cleanup. | Dead-code risk, defense in depth, deprecated APIs with no exploit. | Backlog with owner and expiry. |

Decide with likelihood times impact (low, medium, high each; 3 by 3 matrix). A CVSS vector may be attached as supporting data with its nomenclature (base only, or with environmental metrics). Never rank a backlog by CVSS base score alone: it measures severity, not risk.

## 4. CWE mapping table

Pick the most specific child that matches the root cause. Avoid the generic parents (20, 200, 284) unless nothing narrower fits. The CWE names a class; it is not a priority.

| Rule family or pattern | Preferred CWE | Notes |
|---|---|---|
| Missing tenant predicate, foreign id accepted | CWE-639 | Authorization bypass through user-controlled key. |
| Route or action without any authorization check | CWE-862 | Missing authorization. |
| Check exists but wrong (role string compare, unawaited promise in condition, dead enum branch) | CWE-863 | Incorrect authorization. |
| Async permission check not awaited, workflow step skipped | CWE-841 | Improper enforcement of behavioral workflow, when 863 is not specific enough. |
| Token or secret in web or device storage | CWE-922 | Insecure storage of sensitive information. |
| Secret logged or returned in a DTO | CWE-532 / CWE-200 | Prefer 532 for logs. |
| HTML sink fed by user data (trusted-HTML bypass, raw HTML binding) | CWE-79 | Cross-site scripting. |
| Interpolated query text, raw query with user data | CWE-89 | SQL injection. |
| Outbound request with user-supplied URL | CWE-918 | SSRF. |
| Webhook or token signature not verified, unverified JWT | CWE-345 (specific: 347) | Use 347 for missing or wrong signature checks. |
| Check then act on shared state without a lock (time-of-check to time-of-use) | CWE-367 | Use 362 for the general race. |
| Race on balance, idempotency, double submit | CWE-362 | Add 799 for missing rate or attempt control only if relevant. |
| Money computed in binary floating point, wrong rounding or unit | CWE-681 or CWE-1339 | 1339 for insufficient precision or accuracy of a real number. |
| Swallowed or ignored error, empty catch | CWE-390 / CWE-755 | 754 for missing check of unusual conditions; 755 for improper exception handling. |
| Non-Error thrown, broken error mapping | CWE-755 | |
| Mass assignment of tenant or owner field | CWE-915 | Improperly controlled modification of dynamically determined object attributes. |
| Open redirect | CWE-601 | |
| Weak or default crypto, deprecated unsafe API | CWE-327 / CWE-1104 | 1104 for unmaintained components. |
| Hardcoded fallback for a key | CWE-798 | |
| Cache key collision from object-to-string coercion | CWE-639 if cross-tenant, else CWE-706 | |

## 5. Confidence bands and evidence classes

| Evidence class | What it is | Max severity it supports |
|---|---|---|
| executed_test | A test ran and failed on current code (and passes after the fix). | Any. |
| traced_path | Source, hops, sink and entry traced and cited with file:line, not run. | High. Critical needs an executed test. |
| pattern_only | The shape matches a known bug class; no path traced. | Low, and verdict cannot be TRUE_BUG. |

| Band | Meaning | Allowed use |
|---|---|---|
| 0.9 to 1.0 | Path identified and tested. | TRUE_BUG, any severity. |
| 0.8 to 0.9 | Clear pattern with a known exploitation method, path traced. | TRUE_BUG up to High. |
| 0.7 to 0.8 | Suspicious, needs specific conditions. | LATENT_RISK or Medium. |
| Below 0.7 | Too speculative. | UNDETERMINED or not a bug. No severity. |

Rules: severity is capped by the evidence class. Confidence is an ordinal tag, not a probability. Store it with the evidence class. Self-reported confidence from a model run is never enough alone; contested entries are run several times and disagreement downgrades to UNDETERMINED.

## 6. Upgrade and downgrade triggers

Upgrade one level when:

- the path is reachable without authentication, or by the lowest tenant role;
- the data class is bank data, personal data, credentials or tokens;
- the blast radius is enumeration or all tenants (not one record);
- the same root cause appears in several entries (variants confirmed);
- the code has no tests on the modified lines;
- the flagged code sits on a money, authorization or tenant-scoping path.

Downgrade one level when:

- a named, verified control still stops the result (weakens, not defeats);
- the attacker needs an admin role or a precondition that already grants the impact;
- no real caller reaches the path today (LATENT_RISK);
- the data is non-sensitive and already visible to the actor;
- an owner-confirmed compensating control exists outside the code (record who confirmed it and a review date).

Never downgrade because the exploit is hard to write, because the code is old, or because the fix is costly.

## 7. Recording format

One line per entry in the triage record:

`verdict | severity | priority | CWE | confidence + evidence class | one-sentence result | invalidation or upgrade condition`

Example: `TRUE_BUG | High | P0 | CWE-639 | 0.95 executed_test | tenant A user reads tenant B invoice by id | none`.

## Sources

- https://www.first.org/cvss/v4.0/user-guide.html
- https://www.first.org/cvss/v4.0/specification-document
- https://community.owasp.org/OWASP_Risk_Rating_Methodology
- https://ctid.mitre.org/blog/2024/06/21/software-security-now-threat-informed/
- https://learn.microsoft.com/en-us/azure/firmware-analysis/understand-weaknesses-data
- https://github.com/cloudflare/security-audit-skill/blob/main/skills/security-audit/SKILL.md
- https://github.com/anthropics/claude-code-security-review/blob/main/.claude/commands/security-review.md
- https://arxiv.org/html/2604.19049
- https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
