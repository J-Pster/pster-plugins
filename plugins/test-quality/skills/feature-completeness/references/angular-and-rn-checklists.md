# Angular and React Native: what the inventory finds, and what you check by hand

The frontend modes are light. They read one feature folder syntactically and list the behaviors a component or
screen test must cover. They do not know the backend contract, the design system or the device. Use the extracted
items as the start of the list and walk the manual checklist for the rest.

The frontend never replaces the backend matrix. A hidden button is a convenience; the authorization rows of the
route (`SKILL.md`, "Authorization matrix") are still required at HTTP level.

Run: `node behavior-inventory.mjs --repo <frontend or mobile repo> --module src/app/features/<feature>` (Angular) or
`--module src/features/<feature>` (React Native). `--stack angular|rn` forces the mode when detection guesses wrong.

## Angular: extracted items

| Kind | Source | Minimum tests |
|---|---|---|
| `ng-guard` | `canActivate`, `canMatch`, `canActivateChild` in route objects; `data` with a permission or role | Allowed user reaches the route; refused user is redirected (pair; auth and permission guards tier 0, other guards tier 2, per `test-protection-map/references/tiers.md`) |
| `ng-form` | `Validators.required/min/max/minLength/maxLength/pattern/email`, custom validator functions | Boundary or invalid value shows the error on that control; valid value clears it |
| `ng-form` `submit-blocked-while-invalid` | any component with a reactive form | Invalid form cannot submit; no request is sent |
| `ng-http` | `HttpClient.get/post/put/patch/delete` in a service | Request method, URL and body asserted with `HttpTestingController`; a 4xx or 5xx maps to the user-visible error |
| `ng-io` | signal `input()` / `output()` | Each input partition renders correctly; each output emits with its payload |
| `ng-template` | `@if`, `@for` (with `@empty`), `@switch`/`@case`/`@default`, `*ngIf`, permission calls in the template | Rendered when true and absent when false; zero, one and many items; one test per case and the default; permission pair (shown with, hidden without) |

### Angular: check by hand

- Loading, error and empty states for every request the screen makes, including the retry action.
- The submit button is disabled (or the submit is ignored) during the request; a double click sends one request.
- Server validation errors (400 with field errors) land on the right control, not only in a toast.
- Unsaved changes: leaving the page with a dirty form asks, or the decision not to ask is written down.
- Route parameters: an id that does not exist or belongs to another tenant shows the not-found state, not a crash.
- Money and dates: amounts are shown in cents-correct currency format; dates in the association's time zone.
- Accessibility the tests can see: each control has a label, errors are announced (`aria-describedby`), focus moves
  to the first error on submit.
- Styles come from `DESIGN.md` tokens (radius 4px, colors, spacing, shadows); checked in the browser, not in a unit
  test.

## React Native: extracted items

| Kind | Source | Minimum tests |
|---|---|---|
| `rn-state` | early returns and JSX conditionals on loading, error, empty; `ListEmptyComponent`; error toasts and alerts | One test per state: loading, error with retry, empty, data |
| `rn-branch` | compound or permission conditions in a screen | MC/DC rows; permission conditions are tier 0 pairs |
| `rn-input` | `maxLength` on inputs | Type the bound and one past it; the backend bound matches |
| `rn-schema` | zod `.min()`, `.max()`, `.length()` | Value at the bound accepted, one past it rejected |
| `rn-nav` | `navigate`, `push`, `replace` with params; `useLocalSearchParams`, `useRoute` | Navigation target and params asserted; a missing or invalid param shows an error state |
| `rn-http` | API client calls | Payload asserted; 4xx and 5xx map to user-visible feedback |
| `rn-native-permission` | `request*PermissionsAsync` | Granted, denied and blocked (settings link) each handled |

### React Native: check by hand

- Offline and slow network: the screen shows a state and the action can be retried; nothing is sent twice.
- App backgrounded during a request, then resumed: no duplicate submit, no stale screen.
- Pull to refresh and pagination: the end of the list, an empty page and a failed page.
- Session expiry mid-flow: the user is sent to sign in and returns to the same place, or the decision is written down.
- Keyboard: the submit button stays reachable; the form scrolls to the first error.
- Platform differences that change behavior (iOS and Android permission dialogs, back button on Android).
- Deep links: each link with valid params, missing params and an id of another tenant.
- Styles: `bidchex-rn/*` lint rules cover radius, color and spacing; `DESIGN.md` is binding.

## Mapping frontend items

`map-tests.mjs` matches a frontend item to a spec that uses the component or service as its subject (the spec
named after the file, or one that renders or injects it) and whose title or body names the item's control, state,
route or permission. Frontend candidates are weaker than backend ones: always open the test, and tag only when the
test asserts what the user sees (text, role, disabled state, navigation call), not a component field.
