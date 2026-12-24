# Confirming, rating and reporting a finding

## Confirm (the PoC is a failing test)

1. **Restate the claim:** exact vulnerability, root cause, trigger, impact, and the threat-model assumption. Many false
   positives collapse at this step.
2. **Reachability:** trace the data flow from the entry point. Check production reachability: env defaults, build
   exclusions, route registration, the API Gateway authorizer. A test or debug branch that is reachable in production
   is itself a vulnerability (CWE-489); one that is not reachable is a note.
3. **Reproducer:** a test through the real HTTP entrypoint on the local stack (services via `svc.mjs`, local Postgres,
   real guards, two seeded tenants, real signed tokens). It must fail on the current code first; keep the failing
   output. Injection tests assert the dangerous side effect did not happen.
4. **Adversarial verification:** an independent agent assumes a false positive and tries to disprove it. If no PoC can
   be built, the finding is "unproven", not "false".
5. The PoC lands in its own PR (failing test first, then the approved fix), never mixed with test cleanup.

## Severity

Answer before assigning: reachability, attacker control, preconditions, authentication required, read or write, blast
radius (one user, one tenant, the platform).

| Severity | Typical |
|---|---|
| critical | unauthenticated, no preconditions, write or cross-tenant read |
| high | authenticated cross-tenant read or write (always S0 here: the tenant boundary), privilege escalation, payment manipulation |
| medium | one or two preconditions, or a same-tenant privilege issue |
| low | three or more preconditions, or local only |

Deduplicate by root cause: one missing global protection reported per endpoint is one finding with a list; the same
missing check that needs its own fix per endpoint is several.

## Report format (one block per finding)

```
id | severity | category (OWASP API 2023 id / ASVS req / CWE) | repo:file:line (production code)
affected tests (file::title) | matrix cell (item, route or entity)
claim | root cause | reachability evidence
PoC test (path) and its failing output on current code
impact and blast radius
proposed fix, or "owner decision needed" with options and trade-offs
status: confirmed | unproven | rejected (why)
```

Plus an aggregate: matrix coverage per item (covered, weak, missing), guard-override and permission-mock ratios per
module, the list of areas surveyed but not inspected deeply, and confirmed vs inferred gaps. Keep the report in chat
and the ledger; exploit details are not posted to public channels.
