# Variant method

Use this after a ratchet entry is confirmed as a real bug, after a security-fix commit is found in history, or when a rule family keeps producing true bugs. The goal is to find every sibling of the bug, not only the one that was frozen.

## Contents
1. Seeds
2. Root-cause sentence
3. Expansion axes (ground each with rg)
4. Abstraction ladder and stop rule
5. Search every repo
6. Two-pass sweep
7. Attack-surface ranking
8. Entry-point peer diff
9. Chaining primitives
10. Falsify the defence
11. Methodology table
12. Stop conditions and marginal yield
13. Turn patterns into permanent checks
14. Sources

## 1. Seeds

A seed is any known-bad spot that you generalise from. Three kinds:

| Seed | How to get it | What you start with |
|---|---|---|
| Confirmed bug | A ledger entry with verdict TRUE_BUG and a proof artifact | The failing test and the flagged lines |
| Security-fix commit | `git log -i --grep='fix\|security\|auth\|tenant\|escape\|sanitize\|permission\|cents\|idempot' --since=2.years -- <repo>`; drop doc-only and trivial commits; read `git show <sha>` | The commit message plus the diff: what was missing before, what the fix added |
| Rule family | A lint rule whose entries show a true-bug rate above the noise floor in triage | The shared shape of the true bugs, not the rule name |

Recipe for the history seed: for each fix commit, state in one sentence what the old code assumed, then search HEAD for code that still makes the same assumption. A fix that touched one controller often left the sibling controllers alone. Also check whether the fix added a test; no test means the fix itself can regress.

Run at least two independent attempts on a high-value seed (fresh context each time, different starting axis). Two attempts that find different siblings show the search is not saturated.

## 2. Root-cause sentence

Write one sentence in this shape before searching:

> UNTRUSTED INPUT (or state) reaches DANGEROUS OPERATION without REQUIRED CONTROL, because ASSUMPTION.

Examples: "a client-supplied vendor id reaches a save without a tenant check, because the author assumed ids are unguessable". "A role string is compared to a literal, because the author assumed role names are fixed".

If the sentence names the symptom (a type, a lint message) instead of the broken assumption, rewrite it. Searching for the symptom finds only the same rule again.

## 3. Expansion axes

For each axis, run a concrete rg and record the count. Examples use this stack; adapt names.

| Axis | Question | Example search |
|---|---|---|
| Related identifiers | What other names play the same role? | `rg -n "organizationId\|orgId\|tenantId\|hoaId\|ownerId\|createdBy" src --glob '!*.spec.ts'` then list which queries use each |
| Inverted defaults | Where does the fall-through return allow, true, or empty? | `rg -n "return true;?$\|\?\? true\|\|\| true\|default:\s*return" src/**/guards src/**/auth` |
| Null, empty, zero sentinels | What does the value do when undefined, null, "", 0, NaN, [] | `rg -n "where:\s*\{[^}]*\b(id\|organizationId)\b" src` then check whether the value can be undefined (TypeORM 0.3 drops undefined conditions); `rg -n "if \(!\w*(amount\|cents\|total)\)"` (zero treated as missing) |
| Name versus behaviour | Does the function do what its name or decorator claims? | `rg -n "isAdmin\|canAccess\|hasPermission\|assertOwner\|validate\w*\(" src`, then read bodies: a check that returns without throwing, or whose result is ignored |
| Other sinks | Does the same data reach another dangerous call? | for a tainted id: `rg -n "\.query\(\|createQueryBuilder\|getRawMany\|manager\.\(update\|delete\)"`; for a URL: `rg -n "axios\|fetch(\|got(\|HttpService"` |
| Other entry points | Does a queue, cron, webhook, or websocket reach the same service method? | `rg -n "@SqsMessageHandler\|@Cron\|@SubscribeMessage\|@Public\(" src` |
| Other layers | Same flaw in a lambda, mobile, frontend, or IaC? | repeat the search in each repo (section 5) |

Record each axis as a row: axis, command, hit count, true bugs, noise. An axis with zero hits is still logged.

## 4. Abstraction ladder and stop rule

Move up one level at a time. At every level, sample 10 hits and classify them before going further.

