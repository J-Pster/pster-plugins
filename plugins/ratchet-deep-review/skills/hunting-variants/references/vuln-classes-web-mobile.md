# Vulnerability classes: Angular SPA, Expo React Native, cross-client logic

Each class has Find (greps and where to look), Confirm (how to prove or refute), Fix (the root-level change) and Test (the regression check). Treat every frozen baseline entry in these areas as a candidate until Confirm says otherwise. Client-side checks are never authorization: every finding here that touches roles, tenants or money also needs the server side checked.

## Contents
- Angular: trust bypass and DOM sinks; template injection and JIT; CSP and Trusted Types; token storage; open redirects; postMessage; client-side authz
- Expo React Native: storage; persisted state; deep links; WebView; OTA signing; certificate pinning; logs, crash reporters, screenshots, backups; MASVS map
- Cross-client business logic: money drift; swallowed errors; timers as waits; concurrent token refresh

---

## Angular

### A1. bypassSecurityTrust* and DOM sinks
**Find**
```
grep -rnE 'bypassSecurityTrust(Html|Script|Style|Url|ResourceUrl)|\[innerHTML\]|\[outerHTML\]|insertAdjacentHTML|\.innerHTML *=|\.outerHTML *=|document\.write|nativeElement|setProperty\(' src
```
Also grep template usages of any wrapper (`| safeHtml`, `| trust`), because the helper pipe is the usual variant.

**Confirm** Trace the argument to its source. Anything another user or tenant can author (names, notes, descriptions, email bodies, ticket text, API fields echoing them) makes it a true bug. A constant or an allowlisted scheme is harmless. A bypass used only because the sanitizer strips `style` or `data-` from static trusted content is a latent risk. "Our API returned it" is not trust in a multi-tenant product.

**Fix** Drop the bypass; Angular already sanitizes `[innerHTML]` and keeps safe markup. If rich HTML is a real requirement, sanitize at the source with a vetted library, then bypass in one small service as close to the value as possible. For URLs, parse with `new URL()`, allow only `https:`, `mailto:`, `tel:` and known hosts, and only then trust. Remove `ElementRef` DOM writes in favour of bindings.

**Test** A component spec that binds `<img src=x onerror=alert(1)><script>x</script>` and asserts the rendered DOM has no `onerror` and no script. For URL helpers, a table test that rejects `javascript:` and `data:`.

Pitfall: a bypass inside a shared pipe multiplies blast radius. If any bypass remains, the Trusted Types policy needs `angular#unsafe-bypass`, which weakens enforcement for the whole app.

### A2. Template injection and JIT
**Find** `grep -rnE "@angular/compiler|platformBrowserDynamic|new Function\(|eval\(|createComponent" src`, runtime-built `@Component({template: ...})`, and any endpoint that returns text containing `{{ }}` or `*ngIf` that is later compiled.

**Confirm** Check the production build is AOT (`aot: true`, no JIT polyfill). Store `{{constructor.constructor("alert(1)")()}}` in a user-controlled field and verify it shows as literal text everywhere, including server-rendered emails shown inside the app.

**Fix** Never concatenate user input into template source; use bindings or a data-driven dynamic form. Keep AOT only.

**Test** A spec that renders the payload above in each component that shows user text and asserts the literal string appears.

Pitfall: interpolation is safe. The risk is a string compiled as a template, so grep for compilers, not for braces.

### A3. CSP and Trusted Types actually served
**Find** Look at what the CDN or static host sends, not at a meta tag: `curl -sI https://<app-host> | grep -i content-security-policy`. Check the CloudFront response headers policy or equivalent in the infra repo.

**Confirm** The header exists, has no `unsafe-inline` or `unsafe-eval` for scripts, lists third parties (payments script, analytics) explicitly, and includes `require-trusted-types-for 'script'` with `trusted-types angular` (plus `angular#unsafe-bypass` only while bypass calls remain). `frame-ancestors`, `report-uri` and `sandbox` are ignored in a meta tag, so they must be headers.

**Fix** On static hosting a per-request nonce cannot be baked into a cached `index.html`. Use the build option `security.autoCsp` (hash based, scripts only, labelled preview at the time of writing) with a style policy in the header, or inject a nonce at the edge. Roll out Report-Only first, read reports, then enforce. Mirror the header in `ng serve` and test-runner config so dev matches prod.

**Test** A check in CI or smoke that fetches the deployed header and asserts required directives; a unit test that the nonce placeholder is not a literal constant.

Pitfall: a hard-coded static nonce gives no protection. Meta plus header both apply, so do not weaken one with the other.

