# Lambdas and side services: handler tests, events, idempotency, the authorizer

> Facts about the repos were read from the main checkouts on 2026-12-12 (`package.json`, Jest configs, test layout).
> Skeletons use placeholder names; compile them in the target package first. Adding a dependency (for example
> `aws-sdk-client-mock` in a Lambda repo that does not have it) is an owner decision.

Contents: 1. How each repo runs its tests. 2. The handler is the unit. 3. Real event fixtures. 4. AWS SDK at the
client. 5. Idempotency: two deliveries. 6. The authorizer matrix. 7. Pitfalls (voice-live `dist`, dead configs,
SQL without a database). 8. Proving the test bites.

## 1. How each repo runs its tests

Run commands from the task workspace's copy of the repo (RULE 1), never the main checkout.

| Repo | Layout | Runner | All tests | One package or file |
|---|---|---|---|---|
| `bidchex-auth-lambdas` | `authorizer/` (TypeScript), `cognito/<name>/` (JavaScript, `index.test.js`); separate `package.json` per Lambda, no workspaces | Jest 29 per package | `npm test` (runs `npm test --prefix <pkg>` for each) | `npm test --prefix authorizer`, or `cd authorizer && npx jest src/index.spec.ts` |
| `bidchex-bid-lambdas` | npm workspaces `packages/*`; Step Functions pipelines (`state-machines/`) | Jest 30 root run with one project per package (`jest.projects.js`); `error-handler` and `processing-starter` pin Jest 29 and run in a second process (`jest.legacy.config.js`) | `npm test` | `cd packages/<name> && npx jest <file>` |
| `bidchex-email-ingestion-lambdas` | npm workspaces `packages/*` | Jest 30 root run plus a Jest 29 legacy run for `email-attachment-categorizer`, `orchestrator`, `vendor-payment-shared`, `vendor-payment-verification-worker`, `worker` | `npm test` | `cd packages/<name> && npx jest <file>` |
| `bidchex-independent-lambdas` | npm workspaces `packages/*` (TypeScript, Jest), plus standalone `.mjs` Lambdas in top-level folders | Jest 30; `node --test test.mjs` for the standalone ones | `npm test` | `cd packages/<name> && npx jest --findRelatedTests <files>`; `cd <name> && node --test test.mjs` |
| `bidchex-scheduled-lambdas` | npm workspaces `packages/*` (EventBridge and operator-invoked) | Jest root run, one project per package | `npm test` | `cd packages/<name> && npx jest` |
| `bidchex-notification-processor` | npm workspaces `packages/*` (`notification-processor`, `appsync-publisher`, `push-delivery`, `receipt-checker`) | Jest 30 | `npm test` | `npm run test:<package>`, or `npx jest --findRelatedTests <files>` inside the package |
| `bidchex-voice-live` | one service, `src/**/*.spec.ts` | `node:test` on the **compiled** output: `node --test "dist/**/*.spec.js"` | `npm run build && npm test` | build, then `node --test dist/<file>.spec.js` |
| `bidchex-qbwc-soap` | NestJS service, `src/**/*.spec.ts` | Jest 29 (`rootDir: src`) | `npm test` | `npx jest --findRelatedTests <files>` |
| `bidchex-unifi-connector` | no root test script; each part has its own | `ari`: Jest; `sip-provisioner`: `node --test "test/*.test.ts"`; `log-forwarder`: Jest; `provisioner`: `node --test` on `.mjs`; `provisioner/lambdas/*`: `node --import tsx --test "test/**/*.test.ts"` | `npm test` inside each part | same, inside the part |

The per-repo checks after each block and before "done" are in the workspace `CLAUDE.md` table and each repo's own
`CLAUDE.md` (several Lambda repos also run `npm run preflight` before deploy).

## 2. The handler is the unit

A Lambda's observable behavior is what its handler returns and what it sends out. Test the exported handler with
the event AWS delivers, not the inner helpers with hand-built arguments:

- **Real:** the handler, its parsing and validation, its domain logic, its mapping to the outgoing calls.
- **Fake:** the AWS SDK client (section 4), the backend HTTP client, Redis or any store, the clock.
- **Assert:** the return value (`batchItemFailures`, the authorizer policy, the HTTP-style response) **and** each
  outgoing call with its payload. A test that only asserts "did not throw" protects nothing.
- Never `jest.mock` the module under test or its own domain functions; mock only at the boundary.

## 3. Real event fixtures, validated against the producer

