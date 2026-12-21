# Bundle, Loading, and Asset Delivery

## Table of Contents

- [esbuild stats.json Metafile Anatomy and BFS Retain Chains](#esbuild-statsjson-metafile-anatomy-and-bfs-retain-chains)
- [Initial Module Fan-Out and modulepreload Waterfalls](#initial-module-fan-out-and-modulepreload-waterfalls)
- [CommonJS Bailouts and Barrel Side-Effect Traps](#commonjs-bailouts-and-barrel-side-effect-traps)
- [Route Lazy Loading and Provider Leakage](#route-lazy-loading-and-provider-leakage)
- [Angular 20 Deferrable Views and Splitting Traps](#angular-20-deferrable-views-and-splitting-traps)
- [Declarative Lazy-Boundary Pattern for Heavy SDKs](#declarative-lazy-boundary-pattern-for-heavy-sdks)
- [Lazy CSS with angular.json inject false](#lazy-css-with-angularjson-inject-false)
- [Fonts, NgOptimizedImage, Preconnect, and CDN Caching](#fonts-ngoptimizedimage-preconnect-and-cdn-caching)

---

## esbuild stats.json Metafile Anatomy and BFS Retain Chains

Generate a production metafile with `ng build --configuration=production --stats-json` (output: `dist/<app>/stats.json`). Never guess why a heavy package landed in `main.js`; compute the exact static import chain from the metafile.

### Metafile Schema (`@angular/build:application`)

- `inputs[inputPath]`: `{ bytes, format?: "cjs" | "esm", imports: [{ path, kind, original?, external? }] }`
  - `kind: "import-statement"` (static ESM) and `"require-call"` (CommonJS) keep modules in the same static closure.
  - `kind: "dynamic-import"` defines a split boundary (`import('...')`, `loadComponent`, `loadChildren`, `@defer`).
  - `kind: "import-rule"` and `"url-token"` track CSS and asset edges.
- `outputs[outputPath]`: `{ bytes, entryPoint?, cssBundle?, imports: [{ path, kind }], inputs: { [inputPath]: { bytesInOutput } } }`

### Initial Closure and Shortest Retain-Chain Algorithm

1. **Initial closure:** Start from outputs whose `entryPoint` is `src/main.ts`, `polyfills`, or global `styles`. Run BFS over `outputs[out].imports` following ONLY static edges (`import-statement`, `require-call`), stopping at `dynamic-import`. Measure real emitted raw, gzip (`level: 9`), and Brotli bytes across every reachable output.
2. **Shortest retain-chain (BFS on `metafile.inputs`):** Build a directed graph from static edges (`kind !== 'dynamic-import'` and `!external`). Run BFS from initial entrypoints (`src/main.ts`) to any input key matching `node_modules/<pkg>/` with `bytesInOutput > 0` in an initial output. The shortest path identifies the exact eager import to sever:
   `src/main.ts -> src/app/app.ts -> src/app/features/uploads/upload-sync.service.ts -> node_modules/heavy-realtime-sdk/dist/esm/index.js`.

```bash
# Audit initial closure, CJS bailouts, duplicate packages, module fan-out, and trace a specific dep
node ${CLAUDE_SKILL_DIR}/scripts/bundle-audit.mjs \
  --stats dist/app/stats.json --dist dist/app/browser --root . \
  --trace-pkg aws-amplify --max-initial-gz 250000 --max-initial-files 20 --json

# Prove exact byte savings between before and after builds
node ${CLAUDE_SKILL_DIR}/scripts/bundle-audit.mjs --before .perf/bundle-before.json --after .perf/bundle-after.json --json
```

---

## Initial Module Fan-Out and modulepreload Waterfalls

Total initial gzip bytes is only half the cold-load story. Aggressive shared-chunk splitting by esbuild can fragment the initial static graph into 50-100+ tiny ES module files.

- **Discovery waterfall:** If `index.html` only emits 10-15 `<link rel="modulepreload">` hints while the static import graph spans 80+ files, the browser cannot discover chunks at depth 2-4 until depth 1 modules download and parse. On Slow 4G (`150ms` RTT), 4 sequential discovery hops add `600ms+` to FCP and LCP before app bootstrap starts.
- **Diagnostic check:** Compare `initial.js.files` against `initial.js.modulepreloaded` in `bundle-audit.mjs` output (default threshold `--max-initial-files 20`).
- **Remediations:**
  1. Cut leaked feature/SDK subgraphs out of `main.ts` first (removing one leaked SDK often eliminates 20-40 transitive shared chunks at once).
  2. Avoid unnecessary dynamic re-exports that force tiny shared chunks across initial and lazy code.
  3. Ensure critical initial static chunks receive `<link rel="modulepreload" href="...">` in `index.html` during postbuild if fan-out remains unavoidable.

---

## CommonJS Bailouts and Barrel Side-Effect Traps

### CommonJS (`format: "cjs"`) Bailouts

esbuild cannot tree-shake CommonJS (`require()` / `module.exports`). Importing one helper from a CJS package pulls the entire library and its transitive dependencies into the chunk.

| CommonJS Offender | ESM / Native Replacement |
|---|---|
| `lodash` / `underscore` | `lodash-es` or native `Array`/`Object`/`Map` methods |
| `moment` | `date-fns` (v3/v4 ESM) or `Intl.DateTimeFormat` |
| `crypto-js` | Web Crypto API (`crypto.subtle`) |
| Node polyfills (`Buffer`, `process`, `stream`) | Browser-native `Uint8Array`, `TextEncoder`, `queueMicrotask`, or lazy-load the legacy SDK that requires them |

Treat any new entry in `angular.json` `allowedCommonJsDependencies` as a P1 review finding. Audit all `format === 'cjs'` modules in initial outputs with `bundle-audit.mjs` and static imports with `perf-scan.mjs` (`cjs-or-heavy-barrel-import`).

### Barrel File (`index.ts`) and `sideEffects: false` Traps

- **Barrel trap:** Re-exporting dozens of components, services, or utilities through `src/app/shared/index.ts` forces esbuild to evaluate the whole barrel graph. If *any* module in that barrel contains a top-level side effect (`registerLocaleData()`, prototype patching, class static initializer calling a function, `import 'chart.js/auto'`, or a CJS import), esbuild cannot drop it. One icon or utility import drags unrelated features into `main.js`.
- **Rules:**
  1. Ban fat feature/shared barrels in application code; import concrete file paths directly.
  2. Declare `"sideEffects": false` (or `["*.css", "*.scss"]`) in internal library `package.json` files so esbuild can safely elide unused re-exports.
  3. Avoid top-level imperative statements in `.ts` files; run initialization inside `APP_INITIALIZER` / `provideAppInitializer` or lazy feature providers.

---

## Route Lazy Loading and Provider Leakage

Every feature route in `app.routes.ts` must use `loadComponent` or `loadChildren`. Never reference a feature page component statically in root route definitions.

### Subtle Initial-Bundle Leakage Paths

1. **Root `AppComponent` constructor / `inject()`:** Injecting a feature service in the root shell pulls that service and every SDK it statically imports into the initial bundle for *all* visitors, including unauthenticated public pages.
2. **Guards and HTTP interceptors in `app.config.ts`:** A global auth guard or interceptor that imports a heavy crypto, realtime, or analytics service drags that dependency graph into `main.ts`. Keep interceptors thin and dynamically `import()` heavy helpers only when triggered.
3. **`providedIn: 'root'` misconception:** `providedIn: 'root'` is tree-shakeable ONLY when no eagerly loaded file references the service token. As soon as an eager shell, guard, or interceptor injects it, the service moves into `main.js`.
4. **Duplicate packages across chunks:** Verify `bundle-audit.mjs` reports zero nested `node_modules/A/node_modules/B` duplicate versions inflating total download bytes.

---

## Angular 20 Deferrable Views and Splitting Traps

`@defer` splits standalone components, directives, pipes, and their component stylesheets into separate lazy chunks directly from templates.

### Choosing the Right `@defer` Trigger

| Trigger | Behavior | Best Use Case |
|---|---|---|
| `on viewport` | Loads when `@placeholder` enters viewport (`IntersectionObserver`) | Below-the-fold charts, activity feeds, maps, comment threads |
| `on interaction` | Loads on click, touch, focus, or keydown | Modals, export dialogs, rich editors, filter drawers |
| `on idle` | Loads during browser idle (`requestIdleCallback`) | Non-critical dashboard widgets near the fold that must not delay LCP |
| `on timer(500ms)` | Loads after fixed delay | Staggered secondary panels |
| `when <signal()>` | Loads when boolean signal/expression becomes truthy | State-gated tabs, conditional admin tools, overlays |
| `prefetch on hover` / `prefetch on idle` | Downloads chunk early, renders only when main trigger fires | Pair with `on interaction` or `when` for sub-16ms instant open |

### Anti-CLS `@placeholder` and Chunk-Storm Rules

```html
@defer (on viewport; prefetch on idle) {
  <app-revenue-chart [series]="series()" />
} @placeholder {
  <div class="chart-skeleton" style="min-height: 320px" aria-hidden="true"></div>
} @loading (after 100ms; minimum 300ms) {
  <div class="chart-spinner" style="min-height: 320px"></div>
}
```

- **Reserve exact height on `@placeholder`:** Every in-flow `@defer` block must have a `@placeholder` matching loaded dimensions (`min-height` or `aspect-ratio`) to prevent CLS (`perf-scan.mjs` rule `angular-defer-missing-placeholder`).
- **Avoid `@defer (on immediate)` storms:** Stacking `>= 3` `@defer (on immediate)` blocks in one view fires parallel chunk downloads immediately on render (`angular-defer-immediate-storm`). Prefer `on viewport`, `on idle`, or `on interaction`.
- **Fatal static-TS-reference trap:** If the parent component's TypeScript class references the deferred component statically (e.g., `viewChild(RevenueChartComponent)`, a static class token in `providers`, or using it outside `@defer`), Angular **silently disables splitting** and bundles it eagerly. Use an `InjectionToken` or abstract interface for parent-child coordination, and verify no `broken-defer-split` findings appear in `bundle-audit.mjs`.

---

## Declarative Lazy-Boundary Pattern for Heavy SDKs

Heavy third-party SDKs must sit behind a single tiny facade module that dynamically `import()`s the implementation module on demand. Enforce the boundary statically with `perf-scan.mjs` (`lazy-boundary-violation` via `${CLAUDE_SKILL_DIR}/templates/perf-scan-config.example.json`) so no feature file can accidentally re-introduce a static value import (`import type` remains allowed).

| SDK Category | Examples | Lazy Loading Strategy |
|---|---|---|
| Observability / Analytics | `@sentry/*`, `posthog-js`, FullStory | Install tiny bounded early-event queue (`<= 50-100` events) at boot; dynamic `import()` real init on `requestIdleCallback` after first render. Load Sentry Replay/Feedback in a separate dynamic import. |
| Documents / Export | `pdfjs-dist`, `jspdf`, `html2canvas`, `xlsx` | Dynamic `await import(...)` inside the click/export handler or `@defer (on interaction)` preview component; run PDF parsing in a Web Worker. |
| Graphs / Tours / Maps | `cytoscape`, `driver.js`, `leaflet`, `mapbox-gl`, `echarts`, `chart.js` | `@defer (on viewport; prefetch on hover)` or dynamic `import()` when the user opens the visualization/tour. |
| Editors / Calendars | `@milkdown/*`, `@tiptap/*`, `quill`, `monaco-editor`, `angular-calendar`, FullCalendar | Dynamic `import()` inside editor/calendar host component; pair with lazy CSS (`inject: false`). |
| Realtime / SIP / Auth / Payments | `aws-amplify`, `socket.io-client`, `jssip`, `@stripe/stripe-js` | Load realtime/SIP/auth SDKs only after route/session activation or call initiation; load Stripe.js only on billing/checkout routes. |

---

## Lazy CSS with angular.json inject false

Global stylesheets listed directly in `angular.json` `architect.build.options.styles[]` block first paint on every route. Mark optional vendor stylesheets with `"inject": false`:

```json
"styles": [
  "src/styles.scss",
  { "input": "node_modules/leaflet/dist/leaflet.css", "bundleName": "lazy-leaflet", "inject": false }
]
```

### CSP-Safe Cascade-Preserving Loader

Load the stylesheet once on demand with Promise deduplication, and insert the `<link rel="stylesheet">` **before** existing application stylesheets and Angular component `<style>` tags so component overrides still win in the CSS cascade:

```ts
const loaded = new Map<string, Promise<void>>();

export function loadLazyStylesheet(href: string): Promise<void> {
  const existing = loaded.get(href);
  if (existing) return existing;
  const promise = new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => {
      loaded.delete(href);
      reject(new Error(`Failed to load stylesheet: ${href}`));
    };
    const firstStyle = document.head.querySelector('link[rel="stylesheet"], style');
    document.head.insertBefore(link, firstStyle);
  });
  loaded.set(href, promise);
  return promise;
}
```

Also enforce component stylesheet size budgets (`anyComponentStyle` target `<= 8-24 kB`; `perf-scan.mjs` `css-oversized-component-style`). Monolithic 50-120 kB component SCSS files bloat JS chunks and slow style recalculation; split shared styles into tokens or child components.

---

## Fonts, NgOptimizedImage, Preconnect, and CDN Caching

### Self-Hosted WOFF2 Fonts and Metric-Matched Fallbacks

- Self-host WOFF2 fonts (e.g., `@fontsource/*`) to eliminate third-party DNS/TLS handshakes and cross-origin cache partitioning.
- Subset to required Unicode ranges (`unicode-range`) and preload at most **1-2** above-the-fold weights (`<link rel="preload" as="font" type="font/woff2" crossorigin href="...">`).
- Use `font-display: swap` (or `optional` for zero-CLS body text) paired with a metric-matched fallback `@font-face` (`size-adjust`, `ascent-override`, `descent-override`, `line-gap-override`) so fallback-to-webfont swap causes zero text reflow.

### Images with `NgOptimizedImage`

- Use `NgOptimizedImage` (`[ngSrc]`) with explicit `width` and `height` (or `fill` inside a `position: relative` container with CSS `aspect-ratio`) on every image (`img-missing-dimensions`).
- Mark the single LCP hero image per route with `priority` (emits `fetchpriority="high"` and `loading="eager"`). Let all below-the-fold images default to `loading="lazy"` and `decoding="async"` (`img-missing-lazy-or-ngsrc`).
- Configure a CDN image loader (`IMAGE_LOADER`) serving AVIF/WebP with responsive `ngSrcset` and `sizes` so mobile never downloads 2x-4x oversized desktop bitmaps.

### Resource Hints, Compression, and Immutable CDN Caching

- **Preconnect:** Add `<link rel="preconnect" href="https://api.example.com" crossorigin>` for **2-4** immediate critical origins (API, asset CDN, auth). Use `<link rel="dns-prefetch">` for secondary origins; more than 4 preconnects contend for sockets and TLS CPU.
- **Compression:** Serve pre-compressed **Brotli-11 (`br`)** with gzip fallback (15-25% smaller than gzip on JS, CSS, SVG, and JSON).
- **Cache headers:**
  - Content-hashed assets (`outputHashing: "all"` JS, CSS, WOFF2): `Cache-Control: public, max-age=31536000, immutable`.
  - `index.html` and runtime `/version.json`: `Cache-Control: no-cache, must-revalidate` (or `no-store`) with ETag so new deploys take effect immediately without stale chunk references.
  - Unhashed lazy vendor CSS (`/lazy-*.css`): `Cache-Control: public, max-age=0, must-revalidate` so ETag/304 stays fresh across deploys.