### A4. Token storage ladder (Amplify and Cognito)
**Find** `grep -rnE "localStorage|sessionStorage|indexedDB" src`, then keys containing `token`, `jwt`, `idToken`, `CognitoIdentityServiceProvider`. Also `Amplify.configure`, `setKeyValueStorage`, `CookieStorage`, `defaultStorage`. In a logged-in browser, evaluate `Object.keys(localStorage)`.

**Confirm** Amplify v6 stores tokens in `localStorage` by default. `sessionStorage` is exactly as readable by injected script. A cookie written by JavaScript, including Amplify's cookie storage, cannot be `HttpOnly` and is readable through `document.cookie`; it only adds `Secure`, `SameSite` and subdomain sharing. So swapping to it does not fix XSS token theft. Even real `HttpOnly` cookies only stop exfiltration; injected script can still send authenticated requests.

**Fix** Climb the ladder as far as the data sensitivity needs:
1. Remove XSS sinks, serve strict CSP and Trusted Types (A1 to A3).
2. Short access and ID token lifetimes; refresh-token rotation and revocation enabled in the user pool (the update API replaces the whole client config, so describe first and resend every field; rotation disables the plain refresh-token auth flow).
3. In-memory token storage via a custom key-value store, accepting re-login on reload.
4. A backend-for-frontend that does the code plus PKCE exchange and sets `Set-Cookie: HttpOnly; Secure; SameSite`.
Make each frozen entry an explicit decision: migrate, or record the accepted residual risk with the CSP status next to it. Never log or put tokens in URLs.

**Test** After login, assert no token-like key exists in `localStorage` or `sessionStorage` (when migrated). Separately assert the CSP header (A3). Role or permission data cached in storage must never be read back as an authorization decision: storage can be written by XSS.

Pitfall: do not describe cookie storage as HttpOnly in a report; a reviewer will reject it.

### A5. Open redirects
**Find**
```
grep -rnE 'window\.location|location\.(href|assign|replace)|window\.open|navigateByUrl|returnUrl|redirect|next=|continue=|state\.url' src
```
Sources: query params, hash, `document.referrer`, message data, API fields.

**Confirm** Open `/login?returnUrl=https://evil.example`, `//evil.example`, `/\evil.example`, `https:evil.example` and `javascript:alert(1)`, log in, and see where you land. `router.navigateByUrl` with an absolute URL stays inside the app, but assigning a param to `location.href` is a real open redirect and, with a `javascript:` scheme, DOM XSS.

**Fix** One shared helper, used by every sink:
```ts
export function safeRedirect(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback;
  let u: URL;
  try { u = new URL(raw, location.origin); } catch { return fallback; }
  if (u.origin !== location.origin || u.username || u.password) return fallback;
  return u.pathname + u.search + u.hash;
}
```
External targets need an exact host allowlist over `https:`. Register OAuth redirect and logout URIs as exact matches in the identity provider, with no wildcards.

**Test** A table test with `//evil.com`, `/\evil.com`, `https:evil.com`, `javascript:...`, `data:...`, an empty string, an array, and one valid path.

Pitfall: `startsWith('/')` is not enough; `//host` and backslash forms pass it.

### A6. postMessage origin checks
**Find** `grep -rnE "addEventListener\(['\"]message|window:message|\.postMessage\(" src`.

**Confirm** For each listener: exact `event.origin === 'https://exact.host'` (not `indexOf`, `startsWith`, `endsWith` or an unanchored regex; not `null`), an `event.source` check when a specific frame is expected, schema validation of `event.data`, and no flow into `innerHTML`, `eval`, location or a trust bypass. For senders, `targetOrigin` is explicit, never `*`, when the payload has tokens or PII. Prove suffix bugs by posting from a lookalike host such as `https://app.example.com.attacker.net`.

**Fix** One typed handler utility taking an origin allowlist from environment config, doing the origin, source and schema steps once.

**Test** Dispatch `MessageEvent`s with a wrong origin, a suffix lookalike, a prefix lookalike and `'null'`, and assert the callback is not invoked.

Pitfall: a sandboxed iframe reports origin `'null'`.

### A7. Client-side authorization is UX only
**Find** `grep -rnE "role *(===|==|!==|includes)|\.roles?\b.*(includes|some)|isAdmin|canActivate" src`.

**Confirm** For each client gate, call the API directly with a low-privilege token and with a token from another tenant; expect 403 or 404. Roles decoded from an unverified token or kept in storage are tamperable.

**Fix** Gate the UI from permission flags the server returns per action name; the backend stays the authority.

