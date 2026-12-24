# Risk tiers for BidChex modules

The tier sets the evidence bar and the order of work. A module takes the highest tier of any behavior it owns.

| Tier | Behaviors | Evidence bar for "protected" | Typical BidChex places |
|---|---|---|---|
| 0 | Authentication, authorization (permission service by action name, guards, `@Public` routes), tenant isolation (`organizationId` scoping), payment rails (`cardPaymentsAvailable`, Connect vs NACHA, platform billing), KMS-encrypted fields never leaving through a DTO or raw SQL, webhook signatures, service-to-service IAM auth (`x-bidchex-iam-auth`), secrets | every behavior on the inventory has a test that fails without it (break-probe or behavior-contract control), at the level where it is observable (HTTP for guards, Postgres for tenant filters); paired allow/deny; non-vacuous tenant checks | `auth`, `permissions`, guards, `billing`, `stripe`, dues and fines payments, vendor payouts and bank details, `unifi` PINs, mailbox credentials, webhook controllers, auth Lambdas |
| 1 | Money math (cents, rounding, proration, fees), state machines (bid, task, request, payout status), idempotent SQS and webhook handlers, outgoing side effects (emails, SMS, Stripe calls, SQS messages), data deletion and export | every rule and transition has a test with a spec-derived oracle; idempotency tested with two deliveries; side effects asserted once on the adapter | bids, tasks, requests, notifications processor, scheduled Lambdas, QuickBooks sync, document export |
| 2 | Validation rules, business rules without money or security, query filters for lists, pagination, search | boundary and partition tests on the rules; list filters tested against Postgres | most feature modules |
| 3 | UI copy, layout, trivial mapping, pure delegation | none required beyond what higher-level tests already cover | presentational components |

Payment rails table (workspace `CLAUDE.md`): homeowner to HOA only through the association's Stripe Connect
(`CARD` or `ACH_STRIPE`), HOA to vendor only through legacy NACHA ACH, HOA to BidChex only through platform Stripe.
A test that lets "Add your bank details" appear in a homeowner-to-HOA flow, or that mocks `cardPaymentsAvailable` to
true in a payment test, protects nothing on Tier 0.
