# Inventory, mapping, spec-rule and contract formats

All formats are JSON written by the two scripts. `schemaVersion` changes when a field changes meaning.

## Inventory (`behavior-inventory.mjs --json`)

```json
{
  "tool": "behavior-inventory",
  "schemaVersion": 1,
  "repo": "/abs/path/to/repo",
  "stack": "nest | angular | rn",
  "scope": { "modules": ["src/dues"], "files": [] },
  "sourceFiles": ["src/dues/dues-payment.service.ts"],
  "counts": { "total": 433, "byKind": { "tenant": 61 }, "byTier": { "0": 129 } },
  "items": [ /* items, below */ ]
}
```

### Item

| Field | Always | Meaning |
|---|---|---|
| `id` | yes | `<kind>:<file>#<owner>#<detail>`. No line numbers, so it survives edits above it. Usable as a `[claim:<id>]` tag and as a behavior-contract item |
| `kind` | yes | See "Kinds" |
| `file`, `owner`, `line` | yes | Where it was found. `owner` is `Class.method`, a DTO class, or a component. `line` is for reading only; it is not part of the id |
| `tier` | yes | The tier from the single tier table, `test-protection-map/references/tiers.md`: 0 authn/authz, tenant isolation, payment rails, secrets and encrypted fields, webhook signatures; 1 money math, state machines, idempotent handlers, side effects; 2 validation, business rules, list filters; 3 trivial (type rejections). How each kind gets its tier: "Tier rules" below |
| `level` | yes | The cheapest level that can prove it: `unit`, `http` (through the real guard chain and pipes), `integration` (real database), `static` (a finding, no test) |
| `technique` | yes | The test design technique (see `design-techniques.md`) |
| `demand` | yes | The behavior in one sentence |
| `minTests` | yes | The minimum test cases, one string each |
| `detail` | yes | The last id segment, readable |
| kind-specific | no | `route`, `effectiveAuthz`, `validator`, `polarity`, `boundaryValues`, `enumMembers`, `money`, `exception`, `message`, `trigger`, `reachedFrom`, `condition`, `conditions`, `entity`, `tenantKeys`, `deliveryContext`, `target`, `fromGuard`, `call` |

Ids are made of the item's own text: whitespace, quotes, `$`, `;`, `{` and `}` are removed, `[` and `]` become `(`
and `)` so the id never breaks the claim tag regex `\[claim:([^\]\s]+)\]`. A segment longer than its cap ends in
`~<sha8>` of the full text.

### Kinds (NestJS)

| Kind | Source | Example detail | Tier | Level |
|---|---|---|---|---|
| `route` | `@Get`/`@Post`/... on a controller | `happy`, `status:204` | 2 | http |
| `authz` | effective authorization (method over class), in-service `assertCan*`/permission checks | `unauthenticated`, `allow`, `deny:missing`, `deny:out-of-scope`, `step-up:deny`, `reject-unsigned`, `check:assertCanReadProject` | 0 | http / integration |
| `guard` | `@UseGuards` other than the global guards and the one `@AuthorizedByGuard` names | `HomeownerAccountOwnershipGuard:deny` | 0 | http |
| `input` | parameter pipes, `@Body() dto: SomeDto`, `@Query('x')`, `@Body('x')` | `Param:id:ParseUUIDPipe`, `body:CreateDto` | 2 | http |
| `dto` | class-validator decorators | `amount:Min:boundary`, `kind:IsEnum:accept` | 2-3 (money fields 1, rail fields 0) | unit |
| `secret` | encrypted-column registry or secret-named field in a response DTO or returned entity | `accountCiphertext:in-response` | 0 | http |
| `throw` | `throw new XException(...)` | `BadRequestException` | 0 (401/403 or rail trigger), 1 (money path), else 2 | unit |
| `branch` | compound condition (`&&`, `\|\|`) | the condition | 0 (authz, tenant, rail), 1 (money operand in a money path), else 2 | unit |
| `switch` | `case` over an enum or literal | `dto.kind=WidgetKind.SMALL` | 2 | unit |
| `tenant` | every repository, `EntityManager` and query-builder read or write on an entity with a tenant column | `Payment.findOne:unscoped`, `Task.find:presence-only`, `Payment.find:by:organizationId` | 0 (also inside a webhook or consumer; `deliveryContext` marks those) | integration |
| `write` | `save`, `insert`, `update`, `delete`, `upsert`, `softDelete` | `Payment.update` | 1 | integration |
| `transaction` | `dataSource.transaction`, `manager.transaction`, query runners | `transaction` | 1 | integration |
| `state` | assignment or update of a status field | `Widget.status=WidgetStatus.REFUNDED` | 1 | unit / integration (compare-and-set) |
| `effect` | AWS SDK commands, Stripe, mail, ledger, queue calls | `stripe.refunds.create` | 1 (0 when the call names a rail) | unit |
| `idempotency` | webhook and queue handlers, `@OnEvent`, SQS consumers | `redelivery`, `replay`, `sqs-redelivery` | 1 | integration |
| `handler` | `@OnEvent`, `@Cron`, `@Interval` | `OnEvent:payment.settled` | 1 | unit / integration |
| `finding` | static smells; never a test gap | `no-declaration`, `authz-conflict`, `class-level-handler-only-declaration`, `ValidateNested-without-Type`, `switch-not-exhaustive:X` | 0-2 | static |