The bug a hand-typed event cannot catch: the producer (usually `bidchex-backend`) renames a field, makes one optional
or adds an enum value, and the Lambda test still passes against the old shape.

- Build the event from a captured real record (CloudWatch or a local simulated run), with secrets and personal data
  replaced, and keep it in the package (`src/__fixtures__/`).
- Validate the message body against the **producer's** schema in the consumer's test. BidChex already has this pattern
  in two places; extend it rather than invent a new one:
  - `bidchex-notification-processor/.../src/utils/__fixtures__/calendar-invite.contract.json`: "Keep
    byte-identical in both repos", with a matching spec in `bidchex-backend/src/common/ics/`.
  - `bidchex-independent-lambdas/packages/documents-export/src/__fixtures__/documents-export-contract.json`: a copy of
    the backend job DTO and failure codes; the backend keeps the same file in
    `src/organization-documents-export/__fixtures__/` and checks it in `documents-export-contract.spec.ts`.
- Wrap the body in the real envelope: an SQS record has `messageId`, `receiptHandle`, `body` (a string),
  `attributes.ApproximateReceiveCount`; an EventBridge event has `detail-type` and `detail`. Type them with
  `@types/aws-lambda` (`SQSEvent`, `SQSRecord`, `APIGatewayRequestAuthorizerEvent`).
- Cross-repo contract rules (one schema, both sides validate): `contracts.md`, section "Recommended lightweight
  approach", item 4.

## 4. AWS SDK at the client

- `aws-sdk-client-mock` 4.1 (with `aws-sdk-client-mock-jest` matchers) is installed in `bidchex-backend` and in
  `bidchex-unifi-connector/provisioner/lambdas/*`. The other Lambda repos mock with
  `jest.mock('@aws-sdk/client-...')`, which replaces the whole module and lets a wrong command type or input pass.
  Proposing `aws-sdk-client-mock` there is an owner decision.
- Usage (Context7, `/m-radzikowski/aws-sdk-client-mock`): `const sqs = mockClient(SQSClient)`; `sqs.reset()` in
  `beforeEach`; `sqs.on(SendMessageCommand).resolves({ MessageId: 'm-1' })` or `.rejects(new Error(...))`; assert with
  `expect(sqs).toHaveReceivedCommandWith(SendMessageCommand, { QueueUrl, MessageBody: expect.stringContaining(...) })`
  and `toHaveReceivedCommandTimes(...)` after `import 'aws-sdk-client-mock-jest'`.
  https://github.com/m-radzikowski/aws-sdk-client-mock
- What a client mock cannot catch: IAM and KMS key policies, service-side validation and limits, SDK middleware
  (retries, signing). Those belong to a deploy smoke test, not to the handler test.

## 5. Idempotency: two deliveries

SQS standard queues deliver "at least once", and "more than one copy of a message might be delivered", out of order
(https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues.html). The workspace
invariant says SQS and webhook handlers are idempotent, and no check covers it. A handler test that delivers once
proves nothing about it.

Required cases per SQS consumer:
1. The same record delivered twice (same `messageId`, `ApproximateReceiveCount` 1 then 2): one effect, one outgoing
   call.
2. The same business key in two records with different `messageId`s (a producer retry or a re-drive): one effect.
3. Two records in one batch, one failing: the handler returns `{ batchItemFailures: [{ itemIdentifier: <failed
   messageId> }] }` and the other record's effect happens once. Partial batch responses are used by
   `notification-processor`, the email-ingestion SQS consumers (`classifier`, `processor`, `worker`,
   `gmail-watch-renew-worker`, `reply-suggestions`, `email-attachment-categorizer`,
   `vendor-payment-verification-worker`), several independent Lambdas
   (`documents-export`, `package-ocr`, the meetings minutes Lambdas) and the scheduled `translation-worker`. They take
   effect only when the event source mapping enables `ReportBatchItemFailures` (in `bidchex-tofu`, layer
   `50-serverless`).
4. A failure after the dedupe key was claimed: the key is released, so the redelivery is processed (one effect in
   the end, not zero).

The dedupe store must keep state across the two deliveries in the test. A stub that always answers "new" or always
"duplicate" makes case 1 vacuous. Use an in-memory fake that honours the same contract as the real store (for Redis
`SET NX` with a TTL), and run that fake and the real store through one shared contract test where a real store is
available. Example to follow: `bidchex-notification-processor/.../src/utils/event-dedupe.ts` (claim with `SET NX`
and an in-flight TTL below the 300 s visibility timeout, confirm on success, release on failure) and its spec.