**Test** A role-matrix e2e on the API, not on the UI.

---

## Expo React Native

### M1. AsyncStorage versus SecureStore
**Find** `grep -rnE "AsyncStorage|MMKV|expo-sqlite|SecureStore|react-native-keychain|documentDirectory|cacheDirectory" src`. Inspect what keys and values are written.

**Confirm** AsyncStorage is plain, unencrypted storage. On a debug build, read the app's storage with `adb shell run-as <package>`, or open the simulator container on iOS. Amplify on React Native uses async storage unless you replace it.

**Fix** Tokens, PINs, bank data and other secrets go in SecureStore (Keychain or Keystore). Mind the value size ceiling, split large values, and set an accessibility class such as when-unlocked-this-device-only. Use a custom key-value adapter so the auth library writes there (pattern in fix-patterns.md). Keep only harmless preferences in AsyncStorage. The iOS Keychain survives uninstall, so clear it on first run after install.

**Test** A unit test that the adapter writes through SecureStore and never AsyncStorage; a manual check on a debug build that no token string appears in app storage.

Pitfall: encrypting AsyncStorage values with a key shipped in the bundle is not protection. Biometric-bound items vanish when enrollment changes, so design a re-auth path. Some auth-gated options do not work in Expo Go.

### M2. Persisted state leaks
**Find** `persist`, `redux-persist`, `zustand/middleware`, `createJSONStorage`, `whitelist`, `blacklist`.

**Confirm** Dump the persisted blob after login and search for tokens, user records, bank fields. A persisted whole-store tree is the classic accidental leak, and it also keeps a previous user's data after logout.

**Fix** Persist an explicit allowlist of non-sensitive keys, run purge on logout and on tenant switch, and keep secrets outside the persisted store.

**Test** After login and logout in a test, the persisted blob contains no token and no previous user id.

### M3. Deep links
**Find** `scheme`, `associatedDomains`, `intentFilters`, `autoVerify` in app config; then literals: `grep -rnE "['\"][a-z][a-z0-9+.-]+://" src` (OAuth redirect, payment return URLs, email templates, backend-built links, Cognito callback and sign-out). Router params: `useLocalSearchParams`, `useGlobalSearchParams`, `redirectSystemPath`.

**Confirm**
- Any installed app can claim a custom scheme (Android shows a chooser; iOS is first come). If it carries an OAuth code, reset token or session data, it is an account-takeover candidate. PKCE does not help when the hostile app itself starts the flow.
- Verified links: `assetlinks.json` with package and signing certificate hash for every host, and the apple association file for every host; no redirects on those files. Without `autoVerify` an https link falls back to the chooser.
- Router params are attacker input: a link can open any route with any params. Check each screen that reads a param for ownership and for sensitive actions firing on open.
- Is the scheme written in more than one place? Several literals drift; one value in config must feed all.

**Fix** Prefer verified https links for anything sensitive and register them as the identity provider's redirect URIs. Keep the custom scheme only as a dev fallback. Links carry single-use, short-lived values, never long-lived secrets. Validate and type every route param. Use one exported constant derived from the config for the scheme. In `redirectSystemPath` (native intent), allowlist paths.

**Test** A test that parses each incoming URL through one validator, with a hostile table (unknown route, huge param, injected path segments). A lint or contract check that no scheme literal exists outside the config source.

Pitfall: the association file is read at install, so reinstall to test changes.

### M4. WebView hardening
**Find** `grep -rnE "react-native-webview|<WebView|injectedJavaScript|onMessage|originWhitelist|source=\{\{ *html|javaScriptEnabled|allowFileAccess|mixedContentMode" src`.

**Confirm** Per WebView: the source is a fixed https URL you own or static HTML, never a param or deep-link value; `originWhitelist` lists exact https origins, and `onShouldStartLoadWithRequest` enforces the host allowlist (the whitelist alone hands other URLs to the OS rather than blocking them, and the callback is skipped on first load on Android); JavaScript only if needed; file access flags off; no mixed content; `onMessage` does `JSON.parse` in try/catch, schema check, an action allowlist and an origin check on `nativeEvent.url`; no secrets injected into the page (every frame can read them).

**Fix** Narrow those settings, route messages through one typed handler that maps validated actions to native calls, hand the page a short-lived scoped value instead of a session token.

**Test** A unit test of the message handler with malformed JSON, an unknown action and a foreign origin.

Pitfall: user-authored HTML in `source={{html}}` with JavaScript on and a bridge is XSS with native reach.