| Level | Pattern | Example |
|---|---|---|
| L0 | Exact: the same text as the seed | `findOne({ where: { id } })` on the same entity |
| L1 | Same construct on sibling entities or services | any `findOne` by id alone on a tenant entity |
| L2 | Same root cause, different syntax | `findByIds`, query builder `where('x.id = :id')`, raw `SELECT ... WHERE id =` with no tenant predicate |
| L3 | Same invariant, any mechanism | every code path that loads a tenant row from a client id, including cached lookups and joined relations |

Stop rule: if more than about half of a sampled level is noise (not the bug), stop climbing and step back one level. Write down the level that worked. Going past L3 turns into a general audit, which belongs to a different skill.

## 5. Search every repo

The bug's folder is not the boundary. Run each level over all repos in the workspace: backend, frontend, mobile, every lambda, voice, QuickBooks, intercom connector, and IaC. A lambda often re-implements what the backend does and misses the control. Keep a per-repo hit count so the report shows which repos were covered. For IaC, the analogue is the same missing control on a sibling resource (an authorizer, a policy, a bucket setting).

## 6. Two-pass sweep

Pass A, present code (taint-style): start at attacker input and follow it. Attacker inputs are body, query, params, headers, JWT claims, file uploads, queue message bodies, webhook payloads, and any DB column a tenant user can write. Follow each to the operation it reaches (query, raw SQL, outbound HTTP, file path, redis key, queue send, log line). Note each check on the way.

Pass B, missing controls: start from the control that peers have, then find the route that lacks it. Controls to enumerate: tenant scoping on the query, permission check by action name, DTO validation with whitelist, idempotency guard, signature check, audit log, rate limit at the gateway, ownership check on the child id, status precondition on the update. For each control, list all peers that have it (`rg -l`), list all peers of the same kind, and diff. The route in the second list but not the first is the candidate.

Pass B finds what Pass A cannot, because absence leaves nothing to grep for.

## 7. Attack-surface ranking

Rank files 1 to 5 before reading deeply, and work from rank 5 down. Give each parallel worker a different slice so they do not duplicate.

| Rank | What |
|---|---|
| 5 | Controllers, guards, auth and token code, tenant-scoped repositories and base classes, money and payout code, webhook handlers, queue consumers, upload and download handlers, token storage on clients |
| 4 | Services that those call, DTOs for them, raw SQL, anything touching encrypted columns, cron jobs that mutate money or state |
| 3 | Other services, mappers, serializers, interceptors, migrations that move data |
| 2 | Utilities, formatters, UI components without auth state |
| 1 | Constants, enums, test files, generated code, type-only files |

Spend most effort on rank 5 and 4. Mention rank 1 only to say it was skipped.

## 8. Entry-point peer diff

Build a table with one row per entry point (HTTP route, queue handler, cron, websocket message, webhook, lambda handler) and one column per control. Fill it with `present`, `absent`, or `n/a with reason`. Read the column for outliers: one route among thirty that lacks the column's control is the finding to chase. Inventory commands: `rg -n "@(Get|Post|Put|Patch|Delete)\(" src` per controller; `rg -n "@UseGuards\|@Public\|@Roles\|@Permission" src`; handlers from the SQS and cron decorators. Routes with no guard decorator at all are only safe if a global guard is registered, so check registration (`APP_GUARD` versus `useGlobalGuards`) once, early.

## 9. Chaining primitives

A low finding can be one link. Keep a list of primitives and ask what each unlocks with the others.

| Primitive | Pairs with |
|---|---|
| Read any row by id | Gives other tenants' ids, emails, tokens for the next step |
| Write a field the client should not set (role, status, org) | Privilege escalation, status skip, payment bypass |
| Predictable or enumerable id | Turns a single missing scope check into bulk exfiltration |
| Log line with a token or PII | Anyone with log access becomes a tenant user |
| Open redirect or unvalidated URL fetch | Token theft, SSRF into metadata or internal services |
| Stale session or revoked state still accepted | Persistence after offboarding |
| Retry without idempotency | Double payout, double credit |

Rate a chain by its end result, and say so in the report, but keep the original findings separate so each can be fixed and tested alone.

## 10. Falsify the defence

For each control the code relies on, state the property it must guarantee, then try to break the property. Do not stop at "a check exists".