`authz` rows per declaration: `@RequirePermission` gives `unauthenticated`, `allow`, `deny:missing`, plus the
tenant row `deny:out-of-scope` when the scope is an organization (and a homeowner row when the option allows it).
`@AuthorizedInService` gives `in-service:allow`/`deny` and an `object-org-binding` tenant row. `@AuthorizedByGuard`
gives `guard:<Guard>:allow`/`deny`. `@SelfOnly`, `@AnyAuthenticated`, `@RequirePlatformAdmin` give their own pairs.
`@MachineCaller` and `@SignedWebhook` give `reject-unsigned` and `accept-signed` plus an idempotency replay row.
`@Public` gives a `public` row. A route with no declaration gives a `finding`.

### Tier rules

One table decides tiers: `test-protection-map/references/tiers.md`. The extractors apply it like this:

- **Tier 0.** Authorization rows, guards and in-service permission checks; `UnauthorizedException` and
  `ForbiddenException` throws; every tenant item; secret items; `reject-unsigned`/`accept-signed` webhook rows;
  anything that names a **payment rail** (`railPattern` in `lib/config.mjs`: `cardPaymentsAvailable`,
  `PayDuesRail`, `ACH_STRIPE`, `stripeAccount`, `on_behalf_of`, `transfer_data`, NACHA, bank details): a condition,
  a DTO field or enum, a refusal trigger, an effect call.
- **Tier 1.** Money math (a money-named DTO field's bounds; a condition with a money-named operand or a refusal in
  a money path, `moneyPathPattern`); state transitions; transactions; writes; effects; idempotency and event or
  scheduled handlers. Money alone never makes an item tier 0.
- **Tier 2.** Other refusals and branches (business rules), switches, inputs, DTO bounds, route happy paths and
  exact statuses. Frontend: non-auth route guards, screen states, deep-link params.
- **Tier 3.** Type and format rejections (`IsString`, `IsUUID`, ...).

### Kinds (Angular, React Native)

See `angular-and-rn-checklists.md`. Kinds: `ng-guard`, `ng-form`, `ng-http`, `ng-io`, `ng-template`; `rn-state`,
`rn-branch`, `rn-input`, `rn-nav`, `rn-schema`, `rn-http`, `rn-native-permission`. All unit level.

### Manifest (`--ids-out`, `--check-ids`)

One id per line, sorted, findings excluded. `--check-ids <file>` exits 1 and prints `N new, M gone` when the code's
ids differ from the file. Lines starting with `#` or `spec:` are ignored.

## Spec rules (`map-tests.mjs --spec`)

```json
{
  "rules": [
    {
      "id": "dues-autopay-skips-disputed",
      "rule": "Autopay never charges an invoice that is in dispute.",
      "tier": 0,
      "level": "integration",
      "examples": ["invoice disputed, autopay runs -> no charge, invoice unchanged"],
      "questions": []
    }
  ]
}
```

Each rule becomes the item `spec:<id>` (kind `spec`, default tier 1, level `any`; set `tier` from `tiers.md`). It is `MAPPED` only by a
`[claim:spec:<id>]` tag; there is no heuristic for spec rules. A rule with `questions` is reported as open even when
mapped. A rule with no `examples` is reported as "rule without an example".

