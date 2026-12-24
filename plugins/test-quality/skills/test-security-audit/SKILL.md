---
name: test-security-audit
description: Audit NestJS, Angular, and mobile tests for BOLA/IDOR, authz gaps, payment abuse, and missing security tests with proof.
disable-model-invocation: true
user-invocable: false
---

# Test security audit

> **Paths:** files below are relative to this skill's folder. Scripts referenced live in the `test-evidence` skill.

Two outputs: (a) vulnerabilities in product code found while examining tests, (b) missing or weak security tests.
Both start from an **inventory** and a **matrix**, not from reading specs one by one. Discovery optimizes recall and
runs loose and parallel per module; verification optimizes precision and is done by a different agent that tries to
disprove the finding. The discovering agent never verifies its own finding.

## Rules

- Never run a PoC against production. AWS is read-only. Exploit details stay in the private report.
- A fix that changes a security boundary, a shared default or the schema is presented to the owner as root cause,
  options and trade-offs; workers never code it (RULE 0 and the enterprise standard).
- Rate limiting is WAF-only by policy (`@nestjs/throttler` is banned by lint). Do not report missing in-code rate
  limiting; check the WAF rule exists in `bidchex-tofu` instead. Do test in-code limits (page size, body size, array
  length, upload size).
- Scanner hits (Semgrep, CodeQL, eslint-plugin-security) are candidates. None of them finds IDOR or tenant leaks;
  tests and custom rules do.
- Never delete a weak security test; strengthen it. UI-only checks (a hidden button, a route guard) never count as
  server-side authorization coverage.

## Procedure

1. **Seed from history (variant analysis).** `git log -i --grep='security\|idor\|tenant\|cross-org\|auth\|leak\|permission' --oneline`
   in each repo. For each past fix ask: was it complete, and is the same pattern elsewhere?
2. **Inventory** (scripted where possible, `references/checklist.md` section "Inventory"): routes with guards,
   roles and `@Public()`; id-taking routes; DTOs; tenant-owned entities; permission action names and role rows;
   webhook endpoints; outbound HTTP call sites; raw SQL and QueryBuilder sites on tenant tables; repository calls by id
   without a tenant column; `bypassSecurityTrust*` sites; SecureStore and AsyncStorage sites; deep-link handlers;
   env-conditional branches in `src` (`smell-scan.mjs` `TEST_BRANCH_IN_PROD`); the encrypted-columns registry.
3. **Matrix:** for each checklist item and each inventory entry: positive test? negative test with a valid wrong
   identity? real guard (not overridden)? real Postgres? Verdict per cell: covered, weak, missing.
   `smell-scan.mjs` gives the guard-override and permission-mock ratios per directory.
4. **Hunt:** for every weak or missing cell on a Tier 0 surface, check the production code for the vulnerability
   itself, not just the missing test.
5. **Confirm** each candidate with `references/poc-and-reporting.md`: restate the claim, check reachability, write the
   reproducer test that fails on current code through the real HTTP entrypoint.
6. **Verify adversarially:** a separate agent (different model class when available) assumes a false positive and
   tries to disprove it. Failure to build a PoC leaves a finding "unproven", not "false".
7. **Report** with the format in `references/poc-and-reporting.md`, then ask the owner (`AskUserQuestion (or ask in plain text in harnesses without it)`) before any
   fix. The failing PoC test becomes the regression test once the fix lands, in a PR separate from test cleanup.

## Questions for the owner before step 4

- Does tenant isolation use Postgres RLS anywhere, or only application-level filters?
- Which response is the convention for "not yours": 403 or 404? (Pin it in the tests.)
- Are dev-only routes such as `/dev/login-as` excluded from production builds, and how is that proven?

## References

- `references/checklist.md`: the inventory and the 17-item matrix with the concrete tests for this stack.
- `references/poc-and-reporting.md`: confirming a finding, severity, report format.
