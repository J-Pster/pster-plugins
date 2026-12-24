# Web: Angular integration-style tests

> Code skeletons are illustrations with placeholder names. Compile them in the target repo before relying on them.
> "Installed" versions were read from the repo on 2026-12-12; check any other version with Context7. Adding a
> dependency is an owner decision.

## 1. Angular (web) integration-style tests

### 1.1 State of the toolchain (Angular 20 to 22)

- Angular 20 added an **experimental** `@angular/build:unit-test` builder with `runner: "vitest"` (caveats at launch:
  jsdom only, no custom Vitest config, no watch). https://github.com/angular/angular-cli/pull/30130 ;
  https://blog.ninja-squad.com/2025/05/28/what-is-new-angular-20.0/
- Angular 21: Vitest is the default for new projects; migrating from Karma is "experimental"; a `refactor-jasmine-vitest`
  schematic exists. https://angular.dev/guide/testing/migrating-to-vitest ; https://angular.dev/guide/testing
- Zoneless + Vitest: `fakeAsync`/`tick` need zone.js; with Vitest use native `async` + `vi.useFakeTimers()` +
  `await fixture.whenStable()`; Angular recommends converting off `fakeAsync`; `zone.js/plugins/vitest-patch` exists as
  a bridge. https://github.com/angular/angular/issues/66029 ; https://angular.dev/guide/testing/migrating-to-vitest
- BidChex frontend is **already** on `@angular/build:unit-test` with `runner: vitest` (Angular 20.3, Vitest
  3.2.7, 750 specs; a second phase runs layout/CSS specs in real Chromium through the Playwright provider; random order
  via `VITEST_SEED`). Sources: `bidchex-frontend/scripts/run-unit-tests.mjs`, `angular.json`. 103 specs use
  `HttpTestingController`, 0 use CDK harnesses, 0 use `fakeAsync` (2026-12-12).

### 1.2 Testing through the DOM, faking only HTTP

- `provideHttpClient(...)` **before** `provideHttpClientTesting()`; `expectOne` matches the full URL incl. query;
  `verify()` in `afterEach` fails on unexpected requests (and on unmatched cancelled ones unless `ignoreCancelled`).
  https://angular.dev/guide/http/testing ; https://angular.dev/api/common/http/testing/HttpTestingController
- Angular's own guidance: "When testing a component, only the service's public API should matter ... mock responses
  at the HTTP level with the HttpTestingController." https://angular.dev/guide/testing/components-scenarios
  So: don't mock the service in a component test; render the component with the real service and fake HTTP. That
  covers URL building, interceptors (auth header, tenant header), error mapping and template binding at once.
- Angular Testing Library: `render(Component, { inputs | bindings, providers })`, user-centric queries.
  Compatibility (ATL README, via Context7): **ATL 18.x for Angular 20**; ATL 19.x requires Angular 21+. Not installed
  in BidChex; adding it is an owner decision.
  https://www.npmjs.com/package/@testing-library/angular ; API: https://testing-library.com/docs/angular-testing-library/api/
  Gotcha: don't list `HttpTestingController` in `providers` (double instance).
  https://github.com/testing-library/angular-testing-library/issues/181
- CDK component harnesses: `TestbedHarnessEnvironment.loader(fixture)` / `documentRootLoader` for overlays; good for
  Material/CDK widgets whose DOM you don't own. https://angular.dev/guide/testing/using-component-harnesses

#### Skeleton D: Angular component test through the DOM with HttpTestingController (Angular 20, Vitest)

```ts
// src/app/features/dues/dues-list.component.spec.ts
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { render, screen } from '@testing-library/angular';      // ATL 18.x on Angular 20
import userEvent from '@testing-library/user-event';
import { DuesListComponent } from './dues-list.component';
import { authInterceptor } from '../../core/auth.interceptor';  // REAL interceptor
import { duesDto } from '../../testing/factories';              // fixtures validated against OpenAPI (contracts.md)

describe('DuesListComponent', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify()); // no unexpected calls

  async function setup() {
    await render(DuesListComponent, {
      inputs: { organizationId: 'org-1' },
      providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
    });
    return TestBed.inject(HttpTestingController);
  }

  it('loads the org dues and shows them as rows', async () => {
    const http = await setup();
    const req = http.expectOne({ method: 'GET', url: '/api/organizations/org-1/dues?status=OPEN' });
    expect(req.request.headers.has('Authorization')).toBe(true);  // interceptor is wired
    req.flush([duesDto({ unit: '12B', amountCents: 15000 })]);

    expect(await screen.findByRole('row', { name: /12B/ })).toBeTruthy();
    expect(screen.getByText('$150.00')).toBeTruthy();             // currency pipe on real data
  });

  it('shows an error state when the API fails', async () => {
    const http = await setup();
    http.expectOne('/api/organizations/org-1/dues?status=OPEN')
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not load dues/i);
  });

  it('sends the payment rail the backend accepts', async () => {
    const http = await setup();
    http.expectOne('/api/organizations/org-1/dues?status=OPEN').flush([duesDto({ id: 'd1' })]);
    await userEvent.click(await screen.findByRole('button', { name: /pay/i }));
    const post = http.expectOne({ method: 'POST', url: '/api/dues/d1/pay' });
    expect(post.request.body).toEqual({ rail: 'CARD' });         // homeowner-to-HOA must never be NACHA
    post.flush({ status: 'PROCESSING' });
    expect(await screen.findByText(/processing/i)).toBeTruthy();
  });
});
```

Anti-patterns to flag in Angular tests: `fixture.componentInstance.someMethod()` then asserting on component fields
(implementation details); mocking the component's own service with `vi.fn()` and asserting it was called;
`NO_ERRORS_SCHEMA` (hides missing imports); `expectOne` without `verify()`; whole-DOM snapshots.

---

