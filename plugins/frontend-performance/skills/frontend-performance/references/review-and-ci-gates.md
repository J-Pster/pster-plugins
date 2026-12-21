# Performance Code Review and CI Ratchet Gates

## Table of Contents

- [1. P0-P3 Performance Severity Rubric](#1-p0-p3-performance-severity-rubric)
- [2. Anti-Pattern Quick-Lookup Matrix](#2-anti-pattern-quick-lookup-matrix)
- [3. Closed-Universe CI Ratchet Governance](#3-closed-universe-ci-ratchet-governance)
- [4. Multi-Profile Playwright Runtime Budget Harness](#4-multi-profile-playwright-runtime-budget-harness)
- [5. Mandatory Review and Optimization Output Template](#5-mandatory-review-and-optimization-output-template)

---

## 1. P0-P3 Performance Severity Rubric

Classify every static, bundle, or runtime finding by blast radius and user-visible impact:

| Severity | Definition | Concrete Examples | CI Action |
|---|---|---|---|
| **P0** | Catastrophic regression, infinite loop, memory/CPU crash, or major architectural budget breach on every page load | `router.navigate()` inside `effect()` loop; async/HTTP call inside template getter causing infinite CD; heavy lazy-only SDK (`aws-amplify`, `pdfjs-dist`, `jspdf`, `monaco-editor`, `@sentry/*`) pulled into initial `main.js`; multi-tenant cache missing tenant scoping | Hard fail (`exit 1`); block merge immediately |
| **P1** | Direct Core Web Vitals regression (`LCP > 2.5s`, `INP > 200ms`, `CLS > 0.1`), deterministic memory/polling leak, or broken bundle split | Missing `ChangeDetectionStrategy.OnPush` on new component; uncleaned `.subscribe()` / `addEventListener` / observer; `shareReplay(1)` without `refCount`; raw repeating timer outside visibility-aware poller; layout-thrashing read+write loop; `<img>` missing dimensions; CJS package in initial chunk; broken `@defer` split; initial JS fan-out `> 20` unpreloaded files | Hard fail (`exit 1`) on unbaselined findings |
| **P2** | Measurable efficiency waste, moderate chunk bloat, or latent scaling hazard | Parameterized method calls in templates (`{{ fn(arg) }}`); `@for ... track $index` on mutable lists; `[ngComponentOutletInputs]="{...}"` inline literal; `effect()` mutating signal state; `@defer` missing `@placeholder` or `>= 3` `@defer (on immediate)` storm; `transition: all` or layout-animating CSS; component SCSS `> 24 kB`; non-lazy vendor CSS missing `inject: false`; missing `loading="lazy"` / `ngSrc` | Ratchet or fail under `--strict` / `--fail-on p2` |
| **P3** | Advisory scaling recommendation that requires traffic/row-count context before refactoring | Large table/list candidate lacking `CdkVirtualScrollViewport` or `content-visibility: auto`; minor preconnect or font-weight tuning opportunity | Report only; fix when route metrics warrant it |

---

## 2. Anti-Pattern Quick-Lookup Matrix

| Anti-Pattern | What Breaks at Scale | Exact Fix |
|---|---|---|
| Static import of heavy SDK in `AppComponent`, guard, or root service | Bloats initial JS closure for all visitors (including signed-out pages), spiking cold LCP and parse TBT | Enforce declarative `lazy-boundary-violation` owner file + dynamic `await import(...)` on idle or user action |
| Eager `node_modules/*.css` in `angular.json` `styles[]` | Render-blocks first paint on every route even when feature is never opened | Set `"inject": false` in `angular.json` and load once via idempotent cascade-preserving `<link>` loader |
| High initial JS module fan-out (`> 20` chunks) with few `modulepreload` hints | Multi-hop ES module discovery waterfall on cold 4G loads | Reduce static import fan-out from root entrypoints and verify `<link rel="modulepreload">` coverage in `dist/` |
| CommonJS dependency (`format: "cjs"`) in initial graph | Disables esbuild tree-shaking and pulls entire library + transitive CJS graph | Replace with ESM equivalent (`lodash-es`, `date-fns`, Web Crypto) or isolate behind dynamic `import()` |
| `ChangeDetectionStrategy.Default` or Zone-polluting timers/listeners | Full component-tree CD checks on every click, timer tick, or mouse move | Use `ChangeDetectionStrategy.OnPush` everywhere, wrap high-frequency APIs in `runOutsideAngular()`, or migrate to `provideZonelessChangeDetection()` |
| Parameterized method calls or impure getters in templates | Re-executes allocations/filters on every CD pass; async getters trigger infinite CD loops | Move derivations to `computed()` signals, `linkedSignal()`, or pure pipes (`pure: true`) |
| `router.navigate()` or signal writes inside `effect()` | Reactive navigation loops, redundant renders, and unpredictable state cascades | Use `computed()`/`linkedSignal()` for derived state; move navigation to explicit handlers or guard with URL equality + `untracked()` |
| `@for (...; track $index)` on mutable or sorted lists | Re-mutates/destroys all downstream DOM nodes on insert/sort, losing focus and spiking INP | Track by stable unique ID (`track item.id`); allow `$index` only for immutable skeletons |
| `@defer` component also statically referenced in TS class (`viewChild(Comp)`) | Silently defeats chunk splitting and keeps component in eager bundle | Depend on an injection token/interface instead of the concrete class; verify split with `bundle-audit.mjs` |
| Chained sequential GETs or row-level HTTP fetches (N+1) | Multiplies RTTs into LCP and floods backend with duplicate/N+1 requests | Parallelize with `forkJoin`, prime cold boot via single bootstrap endpoint, add in-flight GET dedupe + SWR `ReadStore` |
| `shareReplay(1)` or uncleaned `.subscribe()` / observers / timers | Retains detached component subtrees and runs background work forever after navigation | Use `shareReplay({ bufferSize: 1, refCount: true })` (or bounded tenant-scoped cache) and `takeUntilDestroyed` / `DestroyRef` |
| Unthrottled `setInterval` / `interval()` polling | Continues polling in hidden tabs and stacks overlapping slow requests | Route through visibility- and `VIEW_ACTIVATION`-aware poller using `exhaustMap`, jitter, and error backoff |
| Interleaved DOM layout reads + style writes inside loops | Forces `O(N)` synchronous Style + Layout passes (`forcedStyleAndLayoutDuration` spike) | Batch all DOM reads first, then batch all writes, or use `ResizeObserver` |
| Animating `top`/`left`/`width`/`height` or `transition: all` or `:root` CSS var animation | Triggers layout/paint or full-DOM style recalc on every frame (jank / dropped frames) | Animate `transform`/`opacity`/`clip-path` only; scope dynamic CSS vars to leaf nodes |
| Rendering `> 200` complex rows without virtualization | Bloats DOM size (`> 1,500` nodes), spiking Presentation Delay (`INP > 200ms`) | Paginate server-side, use `CdkVirtualScrollViewport`, or apply `content-visibility: auto` + `contain-intrinsic-size` |

---

## 3. Closed-Universe CI Ratchet Governance

Every deterministic performance check obeys the closed-universe equation:

```text
Gap = Violations \ Allowlist(reason + evidence) \ ShrinkOnlyBaseline = 0
```

### Shrink-Only Baselines (`--baseline`, `--write-baseline`)
- **Static debt (`perf-scan.mjs`):** Tracks `{ "<posix-file>::<rule>": <count> }` in a committed JSON file. Any new violation or count increase above baseline fails CI (`exit 1`).
- **Bundle chunk closures (`bundle-audit.mjs`):** Tracks per-entrypoint raw/gzip/brotli caps (default `--headroom 10` % on newly written entries). Tracks initial closure plus every lazy chunk `>= 20 kB` gzip individually, bucketing smaller chunks under an unlisted cap.
- **Ratchet rule:** `--write-baseline` ONLY lowers counts/caps when debt shrinks. It refuses to raise any existing count or add new debt unless `--force-raise` is explicitly passed with owner sign-off.
- **Never loosen budgets silently:** Raising a bundle cap, raising a baseline count, or disabling a lint rule requires explicit owner approval and documented justification in the PR description.

### Evidence-Backed Allowlists (`--allowlist`)
- Every allowlist entry requires `{ "file", "rule", "reason", "addedBy" }` where `reason` is at least 15 characters explaining why the exception is safe and necessary.
- **Stale-entry enforcement:** When a file is refactored and no longer triggers the allowlisted rule, the tool reports a stale allowlist entry so dead exceptions are deleted instead of accumulating forever.
- **Inline suppressions:** Use `// perf-allow:<rule-id> <min 10-char reason>` (TS/SCSS) or `<!-- perf-allow:<rule-id> <min 10-char reason> -->` (HTML) only for localized safe exceptions (e.g., `track $index` on static skeleton placeholders).

### Liveness Canary (`--min-files`)
- Never let a misconfigured path or broken glob silently scan 0 files and pass CI.
- Pass `--min-files <N>` to `perf-scan.mjs` (exits with code `2` if `filesScanned < N`).

### Recommended CI Pipeline Wiring

```bash
# Step 1: Fast PR static gate (seconds, no browser)
node scripts/perf-scan.mjs --root . --config perf-scan.config.json --baseline perf-baseline.json --allowlist perf-allowlist.json --min-files 25 --fail-on p1

# Step 2: Production metafile bundle gate (after ng build --configuration=production --stats-json)
node scripts/bundle-audit.mjs --root . --stats dist/app/stats.json --dist dist/app/browser --baseline chunk-baseline.json --fail-on p1

# Step 3: Nightly / release-branch Playwright CDP runtime gate (against static production server)
node scripts/vitals-probe.mjs capture --url http://127.0.0.1:4173/dashboard --runs 5 --network slow-4g --cpu-throttle 4 --budget vitals-budget.json --leak-cycles 5 --leak-alt-url http://127.0.0.1:4173/settings --check-hidden-poll 65000 --out runtime-report.json
```

---

## 4. Multi-Profile Playwright Runtime Budget Harness

When wiring full application E2E performance budgets (across roles such as admin, standard user, guest):

1. **Production static build only:** Always serve an optimized static production build (never `ng serve` or Vite dev). Run with `workers: 1`, `retries: 0`, and a fixed viewport (`1440x900` desktop and/or `390x844` mobile; note Chromium headless CDP quirks below `500px` width when measuring layout).
2. **Multi-window request budgets:** Measure authorized API request count and decoded response bytes across:
   - Cold load (empty cache) and warm load (primed cache)
   - Tab tour (mean requests per newly visited tab)
   - Tab revisit (proves Keep-Alive / SWR cache hit, e.g., `<= 2` requests)
   - Heavy modal/drawer open
   - Hard assertions on every window: **0 duplicate identical GETs**, **0 403/404/5xx read errors**, and `maxByPattern` N+1 caps.
3. **Runtime chunk window caps:**
   - First 5s window: assert no single same-origin JS chunk exceeds the first-window gzip ceiling (e.g., `<= 180 kB` gzip).
   - Post-idle preload window (5s-12s): assert no `preload: 'never'` heavy chunk (PDF, editor, graph, calendar) is fetched while sitting idle on the primary view.
4. **Hidden-tab polling proof:** Use `page.clock.install()`, override `document.visibilityState = 'hidden'` + dispatch `visibilitychange`, advance clock 65s, and assert **0 poll requests** fired; return visible and confirm catch-up fires cleanly.
5. **CWV, LoAF, and 5-cycle GC memory leak gate:** Collect median of `>= 5` runs (discarding 1 warmup) for LCP (+ 4 subparts), INP (+ 3 subparts on scripted interactions), CLS (`<= 0.01`), TBT (`<= 200ms`), max LoAF `forcedStyleAndLayoutDuration` (`<= 16ms`), and 5-cycle route toggle after `HeapProfiler.collectGarbage` (`<= 15%` heap growth, non-monotonic DOM nodes and event listeners).

---

## 5. Mandatory Review and Optimization Output Template

### Fresh-Context Reviewer Checklist
Before issuing a PR verdict, verify all five dimensions (explicitly mark any skipped check under `Coverage / Not Verified`):
1. **Bundle impact:** Did any new static import enter an initial chunk, CJS graph, or global stylesheet?
2. **Runtime & CD:** Are new components `OnPush`, derived values in `computed()`/`linkedSignal()`, and templates free of parameterized method calls or `track $index` on mutable lists?
3. **Network & caching:** Are new fetches parallelized, deduplicated, tenant-scoped, and free of N+1 row fan-out?
4. **Lifecycle & memory:** Does every `.subscribe()`, listener, observer, timer, and Worker have deterministic teardown?
5. **Proof & budgets:** Are baselines only shrunk (never loosened), and do optimizations include before/after metrics?

### Required Output Structure

```markdown
### Findings
- `path/to/file.ts:42` [P0] `rule-id` - Concise impact and exact root-cause fix.
- `path/to/view.html:18` [P1] `rule-id` - Concise impact and exact root-cause fix.

### Before / After Metrics
| Metric | Before | After | Delta | Method |
|---|---:|---:|---:|---|
| Initial JS (gzip) | 460.3 kB | 295.1 kB | -165.2 kB (-35.9%) | `bundle-audit.mjs` on `stats.json` |
| LCP median (N=5, Slow 4G, 4x CPU) | 3,120 ms | 1,940 ms | -1,180 ms (-37.8%) | `vitals-probe.mjs compare` |

### Coverage / Not Verified
- Assessed: static scan (`perf-scan.mjs`, 2,940 files), production esbuild `stats.json`, 5-run desktop lab capture.
- Not verified: real low-end Android hardware, cold CDN edge cache, authenticated admin role.

### Considered but Rejected
- Adding `will-change: transform` to list cards - rejected because paint was not the bottleneck and layer promotion increases VRAM.

### Verdict
PASS | PASS WITH ADVISORIES | BLOCK (list P0/P1 blockers)
```
