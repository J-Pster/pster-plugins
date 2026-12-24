# Mobile: React Native / Expo screen tests

> Code skeletons are illustrations with placeholder names. Compile them in the target repo before relying on them.
> "Installed" versions were read from the repo on 2026-12-12; check any other version with Context7. Adding a
> dependency is an owner decision.

## 1. React Native (mobile)

### 1.1 Tooling facts

- RNTL v13 docs: query priority `getByRole`, `getByLabelText`, `getByPlaceholderText`, `getByText`,
  `getByDisplayValue`, then `getByTestId` as last resort; use `findBy*`, not `waitFor` + `getBy*`; `queryBy*` only for
  absence; prefer `screen`; built-in matchers (`toBeOnTheScreen`, `toBeDisabled`, `toHaveTextContent`).
  https://oss.callstack.com/react-native-testing-library/13.x/docs/guides/common-mistakes ;
  https://oss.callstack.com/react-native-testing-library/13.x/docs/guides/llm-guidelines
- `userEvent.setup()` then `await user.press/type/clear/paste/scrollTo`; it reproduces the RN event sequence
  (pressIn/pressOut/press) on host elements, whereas `fireEvent` just invokes a prop and walks up to composites even
  when disabled; prefer userEvent where it supports the interaction; `press` takes at least 130 ms (use fake timers).
  https://oss.callstack.com/react-native-testing-library/13.x/docs/api/events/user-event
- RNTL v14 exists for React 19+ with async APIs; v13 targets React 18+ with sync render.
  https://github.com/callstack/react-native-testing-library/blob/main/skills/react-native-testing/SKILL.md
  BidChex mobile is React Native 0.81.5, Expo 54, React 19.1.0 on RNTL ^13 (installed), so a v14 move is an open
  question for the owner.
- MSW: for RN *component tests* use the regular Node integration (`setupServer` from `msw/node`) under Jest; the new
  `@msw/react-native` package (replacing the removed `msw/native`) is for running mocks inside the app (dev/e2e).
  https://mswjs.io/guides/integrations/react-native . Under the RN Jest preset you may need fetch/TextEncoder/streams
  polyfills and `transformIgnorePatterns` for msw's ESM deps.
  https://warrendeleon.com/blog/setting-up-msw-v2-in-react-native/ (written for the plain RN preset; msw is not
  installed in `bidchex-mobile`, so confirm the jest-expo setup when the owner adds it).
- BidChex (2026-12-12): 901 `*.test.ts(x)` files; 233 use `fireEvent`, **0 use `userEvent`**; no msw.

### 1.2 Mock native modules only at the boundary

- Mock the native module (camera, secure store, notifications, biometrics) at its JS module boundary, in one shared
  `jest.setup` place; never mock your own hooks/services/screens in a screen test. Fake the network with msw, not by
  mocking `fetch` or your API client. (Testing Library guiding principle,
  https://github.com/callstack/react-native-testing-library/blob/main/README-v13.md , and Dodds above.)

#### Skeleton E: RNTL screen test with msw

```tsx
// src/features/dues/pay-dues.screen.test.tsx
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { render, screen, userEvent } from '@testing-library/react-native';
import { PayDuesScreen } from './pay-dues.screen';
import { TestProviders } from '../../test-utils/test-providers';   // real QueryClient (retry:false), real navigation container
import { duesDto } from '../../test-utils/factories';             // validated against backend OpenAPI

const API = 'https://api.test.bidchex.local';
let lastPayBody: unknown;
const server = setupServer(
  http.get(`${API}/me/dues`, () => HttpResponse.json([duesDto({ id: 'd1', amountCents: 15000, unit: '12B' })])),
  http.post(`${API}/dues/d1/pay`, async ({ request }) => {
    lastPayBody = await request.json();
    return HttpResponse.json({ status: 'PROCESSING' }, { status: 202 });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));   // un-mocked call = failure
afterEach(() => { server.resetHandlers(); lastPayBody = undefined; });
afterAll(() => server.close());

test('resident pays open dues by card and sees processing state', async () => {
  const user = userEvent.setup();
  render(<TestProviders apiBaseUrl={API}><PayDuesScreen /></TestProviders>);

  expect(await screen.findByText('$150.00')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Pay $150.00' }));

  expect(await screen.findByText(/processing/i)).toBeOnTheScreen();
  expect(lastPayBody).toEqual({ rail: 'CARD' });                    // the request is the contract
  expect(screen.queryByText(/add your bank details/i)).not.toBeOnTheScreen(); // NACHA modal must never appear here
});

test('shows the no-rail message when the association has no Stripe Connect', async () => {
  server.use(http.get(`${API}/me/dues`, () =>
    HttpResponse.json([duesDto({ id: 'd1', cardPaymentsAvailable: false })])));
  render(<TestProviders apiBaseUrl={API}><PayDuesScreen /></TestProviders>);
  expect(await screen.findByText(/online payment is not available/i)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /pay/i })).not.toBeOnTheScreen();
});
```

---

