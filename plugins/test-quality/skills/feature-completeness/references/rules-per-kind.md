# Rules per Behavior Kind

Read this reference during step 5 (candidate confirmation) and step 7 (gap reporting) of `feature-completeness`. For the underlying test design techniques and literature sources, see `design-techniques.md` via `SKILL.md`.

## Authorization matrix (routes)

Every protected route needs four rows, tested at HTTP level with the real guard chain, on the **same fixture**:

| Caller | Expected |
|---|---|
| anonymous (no token) | 401 |
| authenticated, role or permission missing | 403 |
| same role, **other tenant** | 403 or 404 (whichever the code returns; never 2xx) |
| allowed role, own tenant | 2xx |

The rows are paired: a deny row only counts when the allow row passes on the same route and fixture, so the 403 cannot come from a broken fixture. A route with `@RequireStepUp` adds "valid session without step-up -> refused". `@Public`, `@MachineCaller` and `@SignedWebhook` routes replace the matrix with "unsigned or wrong signature -> rejected, nothing written" and "valid signature -> accepted". A unit test of the controller with the guard mocked proves none of this.

## Tenant isolation (non-vacuous)

A tenant test only counts when the fixture holds a row of **another** tenant that the query would return without the filter. "Org A sees its rows" on a database that only has org A passes with the filter deleted. Seed org B, run as org A, assert that B's row is absent (list) or that the call is refused or returns 404 (by id). `organizationId: Not(IsNull())` and `IS NOT NULL` are presence checks, not scoping: the inventory flags them as `presence-only`, and the test must show that another org's row is excluded. Unscoped calls (`findOne({ where: { id } })` after a scoped load) need the same two-tenant test, or a written reason in the contract. Tenant items are integration level: a mocked repository cannot prove a `where` clause.

## DTO validators: boundary value analysis and equivalence partitioning

For an ordered bound (`@Min`, `@Max`, `@Length`, `@MaxLength`, `@ArrayMaxSize`): min-1, min, max, max+1. For a type or format validator: one valid value and each invalid class (wrong type, empty, malformed). For `@IsEnum`: every member accepted and one non-member refused. For `@IsOptional`: absent accepted, `null` handled as the code intends. A test counts when it names the field, uses a boundary value and asserts the error on that field. Money fields are tier 1; a payment rail field (`PayDuesRail`) is tier 0.

## Compound conditions: MC/DC

For `a && b && c`, N+1 tests (here 4): all true, then each condition alone flipped to false with the others true, each showing the decision changes. A permission, tenant or payment-rail condition is tier 0; a condition on a money amount is tier 1.

## Switches over enums: decision table

One test per member, plus a test that an unhandled member does what the code intends (default branch or exhaustive `never`). The inventory reports members that no case handles.

## Throws: error-path coverage

Each throw is reached and asserted on **type and message**. Status alone is ambiguous when the same method throws twice with the same status.

## State transitions

Every valid transition, every invalid one refused (status unchanged), and terminal states that stay terminal. A compare-and-set update (`update({ id, status: In([...]) }, { status })`) needs a test where the row is already in the target state and nothing changes.

## Writes and transactions

A write is proved by reading the row back from a real database, not by `expect(repo.save).toHaveBeenCalled()`. A transaction needs a test where a later step fails and the earlier write is absent afterwards. Both are integration level; a mocked `DataSource` or `EntityManager` is a near miss.

## Effects (Stripe, SQS, email, ledger)

Called once with the right payload on success; **not** called on each error path. Effects are tier 1; an effect that picks the payment rail (a connected account, `transfer_data`, NACHA) is tier 0.

## Idempotency (webhooks, queue consumers, `@OnEvent`, `@Cron`)

Deliver the same event twice: the second delivery writes nothing new and calls no effect again.

## Secrets

A response DTO or returned entity must not expose an encrypted column (`src/common/security/encrypted-columns.ts`) or a secret-named field. Assert the field is absent from the HTTP body.
