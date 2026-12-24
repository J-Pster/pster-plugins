# Contract tests across repos (backend, web, mobile, Lambdas)

Evidence and a lightweight approach. Tool choices are owner decisions; check versions with Context7 before adding anything.

## Evidence

- **Controlled seeding (Schwarz, Quast, Riehle, STVR 2025)**: systematic literature review plus 3-month action research
  with Pact on a microservice system. Writing the CDC tests found 4 pre-existing integration issues (2 value-range
  disagreements, 2 optional-vs-mandatory disagreements). Seeding: 41 of 53 integration defects caught (77%); 11 of 12
  misses were value-range changes, because CDC "only spot-checks single values". Iteration 8's rule: "Optional
  attributes must be at least once present and once missing." https://onlinelibrary.wiley.com/doi/full/10.1002/stvr.70006
  The earlier thesis on the same system: CDC caught 41/53 versus the E2E test's 4/12 reachable.
  https://oss.cs.fau.de/wp-content/uploads/2022/01/quast_2022.pdf
- **Limits (LUT thesis 2025)**: Pact verification ran in 55 s but caught 3 of 30 injected bugs, all response-shape
  defects; logic, state and multi-endpoint bugs passed. https://lutpub.lut.fi/handle/10024/170774
- **Operations (Aalto thesis)**: 0 unexplained Pact failures vs 11 flaky E2E failures in a month; costs: steep learning
  curve, broker misconfiguration blocked an unrelated pipeline, over-strict assertions fixed with matchers.
  https://aaltodoc.aalto.fi/server/api/core/bitstreams/e035e9e7-b7a8-43c2-8c37-8020ae36dfee/content
- **Pact's own guidance**: best when one organization controls both sides and the provider can control its data; not
  for public APIs, pass-through BFFs, or "as a general purpose mocking or stubbing tool for browser driven tests".
  https://docs.pact.io/getting_started/what_is_pact_good_for ; concept: https://martinfowler.com/articles/consumerDrivenContracts.html

Reading: contract tests reliably catch **shape drift** (renamed/removed fields, optionality, status codes, headers,
paths) cheaply and without flakiness. They don't catch logic. That is exactly the BidChex risk where web and mobile
mock API modules wholesale (for example 166 `mockResolvedValue` calls in 56 frontend specs; msw in neither repo), so
client tests pass against shapes the backend never sends.

## Recommended lightweight approach for BidChex

BidChex (2026-12-12): `bidchex-backend/package.json` has `@nestjs/swagger ^11.2.1`, `SwaggerModule` /
`DocumentBuilder` appear in `src/main.ts`; backend and mobile have `zod ^4.4`; frontend has neither msw nor an OpenAPI
client. NestJS OpenAPI docs: https://docs.nestjs.com/openapi/introduction

1. **One contract: provider-generated OpenAPI, committed.** A script builds the Nest app module (no listen) and writes
   `openapi.json`; CI fails if the committed file differs (unreviewed API change). Breaking-change gate with
   `oasdiff` (https://github.com/oasdiff/oasdiff) on PRs that change it.
2. **Keep the spec honest (provider side).** In backend e2e/http specs (supertest through the real guard chain, which
   already exist: 18 `*.http.spec.ts`), validate every real response body and status against the spec with ajv,
   including documented error statuses; an undocumented status fails. openapi-backend's test client does exactly this
   (`ResponseValidationError` on undocumented status or schema mismatch):
   https://openapistack.co/docs/openapi-backend/testing/contract/ . Without this step, Swagger decorators drift from
   the real DTOs and the contract lies.
3. **Make client fakes verified fakes (consumer side).** Generate types with openapi-typescript
   (https://openapi-ts.dev/); write web and mobile HTTP fakes with `openapi-msw`, whose handlers are "forced to match a
   specified status-code, content-type, and response-body schema" at compile time
   (https://github.com/christoph-fricke/openapi-msw). For fixtures that stay as plain objects, a shared
   `assertMatchesSpec(method, path, status, body)` ajv helper runs in a contract spec per API module. Angular's
   `HttpTestingController.flush(body)` fixtures go through the same helper.
4. **Lambdas ↔ backend: message contracts.** SQS/EventBridge payloads and service-to-service bodies get one schema file
   (zod or JSON Schema) in the producer repo, published as a versioned artifact or vendored copy; the producer test
   validates the message it emits, the consumer test parses fixtures *generated from* that schema plus one fixture
   captured from a real run. This is the "non-HTTP pact" Pact itself recommends for pass-through cases. Two vendored
   contract fixtures already follow this (`lambdas.md` section 3).
5. **Infra contract.** Public routes vs `bidchex-tofu` API Gateway `authorizationType: NONE` resources (workspace
   invariant with no check today) is a set-difference contract test: `@Public()` routes from the spec ⊆ tofu NONE
   resources.
6. **When Pact.** Only if a consumer needs something the provider spec cannot express (consumer-specific field usage
   for safe removal). Pact JS + `nestjs-pact` (`backend-nest.md` 3.7; not installed). Specmatic (OpenAPI as executable contract
   tests, https://github.com/specmatic/specmatic) and Prism proxy/validation mode
   (https://github.com/stoplightio/prism) are alternatives for running the spec against a live provider.

## Good vs bad contract tests

Good:
- Validates **real** provider output (supertest on the real app) against the shared schema, for success and each
  documented error status.
- Consumer fixtures are validated against the same schema, so a renamed field fails in the client repo the day the spec
  changes.
- Optional fields exercised both present and absent; enums and numeric ranges carry schema constraints (`enum`,
  `minimum`, `format`), since value-range drift is what CDC misses (Schwarz 2025).
- Asserts shape with matchers, values only where the consumer depends on them (Pact matchers `like`, `eachLike`;
  Aalto thesis fixed over-strict assertions this way).
- Fails on an undocumented status code or extra required field.

Bad (flag these in review):
- A "contract" test where the consumer checks its own hand-written mock without any schema (tautology).
- Schema with every field optional and `additionalProperties: true`: everything validates (vacuous contract).
- Fixture captured once from production and never re-validated (frozen drift).
- Contract test asserting exact business values (brittle, and that is the provider's functional test's job; Pact docs:
  "Functional testing of the provider - that is what the provider's own tests should do").
- Validating the spec against itself, or skipping validation for error responses.
- Contract checks only in one direction (consumer fixtures validated, provider responses never validated: the spec can
  be wrong).

---

