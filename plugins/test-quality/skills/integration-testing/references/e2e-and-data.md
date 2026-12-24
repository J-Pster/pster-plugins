# End-to-end scope, test data and determinism

> Code skeletons are illustrations with placeholder names. Compile them in the target repo before relying on them.
> "Installed" versions were read from the repo on 2026-12-12; check any other version with Context7. Adding a
> dependency is an owner decision.

## 1. E2E: what belongs there, and keeping it thin

- Playwright best practices: test user-visible behavior; isolate tests (own storage/cookies/data); "avoid testing
  third-party dependencies ... use the Playwright Network API" (`page.route`); prefer `getByRole` locators; web-first
  assertions (`await expect(locator).toBeVisible()`), never `expect(await x.isVisible())`; reuse sign-in via a setup
  project / storage state. https://playwright.dev/docs/best-practices ; https://playwright.dev/docs/locators ;
  isolation via BrowserContext: https://playwright.dev/docs/writing-tests
- Fowler: with narrow integration + contract tests, broad e2e becomes "a final smoke test with a very limited range of
  paths". https://www.martinfowler.com/bliki/IntegrationTest.html
- Belongs in e2e: login plus one money path per rail (homeowner card dues, vendor ACH payout initiation, platform
  subscription), cross-app flows (web action visible on mobile), deploy smoke. Does not belong: validation matrices,
  permission matrices, error-state permutations (those are backend supertest and component tests).
- BidChex: the frontend has both Cypress (15.9.0 installed) and Playwright (1.57.0 installed; sanity and budget
  configs). Mobile has no e2e tool. Consolidation is an owner question.

---

## 2. Test data and determinism

- Builders/factories with overrides keep each test's relevant data visible; avoid shared fixture files (one fixture
  edit breaks unrelated tests).
  https://blog.oneenv.io/articles/nestjs-testing-strategy-unit-integration-and-e2e-on-real-databases
- **Mystery Guest**: the cause-effect between fixture and assertion is hidden outside the test (file, DB row by literal
  key, implicit setup); fix with Fresh Fixture + intent-revealing creation methods. Meszaros: "When it is not important
  for something to be seen in the test method, it is important that it not be seen in the test method!" Object Mother
  = creation methods on a test helper. http://xunitpatterns.com/Obscure%20Test.html ;
  http://xunitpatterns.com/Fresh%20Fixture%20Management.html
- fishery (thoughtbot): `Factory.define<T, Transient>(({ sequence, params, transientParams, onCreate }) => ...)`,
  `build`/`buildList`/`create` (async via `onCreate`, e.g. repository save), `.params()` to derive variants
  (`adminFactory = userFactory.params({ admin: true })`), typed overrides. https://github.com/thoughtbot/fishery
  Builder beats Object Mother when variants multiply: the mother grows a method per combination; a factory composes.
- Faker: `faker.seed(n)` for reproducibility; relative dates (`past/future/recent/soon`) also need
  `faker.setDefaultRefDate(...)`; values can change across Faker upgrades for the same seed (never snapshot faker
  output). https://fakerjs.dev/guide/usage . Seed + `rewindSequence()` per test:
  https://generate-data.com/blog/javascript-test-data-generator
- Rules: never assert on generated IDs or sequence values (sequences aren't rolled back); generate unique emails/keys
  per test; random data only in fields the test doesn't assert on.
- Time: inject a `Clock` provider in Nest rather than `jest.useFakeTimers()` around DB code (fake timers don't move
  Postgres `now()`); in Angular/Vitest use `vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync` + `whenStable`
  (https://angular.dev/guide/testing/migrating-to-vitest); in RNTL pass `advanceTimers` to `userEvent.setup` when using
  fake timers (https://oss.callstack.com/react-native-testing-library/13.x/docs/api/events/user-event). Stripe signature
  timestamps must come from the same clock the verifier uses.

---