### M5. OTA update code signing
**Find** In app config: `updates.url`, `codeSigningCertificate`, `codeSigningMetadata`, `runtimeVersion` policy, channel to branch mapping, CI that publishes updates.

**Confirm** Without code signing, trust rests on HTTPS and the update account's security. With it, the client verifies the signature against the embedded certificate, so even a compromised host cannot push code. Check who can publish to the production channel, whether tokens are least-privilege CI secrets, and whether the runtime version policy stops JS reaching an incompatible binary.

**Fix** Generate a signing key pair, keep the private key in a secret manager (never in the repo), commit only the certificate, configure the app, and publish with the key. Review or CI gate on publishing, an audit of who published, and a rollback procedure. Signing is a plan feature, so record the cost decision.

**Test** A release-config check that the certificate and metadata are present and that the runtime version is set.

Pitfall: signing stops outsiders, not a bad update from the key holder. OTA cannot fix native dependency flaws; those need a new binary and a forced-update gate.

### M6. Certificate pinning is a decision
The default answer is usually no. Guidance from the mobile testing guide says absence of pinning should not be reported as a vulnerability. Do not file it as a finding.

**Decide** Only for a high-value threat model where you control both ends. Failure mode is a global outage when a certificate rotates, which at multi-tenant scale hits every user, so it needs the owner's decision with the rotation plan and the cost. If chosen: pin public-key hashes, keep at least one backup pin, use the platform declarative config (Android network security config with an expiry, iOS pinned-domains key) over JS libraries that override TLS, pin only your own API host (not Stripe, Cognito or other third parties), and monitor pin-failure rate.

**Find (audit side)** `trust-all` managers, `NSAllowsArbitraryLoads`, `usesCleartextTraffic`, pinning libraries. Those are findings; missing pinning is not.

### M7. Logs, crash reporters, screenshots, backups
**Find** `console.(log|info|debug|warn|error)` near tokens, headers, request bodies, user objects, deep-link URLs. Crash reporter init: scrubbing hooks, default PII flag, HTTP breadcrumbs with query strings. Config: backup allowed flag, screenshot protection on payment and bank screens.

**Confirm** Run a release build, exercise login and payment, read the device log. Send a test crash and read the event. Error objects from HTTP clients carry the full request config including the Authorization header, so logging `error` leaks it. The reporter's scrub hook covers JS events, not native crashes.

**Fix** One logger that redacts known keys (authorization, token, password, pin, account, routing, card). Strip console calls from release builds (Metro keeps them by default). Scrub in the reporter's before-send and before-breadcrumb hooks, set user to an id only. Use the screen-capture prevention API on payment and bank screens (blanks the app switcher on Android; use the app-switcher protection call on iOS). Disable backup for app data that holds anything sensitive.

**Test** A unit test that the logger redacts a canary token inside a nested error object; a test that the reporter hook strips an Authorization header from a sample event.

### M8. MASVS v2 mapping for the mobile report
| Group | Where it shows up here |
|---|---|
| STORAGE | M1, M2, M7 (logs, backups, screenshots in recents) |
| CRYPTO | no hard-coded keys; keys come from KMS or a secret manager |
| AUTH | token lifecycle, biometric or step-up for money actions, A4 refresh rules |
| NETWORK | TLS only, M6 as a decision |
| PLATFORM | M3 deep links and exported components, M4 WebView, UI leakage |
| CODE | forced update path, dependency audit, M5, input validation of route params |
| RESILIENCE | root and tamper checks: usually low priority for a business app, never a vulnerability by absence |
| PRIVACY | what leaves the device in logs and analytics |
Record pass or fail with file and line per group. Check exported Android components in the built manifest, and cleartext and backup flags.

---

## Cross-client business logic

### C1. Money logic duplicated and drifting
**Find** In web and mobile, side by side: `grep -rnE '\* ?100|/ ?100|toFixed\(|parseFloat|Math\.(round|floor|ceil)|cents|Intl\.NumberFormat' src`; also rail selection (card, bank transfer, legacy file) and any availability gate.

**Confirm** Diff the two implementations: fee, late fee, partial payment, minimum and maximum, rounding point and mode, currency formatting, which rail is offered. Any difference is a true drift bug. Float traps: `Math.round(parseFloat(s) * 100)` (1.005 style errors), `toFixed` rounding the binary value, round-half-up differing for negatives and refunds, a fixed multiply by 100 ignoring zero-decimal currencies, numbers above 2^53, display math reused for submission. A homeowner-to-association flow offering the vendor bank-details rail is a wrong-rail bug.

