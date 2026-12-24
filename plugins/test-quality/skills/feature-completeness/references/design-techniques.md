# Completeness: test design techniques and where behaviors come from

## Why coverage is not the answer

- Coverage has a low to moderate correlation with effectiveness when suite size is controlled, and "stronger forms of coverage do not provide greater insight" (Inozemtseva and Holmes, ICSE 2014, https://www.cs.ubc.ca/~rtholmes/papers/icse_2014_inozemtseva.pdf). Use it to find **under-tested parts**, not as a target.
- **Checked coverage** (Schuler and Zeller) counts only the statements on the dynamic backward slice of an assertion, i.e. the computations whose results some oracle actually checks. It was more sensitive to oracle weakness than mutation testing in their study (https://www.st.cs.uni-saarland.de/publications/files/schuler-stvr-2013.pdf). I found **no JS/TS implementation** (**UNVERIFIED** absence). Mutation results approximate it in practice: a `Survived` mutant on a covered line is an "executed but unchecked" statement.

## A deterministic behavior inventory (the "Expected" set)

The owner's `behavior-contract` extracts throw sites and routes. Other code sources that yield behaviors mechanically in a NestJS/TypeORM/Angular stack are below. `scripts/behavior-inventory.mjs` implements the rows marked "yes" (exact kinds and ids: `inventory-schema.md`); the others stay manual and enter as spec rules.

| Source in code | Behavior items it yields | Extraction method | In the script |
|---|---|---|---|
| `if`/`switch`/ternary/`&&`/`??` in the unit | One item per branch outcome; for a compound condition, one per condition (MC/DC independence pairs) | TS AST: count decisions and conditions | yes (`branch`, `switch`; ternaries and `??` no) |
| `throw new XException(...)`, `return err(...)`, early `return` guards | One error path each | AST, already in `behavior-contract` | yes (`throw`; `return err(...)` no) |
| DTO validators (`@IsEnum`, `@IsInt`, `@Min/@Max`, `@Length`, `@IsOptional`) | Valid class, invalid class, and both sides of each bound | Decorator scan | yes (`dto`, `input`) |
| Guards and permission checks (`@UseGuards`, permission action names) | Allowed role, denied role, unauthenticated | Decorator scan plus the permission table | yes (`authz`, `guard`; the role table is read by hand) |
| DB constraints (unique, FK, `NOT NULL`, check, enum) in entities and migrations | Violation path for each, and how the service maps it (409, 422) | Entity metadata or `information_schema` | no (needs the migrations or `information_schema`) |
| Enum or union types consumed in a `switch` | One case per member, plus exhaustiveness | Type checker | yes for enums, syntactic (`switch`, `switch-not-exhaustive` finding); unions no |
| State fields with transitions (`status: 'draft' -> 'sent' -> 'paid'`) | Valid transitions, invalid transitions, terminal states | Transition table (state-transition testing) | partly (`state`: each assignment; the full table is drawn by hand) |
| External side effects (SQS send, email, Stripe call) | Called with the right payload; not called on the error path; idempotent replay | Call-site scan | yes (`effect`, `idempotency`) |
| Repository and query-builder calls on entities with a tenant column | Cross-tenant negative per call; presence-only filters (`Not(IsNull())`, `IS NOT NULL`) flagged | AST: `where` resolution | yes (`tenant`) |
| `save`/`update`/`delete`, `transaction(...)` | Row read back; rollback when a later step fails | AST | yes (`write`, `transaction`) |
| Encrypted or secret-named fields in response DTOs and returned entities | Field absent from the HTTP body | Registry plus name pattern | yes (`secret`) |

Spec side: **Example Mapping** gives the rule/example/question structure. Each rule (blue card) needs at least one example (green card); red cards are open questions that must be resolved before the feature is "complete" (https://cucumber.io/blog/bdd/example-mapping-introduction/). For agents, the acceptance criteria of a ticket become the rules, and each rule must map to at least one tagged, mutation-proven test. A "rule without an example" is a completeness gap you can detect by set difference, just as `deterministic-parity` does for features.

## Specification-based design techniques: which detects what

| Technique | What it forces you to test | Strength-check pairing |
|---|---|---|
| Equivalence partitioning | One representative per input class (valid and each invalid class) | Every invalid class must reach a distinct error assertion |
| Boundary value analysis | min-1, min, max, max+1 for every ordered bound | StrykerJS's `EqualityOperator` boundary mutants (`<` to `<=`) survive exactly when BVA cases are missing (https://stryker-mutator.io/docs/mutation-testing-elements/supported-mutators/) |
| Decision tables / cause-effect | Every combination of conditions that changes the action | Compound conditions: `LogicalOperator` and `ConditionalExpression` mutants |
| MC/DC | Each condition shown to independently flip the decision. Minimum N+1 tests for N conditions (NASA tutorial, https://ntrs.nasa.gov/api/citations/20010057789/downloads/20010057789.pdf; FAA AR-01-18, https://www.faa.gov/sites/faa.gov/files/aircraft/air_cert/design_approvals/air_software/AR-01-18_MCDC.pdf) | Cheaper than full decision tables; good for permission and eligibility predicates |
| State-transition testing | Every valid transition, invalid transitions rejected, sequences | fast-check model-based testing (5.2) automates sequence exploration |
| Pairwise / N-wise | Every pair of parameter values appears in some test | `covertable` 3.4.0 (TS, PICT-compatible model files, constraints, `strength: 3`) (https://www.npmjs.com/package/covertable, https://github.com/walkframe/covertable) |
| Error-path coverage | Every throw/reject is hit and **asserted on type and message** | `jest/require-to-throw-message`, `vitest/require-to-throw-message`; inventory row "throw sites" |

JS coverage tooling does not measure MC/DC. Istanbul and V8 report branches, not condition independence (**UNVERIFIED** that no JS MC/DC tool exists; none found). For agents, MC/DC is a **design rule**: for each compound predicate, list the N+1 rows and require a test per row.

## Coverage that actually helps

- **Branch over line.** Vitest's V8 provider now always uses AST-aware remapping (the `experimentalAstAwareRemapping` flag was removed), so V8 branch numbers are now as trustworthy as Istanbul's (https://github.com/vitest-dev/vitest/blob/main/packages/coverage-v8/src/provider.ts). Jest's `--coverageProvider` is `babel` by default or `v8` (https://jestjs.io/docs/cli).
- **Per-file thresholds** stop one well-tested file from hiding an untested one: `coverage.thresholds.perFile` (boolean or object). Glob-pattern thresholds no longer inherit `perFile` (https://github.com/vitest-dev/vitest/blob/main/docs/config/coverage.md).
- **Diff coverage**: `diff-cover` 12.0.0 (2026-12-03, Python tool) reads lcov or Cobertura plus `git diff` and supports `--fail-under`, `--compare-branch` and JSON/Markdown output (https://pypi.org/project/diff_cover/, https://github.com/Bachmann1234/diff_cover/blob/main/CHANGELOG). A cheap, deterministic gate: "every changed executable line is executed by some test". It is necessary but not sufficient; mutation must follow.
- **Per-test coverage**: Stryker's perTest dry run already yields per-test coverage. Jest `--findRelatedTests` and Vitest `related` do static import-graph selection, not coverage.

```bash
npx vitest run --coverage --coverage.reporter=lcov --coverage.all=false
pipx run diff-cover coverage/lcov.info --compare-branch origin/main --fail-under 100 --format json:diff-cov.json
```

---


## Techniques per inventory kind

| Kind | Technique | Minimum | Level that can prove it |
|---|---|---|---|
| `authz`, `guard` (route) | Decision table over caller type (authorization matrix) | anonymous 401, missing permission 403, same role other tenant 403/404, allowed 2xx; paired on one fixture | HTTP with the real guard chain |
| `authz` `check:*` (in service) | Decision table | holder proceeds; non-holder refused with nothing written | integration |
| `tenant` | Cross-tenant negative (non-vacuous) | another tenant's row exists and is excluded or refused | integration (real database) |
| `dto`, `input`, `ng-form`, `rn-input`, `rn-schema` | Boundary value analysis, equivalence partitioning | min-1, min, max, max+1; one per invalid class; every enum member plus one outsider | unit (validator) or HTTP (pipe) |
| `branch`, `rn-branch` | MC/DC | N+1 rows for N conditions | unit |
| `switch`, `ng-template` `@switch` | Decision table, one row per case | every member plus the default | unit |
| `throw` | Error-path coverage | reached, asserted on type and message | unit |
| `state` | State-transition testing | each valid transition; invalid ones refused; compare-and-set no-op when already in the target | unit, integration for compare-and-set |
| `write`, `transaction` | Fault injection | row read back; rollback when a later step fails | integration |
| `effect` | Interaction on the boundary | called once with the payload; not called on each error path | unit with a recording fake |
| `idempotency`, `handler` | State-transition: the same delivery twice | second delivery writes nothing and calls no effect | integration |
| `secret` | Error guessing | field absent from the serialized response | HTTP |
| `spec` | Example Mapping | one test per example; no open question | the level the rule names |

## The authorization matrix and why it is paired

Broken object level authorization is first in the OWASP API Security Top 10 (2023): the endpoint checks that the
caller is signed in and has the role, but not that the object belongs to the caller's tenant
(https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/). The OWASP Web Security
Testing Guide's authorization chapter tests the same thing as "bypassing authorization schema" and "insecure direct
object references" with two accounts of the same role
(https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/05-Authorization_Testing/;
cheat sheets: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html and
https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html).

The four rows (anonymous, wrong role, same role other tenant, allowed) are the decision table of the route. They
are run on **one fixture** because a deny row alone is vacuous: a 403 also comes from a broken token, a missing
seed or a typo in the path. The allow row on the same fixture is the control that shows the deny row is caused by
the rule under test.

## Non-vacuous tenant tests

A test of "org A sees only its rows" on a database with only org A's rows passes with the filter deleted. The
fixture must hold a row of org B that the query would return without the filter; the assertion is that B's row is
absent (or the call by B's id is refused or 404). This is the same idea as a mutation test of the `where` clause:
delete `organizationId` from the filter, and the test must fail. A presence check (`organizationId IS NOT NULL`,
`Not(IsNull())`) looks like scoping in review but excludes nothing; only a two-tenant fixture shows it.

## Idempotency of webhooks and queues

Providers deliver at least once and may resend an event. Stripe documents duplicate deliveries and asks handlers
to log processed event ids and skip repeats (https://docs.stripe.com/webhooks#handle-duplicate-events); SQS standard
queues deliver at least once (https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html).
The test delivers the same event twice and asserts that the second delivery writes nothing and calls no external
effect again. A compare-and-set update (`WHERE status IN (...)`) gets its own row: the record is already in the
target state, and nothing changes.

## Where the list starts: the test list

Kent Beck's Canon TDD starts each change by writing the list of test scenarios before writing any test
(https://tidyfirst.substack.com/p/canon-tdd). The inventory is that list derived from the code, and Example Mapping
is that list derived from the ticket. Both are needed: the code cannot reveal a rule nobody implemented, and the
ticket does not mention the tenant filter on the fourth query.