| Technique | What to look for |
|---|---|
| Ordering bug | Validate, then decode or normalise (URL-decode, unicode normalise, trim, lowercase). The check ran on a different string than the one used |
| Parsing differential | Two components read the same input differently: gateway versus app, validator versus consumer, proxy versus URL parser, duplicate keys, array versus scalar query params |
| Context-wrong sanitizer | Escapes for HTML but the sink is an attribute, URL, SQL identifier, shell, or a log line |
| Read path checked, write or bulk path not | `GET /x/:id` scopes by tenant, `PUT`, `DELETE`, `POST /x/bulk`, export, and nested routes do not. Check every verb and every alternate route to the same row |
| Role check by name string | Custom role named like a privileged one; comparison case-sensitive; role taken from a claim the user can influence |
| Error-path skip | The check lives in the try, the catch continues; a rejected promise from an async check is not awaited; a guard returns undefined which counts as allow |
| Order of guards | Authorization before authentication, or a guard that reads `request.user` before it is set |
| Type confusion | Array where a string is expected, object where a scalar is expected, so a comparison or a where clause changes meaning |
| Default parameter | A missing optional filter widens the query (no tenant, no status, no limit) |

Reduce the claim to the smallest testable slice (one function, one input family) and try a micro property test: for generated inputs, the control either rejects or the sink never sees an unsafe value.

## 11. Methodology table

Keep this table in the working notes and in the final report. Include failed patterns; they stop the next person repeating the work.

| Pattern version | Tool | Matches | True positives | False positives | Note |
|---|---|---|---|---|---|
| v1: `findOne\(\{\s*where:\s*\{\s*id` on tenant entities | rg | 84 | 6 | 31 | too wide, 47 not tenant entities |
| v2: v1 limited to entities with an organization column, no organization predicate in file | rg plus script | 21 | 6 | 3 | kept; became lint rule candidate |
| v3: same via query builder `.where('\w+\.id = :` | rg | 12 | 2 | 1 | kept |
| v4: AST rule for any repository call with id-only where | ast-grep or ESLint | 33 | 8 | 2 | best precision; adopt |
| v5: grep for `// TODO auth` | rg | 0 | 0 | 0 | failed, nobody writes those |

Rules: a new version gets a new row, never an edit of the old one. Report both counts, matches and confirmed. A pattern's precision is TP over matches; recall is unknown, so also say what the pattern cannot see.

## 12. Stop conditions and marginal yield

Stop a seed's hunt when any of these holds:
1. Two consecutive rungs of the ladder produced no new true bug.
2. The last full pass over rank 5 and 4 files (both passes) added no new finding.
3. The step-back rule fired at L1 (the pattern is too common to be a bug class here).
4. The budget set for the seed ran out; then list what was not covered.

Measure marginal yield: after each technique, record how many new true bugs it added that no earlier technique found. A technique with zero marginal yield over two seeds is dropped from the default sequence. A different technique that finds the same bugs gives confidence, not yield.

Do not report a clean result as "no variants exist". Report "no variants found by these patterns over these repos", with the table.

## 13. Turn patterns into permanent checks

Any pattern with two or more real variants becomes a check, so the next variant is caught at commit time instead of in a later audit.

| Pattern kind | Check | Where |
|---|---|---|
| Syntactic, local (call shape, forbidden import, missing decorator) | Lint rule, then freeze remaining violations in the ratchet baseline | repo's custom lint plugin |
| Structural (module A must not import module B, controller must not touch the ORM) | Boundary rule | dependency-cruiser config |
| Cross-component format or behaviour (two repos agree on a payload, a signature, a status enum) | Contract test | shared test, runs in both repos |
| Invariant over many routes (every tenant route 404s for another tenant) | Generated e2e test over the route inventory | backend e2e suite |
| Needs data flow a linter cannot see | Property or inventory test (list of all handlers must equal the list in a checked-in file) | unit tests |

The fix for the seed is the first user of the check. Never loosen a config or edit a baseline by hand to pass; a new violation is fixed in the code.

## 14. Sources

- https://projectzero.google/2024/10/from-naptime-to-big-sleep.html
- https://projectzero.google/2024/06/project-naptime.html
- https://www.anthropic.com/research/zero-days
- https://trailofbits.com/skills/variant-analysis/
- https://github.com/trailofbits/skills/
- https://github.com/cloudflare/security-audit-skill
- https://blog.cloudflare.com/new-security-audit-skill/
- https://openai.com/index/why-codex-security-doesnt-include-sast/
- https://github.com/openai/codex-security
- https://xbow.com/blog/xbow-finds-idors-high-accuracy-ambiguous-context
- https://arxiv.org/html/2605.10074v1