**Fix** Server is the source of truth: it returns totals and fees as integer minor units plus a display string, and the client submits what it was shown without recomputing. Where a client must compute, both clients import one shared pure module (see fix-patterns.md, money module).

**Test** A contract test that feeds the same fixtures to the web and mobile code paths and the server and compares integers; a property test on the shared module.

Pitfall: a retried submit after a timeout double-charges unless the server dedupes on an idempotency key created once per logical attempt and kept across retries; also disable the control while in flight.

### C2. Swallowed errors hiding failed payments
**Find**
```
grep -rnE 'catch *(\([^)]*\))? *\{ *\}|\.catch\(\(\) *=> *\{\}\)|\.catch\(\(?_?\w*\)? *=> *(null|undefined|\[\]|false)\)|forEach\(async|catchError\(.*(EMPTY|of\()' src
```
and `subscribe(` with no error callback, and `try { fn() }` where `fn` returns a promise that is not awaited.

**Confirm** Ask: if this fails, does the user or system learn it, and is state left half applied (payment recorded but UI says success, or the reverse)? Payment, submit, auth and permission paths are true bugs. An async permission helper used in `if` without `await` is always truthy. Analytics-type best-effort code is fine if the callee logs its own failure.

**Fix** Await or return, surface an error state with a retry, use `Promise.all` or `allSettled` instead of `forEach(async)`, one error handler per mutation that maps to a user message.

**Test** Make the dependency reject and assert the UI shows an error, not success, and that no partial state remains.

### C3. Timers used to wait for server state
**Find** `grep -rnE 'setTimeout\(|setInterval\(|await new Promise\(r => setTimeout|sleep\(|delay\(' src` near navigation, payment confirmation, webhook results, focus fixes.

**Confirm** What condition is it really waiting for? A fixed delay for a server event (payment settled, webhook processed) is a race that passes on dev machines and fails on slow mobile links. A zero-delay timeout masking a lifecycle problem hides a bug. Check cleanup: timers not cleared on unmount cause updates after unmount and duplicate submits.

**Fix** Poll until a terminal state with backoff, a ceiling and a visible pending state, or use server push. Fix lifecycle issues with proper effects and refs. In Angular, clean up with `takeUntilDestroyed`.

**Test** Fake timers: server answers pending twice then paid; UI shows pending, then done, with no fixed wait.

### C4. Concurrent token refresh
**Find** Interceptors and fetch wrappers that call refresh on a 401: `grep -rnE "refresh|401|interceptor" src`.

**Confirm** Fire several parallel requests with an expired token. With rotating refresh tokens, parallel refreshes invalidate each other and log the user out.

**Fix** One shared in-flight promise per client; later callers await it and retry once with the new token.

**Test** Fire N parallel expired requests and assert exactly one refresh call.

---

## Sources
- https://angular.dev/best-practices/security
- https://angular.dev/api/platform-browser/DomSanitizer
- https://github.com/microsoft/eslint-plugin-sdl/blob/main/docs/rules/no-angular-bypass-sanitizer.md
- https://github.com/aws-amplify/amplify-js/issues/3436
- https://github.com/aws-amplify/amplify-js/issues/8147
- https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html
- https://portswigger.net/web-security/dom-based/controlling-the-web-message-source
- https://www.stackhawk.com/blog/angular-open-redirect-guide-examples-and-prevention/
- https://reactnative.dev/docs/security
- https://docs.expo.dev/versions/latest/sdk/securestore/
- https://docs.expo.dev/router/advanced/native-intent/
- https://docs.expo.dev/eas-update/code-signing/
- https://docs.expo.dev/versions/latest/sdk/screen-capture/
- https://mas.owasp.org/MASWE/MASVS-PLATFORM/MASWE-0029/
- https://auth0.com/docs/secure/security-guidance/measures-against-app-impersonation
- https://developer.android.com/privacy-and-security/risks/unsafe-use-of-deeplinks
- https://github.com/react-native-webview/react-native-webview/blob/HEAD/docs/Reference.md
- https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges
- https://cheatsheetseries.owasp.org/cheatsheets/Pinning_Cheat_Sheet.html
- https://mas.owasp.org/MASTG/0x04f-Testing-Network-Communication/
- https://github.com/OWASP/masvs/blob/master/OWASP_MASVS.yaml
- https://docs.sentry.io/platforms/react-native/data-management/sensitive-data/
- https://mas.owasp.org/MASTG/tests/android/MASVS-PLATFORM/MASTG-TEST-0289/
- https://www.hibug.me/javascript-floating-point-money-rounding