```ts
// packages/<name>/src/index.idempotency.spec.ts  (illustration)
import 'aws-sdk-client-mock-jest';
import { mockClient } from 'aws-sdk-client-mock';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { SQSEvent } from 'aws-lambda';
import { handler } from './index';
import { InMemoryDedupeStore } from '../test/in-memory-dedupe-store'; // same contract as the Redis store
import fixture from './__fixtures__/task-assigned.event.json';        // validated against the producer schema

const sqs = mockClient(SQSClient);
const record = (messageId: string, receiveCount = '1') => ({
  ...fixture.Records[0], messageId, attributes: { ...fixture.Records[0].attributes, ApproximateReceiveCount: receiveCount },
});

beforeEach(() => { sqs.reset(); sqs.on(SendMessageCommand).resolves({ MessageId: 'out-1' }); InMemoryDedupeStore.reset(); });

it('sends one notification when the same message is delivered twice', async () => {
  const first = await handler({ Records: [record('m-1')] } as SQSEvent);
  const second = await handler({ Records: [record('m-1', '2')] } as SQSEvent);
  expect(first).toEqual({ batchItemFailures: [] });
  expect(second).toEqual({ batchItemFailures: [] });
  expect(sqs).toHaveReceivedCommandTimes(SendMessageCommand, 1);
});
// Mutation check: skip the dedupe claim, and this test fails on the call count.
```

## 6. The authorizer: an allow/deny matrix

`bidchex-auth-lambdas/authorizer` (Cognito JWT through JWKS, impersonation JWT through KMS `VerifyMac`) already
follows this shape in `src/index.spec.ts`; keep it when adding a case:

- **Allow**, scoped to the requested `methodArn` (assert the policy `Resource`, not only the `Effect`), for each
  accepted token kind (Cognito id token, access token, impersonation JWT, mobile audience, audience override).
- **Deny** for each permanent failure, each with its reason and exactly one invalid-token metric: missing or
  non-Bearer header, malformed token, expired, wrong audience, wrong issuer, bad signature, unsupported `token_use`.
- **Transient failure** (JWKS or KMS unreachable): the handler throws, API Gateway answers a retryable 5xx, never a
  Deny.
- **Unexpected error**: thrown as is, never turned into a Deny.
- **Pairing:** every Deny row has an Allow row that differs in the one property under test (same token, one claim
  changed). A Deny without its Allow passes even when the authorizer denies everything.
- The authorizer has no database; a test that needs one is testing something else.

## 7. Pitfalls

- **voice-live runs compiled tests.** `npm test` runs `dist/**/*.spec.js`. Editing `src/` without `npm run build`
  tests the old code; a deleted spec keeps running from `dist/` until a clean build. Always `npm run build && npm
  test`. `break-probe` on voice-live `.ts` gives false survivors unless every mutant is rebuilt before the run
  (a `--runner cmd` that runs `npm run build` and then `node --test`), so do not probe it otherwise.
- **Dead test configs.** `bidchex-bid-lambdas` has `test:integration` pointing at `tests/integration`, which does not
  exist; `bidchex-qbwc-soap` has `test:e2e` pointing at `test/jest-e2e.json`, which does not exist. Neither runs
  anything; do not cite them as coverage.
- **Two Jest versions in one repo.** In bid and email-ingestion, a package in the legacy set runs only in the Jest 29
  process; a root `npx jest <file>` for it fails or skips. Run it from the package folder.
- **SQL in a Lambda without a database test.** The 2026-06-10 SQL syntax regression shipped from
  `bidchex-email-ingestion-lambdas` with every mocked test green (ai-memory
  `gotchas/bidchex-mailbox-ingest-references-sql-syntax-regression-2026-06-10.md`). No Lambda repo runs tests against a
  real Postgres today. For a Lambda that writes SQL, the honest test runs the query against the task workspace's
  database (`SKILL.md`, "Which database a test may use"); setting that up in a Lambda repo is an owner decision, so
  until then record the SQL path as `PROOF_PENDING` and say so in the report.

## 8. Proving the test bites

Use `break-probe` on the handler line that implements the behavior (the dedupe claim, the `batchItemFailures` push,
the audience check). In a multi-package repo, point `--root` at the package folder and use that package's own Jest
config. A handler test with faked clients is a unit config, so the normal `break-probe` rules apply. voice-live: see
section 7.