## Mapping (`map-tests.mjs --json`)

```json
{
  "tool": "map-tests",
  "schemaVersion": 1,
  "inventory": "/abs/inv.json",
  "repo": "/abs/repo",
  "testsScanned": 1226,
  "results": [
    {
      "id": "authz:src/...#Svc.findAllByProject#check:assertCanReadProject",
      "kind": "authz", "tier": 0, "level": "integration",
      "status": "MAPPED | CANDIDATE | UNMAPPED | WEAK_GAP",
      "registry": "EXCLUDED | KNOWN_GAP (only when a --contract lists it)",
      "technique": "...", "demand": "...", "minTests": ["..."],
      "tests": [{ "file": "...", "line": 150, "title": "Describe > it", "strength": "tag | strong | touches", "why": "...", "hollowClass": "...", "hollow": "CLASS/sub+FLAG" }],
      "nearMisses": [{ "file": "...", "line": 10, "title": "...", "strength": "touches | wrong-level | ambiguous", "why": "..." }]
    }
  ],
  "staleTags": [{ "file": "...", "line": 3, "id": "a claim tag whose id is not in the inventory" }],
  "findings": [{ "id": "finding:...", "tier": 0, "demand": "..." }],
  "summary": {
    "byStatus": { "UNMAPPED": 144, "CANDIDATE": 14 },
    "byTier": { "0": { "UNMAPPED": 56, "CANDIDATE": 3 } },
    "equation": { "expected": 158, "mapped": 0, "excluded": 0, "knownGaps": 0, "gap": 158 }
  }
}
```

Strengths: `tag` (an explicit claim), `strong` (the oracle the kind needs, at the right level), `touches` (runs the
code without that oracle), `wrong-level` (a unit test for an HTTP or SQL behavior), `ambiguous` (the oracle cannot
tell this item from a sibling, for example two throws with the same status). Only `tag` maps; `strong` makes a
candidate; the rest are near misses. A test links to an item only when it uses the item's class as the subject
under test (constructs it, resolves it from a testing module, or lives in the spec named after the source file);
a spec that only mocks the class as a collaborator does not count.

`WEAK_GAP`: every linked test is hollow per `hollow-test-scan`. Hollow means class `ECHO_ONLY`, `WEAK_ONLY` or
`INERT`, or the flag `MOCKS_SUT` (the unit under test is itself mocked) on any class. For tier 0 and tier 1 items,
`INTERACTION_ONLY` with sub `forwarded` is hollow too: "the collaborator received the id I passed" ranks below
`ECHO_ONLY` (`hollow-test-scan/references/classes.md`) and cannot show that a where clause, a permission or an
amount is right. For tier 2 and 3 a forwarded test stays a `CANDIDATE` to read (its precision is low, 30% in
calibration). Each linked test carries `hollow`, for example `INTERACTION_ONLY/forwarded` or
`HAS_INDEPENDENT_ORACLE+MOCKS_SUT`.

## Hollow input (`--hollow`)

The `hollow-test-scan` JSON: `{ "tests": [{ "file", "line", "title", "class", "sub", "flags" }] }`. Tests are joined on
`file` and `line`.

## Contract skeleton (`--emit-contract`)

A `behavior-contract` file plus the manifest it reads:

- one dimension `inventory` (extractor `regex`, pattern `^([a-z][\w-]*:\S+)$`, `files: [<manifest>]`,
  `minCount` = 90% of the ids, `canary` = the first id), so every item is `inventory:<id>`;
- every `MAPPED` item as a claim (`covers: ["inventory:<id>"]`, polarity from the kind, `proof` = the tagged test
  file and the runner, `control: { "waived": "TODO: ..." }`);
- every other item as a `knownGaps` entry with its status, tier, level and the first candidate;
- exclusions and known gaps of an input `--contract` carried over;
- `ceilings` equal to the counts (`knownGaps`, `waivedControls`, `pendingClaims: 0`), so they can only shrink.

The contract and manifest must be written inside the repo. The skeleton is a starting point: each waived control
becomes a real `{ file, find, replace }` before the claim is trusted.
