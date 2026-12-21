# Network, Memory, and Rendering Performance

## Table of Contents

- [1. Eliminating Request Waterfalls and N+1 Fan-Out](#1-eliminating-request-waterfalls-and-n1-fan-out)
- [2. Bounded SWR ReadStore and In-Flight GET Deduplication](#2-bounded-swr-readstore-and-in-flight-get-deduplication)
- [3. shareReplay Leak Trap and Resource Teardown Matrix](#3-sharereplay-leak-trap-and-resource-teardown-matrix)
- [4. Visibility-Aware and View-Activation-Aware Polling](#4-visibility-aware-and-view-activation-aware-polling)
- [5. Large Lists, Virtualization, and Debounced Search](#5-large-lists-virtualization-and-debounced-search)
- [6. Forced Synchronous Layouts (Layout Thrashing)](#6-forced-synchronous-layouts-layout-thrashing)
- [7. Compositor-Only Animations, CSS Recalc Storms, and Component Stylesheets](#7-compositor-only-animations-css-recalc-storms-and-component-stylesheets)
- [8. Detached DOM Leaks and Web Worker Offloading](#8-detached-dom-leaks-and-web-worker-offloading)

---

## 1. Eliminating Request Waterfalls and N+1 Fan-Out

Sequential data chains multiply round-trip time (RTT) directly into LCP and tab-switch latency:
`HTML -> main.js -> lazy-chunk.js -> /me -> /org -> /list -> N x /item/:id` adds 6+ sequential RTTs before content stabilizes.

- **Parallelize independent requests:** Replace chained `switchMap` calls (where call B does not depend on A's response) with `forkJoin({ a: api.getA(), b: api.getB() })` or `Promise.all`.
- **Start critical fetches before child mount:** Trigger primary route data fetches in a non-blocking route prefetch service, resolver, or top-level container instead of waiting for nested child `ngOnInit` hooks.
- **Bootstrap priming endpoint pattern:** Consolidate mandatory cold-boot session reads (`/me`, memberships, permissions, tenant context, feature gates) into a single `/session-bootstrap` endpoint that primes the client `ReadStore` in 1 RTT instead of 5-15 sequential GETs.
- **Eliminate N+1 row fan-out:** Never allow list-row or card child components to call `HttpClient.get()` per item. Embed required fields in the parent list response (BFF aggregation) or batch-fetch unique IDs once at the parent container.
- **Automatic stale-request cancellation:** Use `switchMap` (or Angular 20 `httpResource` / `rxResource` with built-in `AbortSignal`) for reactive filter/search parameters so superseded responses never overwrite newer state.

---

## 2. Bounded SWR ReadStore and In-Flight GET Deduplication

Uncontrolled `http.get()` calls across sibling components cause duplicate identical requests on every mount and slow tab revisits.

### In-Flight GET Deduplication
Install an HTTP interceptor that shares concurrent identical in-flight GET observables keyed by `method + urlWithParams + Authorization + tenantHeader + responseType`:
- Keep transient retry logic outside the dedupe layer (e.g., inside the auth/retry interceptor) so retries do not silently multiply shared subscribers.
- **Response-body mutation isolation:** When a second caller joins an in-flight GET, clone the response payload with `structuredClone()` per subscriber so one consumer mutating an array or object cannot corrupt another consumer's state.

### Keyed Stale-While-Revalidate (SWR) ReadStore
For frequently read entities (user profile, permissions, lookup lists, dashboard summaries):
1. **Freshness windows:** Require explicit `staleMs` (serve cached immediately, revalidate in background) and `ttlMs > 0` (hard expiry; validate `ttlMs > 0` statically so misconfigured definitions never crash at runtime).
2. **Bounded memory:** Enforce an LRU entry cap (e.g., `MAX_ENTRIES = 250`) and revalidation error backoff (e.g., 30s) so failing endpoints do not trigger tight retry loops.
3. **In-flight generation guard:** Stamp a monotonic write generation counter when starting a read. If a mutation invalidates that tag while the GET is still in flight, discard the stale response instead of repopulating the cache with pre-write data:
   ```ts
   const startGen = this.tagGeneration.get(tag) ?? 0;
   return fetch$.pipe(
     tap((value) => {
       if ((this.tagGeneration.get(tag) ?? 0) === startGen) {
         this.putLru(cacheKey, value, now + def.staleMs, now + def.ttlMs);
       }
     }),
     catchError((err) => {
       this.inFlight.delete(cacheKey);
       return throwError(() => err);
     }),
   );
   ```
4. **Tag invalidation on writes:** Map mutating HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) and URL patterns to domain tags. Flush tags on 2xx responses AND on uncertain outcomes (5xx, timeout, status 0); flush on 4xx only when explicitly configured.
5. **Multi-tenant security and error eviction:**
   - Every cache key (in memory and in `sessionStorage`) MUST be scoped by `effectiveUserId` and `tenantId`/`orgId`.
   - Subscribe the cache registry to logout, impersonation, and tenant-switch signals and call `.clear()` immediately.
   - Evict cache entries inside `catchError` so transient 502/503 failures are never cached.

---

## 3. shareReplay Leak Trap and Resource Teardown Matrix

`shareReplay(1)` defaults to `refCount: false`. On infinite streams (WebSockets, intervals, router events, subjects) it NEVER unsubscribes from the source, causing permanent memory and CPU leaks. On HTTP streams without eviction, it retains stale data (and errors) for the entire session.

- **In-flight HTTP dedup:** Use `shareReplay({ bufferSize: 1, refCount: true })`.
- **Explicit caching:** Only use `refCount: false` inside a bounded LRU/TTL store that evicts on error, TTL expiry, logout, and tenant switch.

| Resource | Leak Pattern | Mandatory Fix |
|---|---|---|
| RxJS `.subscribe()` | Long-lived streams (`Router.events`, `BehaviorSubject`, `interval`, `fromEvent`, store selectors) without teardown | `.pipe(takeUntilDestroyed(this.destroyRef))`, `toSignal()`, or `async` pipe |
| DOM / `window` listeners | `addEventListener('resize', fn)` without matching removal | Pass `{ signal: abortController.signal }` + `destroyRef.onDestroy(() => abortController.abort())` |
| Timers / animation frames | Uncancelled `setInterval` / `setTimeout` / `requestAnimationFrame` holding closure over component instance | Register `clearInterval` / `clearTimeout` / `cancelAnimationFrame` in `destroyRef.onDestroy(...)` |
| Browser observers | `ResizeObserver`, `IntersectionObserver`, `MutationObserver` never disconnected | Call `observer.disconnect()` inside `destroyRef.onDestroy(...)` |
| Raw `fetch()` | Stale fetch resolving after route leave or filter update | Pass `AbortController.signal` and call `.abort()` on destroy or next query |

---

## 4. Visibility-Aware and View-Activation-Aware Polling

Unthrottled `interval(5000).pipe(switchMap(() => http.get(...)))` drains client battery, triggers continuous main-thread churn, and overloads APIs when users keep multiple background tabs open.

- **Pause when tab is hidden:** Gate every poller on `document.visibilityState === 'visible'` via `fromEvent(document, 'visibilitychange')`. Trigger an immediate catch-up tick when returning visible only if the elapsed time exceeds the interval.
- **Pause when Keep-Alive view is backgrounded:** In LRU tab hosts, also gate pollers on a `VIEW_ACTIVATION` signal so detached background tabs send zero requests.
- **Prevent overlapping polls:** Use `exhaustMap` (or schedule the next `timer` in `finalize()` after the previous response finishes). Never use `mergeMap` for polling.
- **Jitter and error backoff:** Add +/-10-20% random jitter to prevent thundering herds across tabs/users, and apply exponential backoff (`5s -> 10s -> 20s -> 60s`) on 5xx/network errors, resetting on success:
  ```ts
  // Recursive timer pattern: no overlap, pauses when hidden or view inactive
  const scheduleNext = (delayMs: number) =>
    timer(jitter(delayMs)).pipe(
      filter(() => document.visibilityState === 'visible' && viewActive()),
      exhaustMap(() => fetchFn().pipe(
        tap(() => (failures = 0)),
        catchError(() => { failures = Math.min(failures + 1, 4); return EMPTY; }),
      )),
    );
  ```
- **Prefer push over poll:** Use SSE or WebSockets for live state changes, ingesting frames outside Angular zone and coalescing bursts with `auditTime(100)` or `bufferTime(100)`.
- **Hidden-tab 0-request proof:** Verify with automated Playwright `page.clock` tests (`vitals-probe.mjs capture --check-hidden-poll 65000`) that 0 poll requests fire while `document.visibilityState === 'hidden'`.

---

## 5. Large Lists, Virtualization, and Debounced Search

Rendering 500-10,000 rows in the DOM drives Presentation Delay above 200ms INP and spikes memory and style recalculation costs.

- **Server-side pagination or cursoring first:** Never load 10,000 records into the browser when the viewport displays 25.
- **Virtual scrolling (`@angular/cdk/scrolling`):** Required whenever a view renders `> 100-200` complex rows, cards, or ledger entries simultaneously (`<cdk-virtual-scroll-viewport itemSize="48">`). Keeps live DOM node count constant (~20-40 nodes) regardless of dataset size.
- **CSS rendering virtualization (`content-visibility: auto`):** For long non-virtualized feeds, logs, or accordion sections (20-200 items), skip off-screen layout and paint while preventing scrollbar jumps:
  ```css
  .feed-item {
    content-visibility: auto;
    contain-intrinsic-size: auto 96px;
  }
  ```
- **Debounced search with cancellation:** Prevent per-keystroke INP spikes and out-of-order responses:
  ```ts
  this.searchControl.valueChanges.pipe(
    debounceTime(250),
    map((v) => v.trim()),
    distinctUntilChanged(),
    switchMap((q) => this.api.search(q)),
    takeUntilDestroyed(this.destroyRef),
  );
  ```

---

## 6. Forced Synchronous Layouts (Layout Thrashing)

Writing a layout-affecting DOM/style property invalidates Blink's layout tree. Reading a geometric property (`getBoundingClientRect()`, `offsetHeight`, `offsetWidth`, `offsetTop`, `clientHeight`, `clientWidth`, `scrollHeight`, `scrollTop`, `getComputedStyle(el)`) right after forces a synchronous Style + Layout pass mid-script. Inside a loop, this degrades `O(1)` layout into `O(N)` thrashing and appears directly in LoAF `forcedStyleAndLayoutDuration`.

**Rule: Batch all DOM reads first, then batch all DOM writes** (or consume geometry asynchronously from `ResizeObserver` / `IntersectionObserver` entries):

```ts
// BAD: O(N) forced synchronous layouts
for (const el of rows) {
  const h = el.getBoundingClientRect().height;
  el.style.minHeight = `${h + 8}px`;
}

// GOOD: 1 layout pass total
const heights = rows.map((el) => el.getBoundingClientRect().height);
rows.forEach((el, i) => {
  el.style.minHeight = `${heights[i] + 8}px`;
});
```

---

## 7. Compositor-Only Animations, CSS Recalc Storms, and Component Stylesheets

Frame budgets are `16.7ms` at 60Hz and `8.3ms` at 120Hz (leaving `<= 10ms` / `<= 4ms` for JS + style + layout before paint).

- **Animate compositor properties only:** `transform`, `opacity`, `clip-path` (static shapes), and `filter` (sparingly). Never animate `top`, `left`, `right`, `bottom`, `width`, `height`, `margin`, `padding`, `border-width`, `font-size`, or `box-shadow`.
- **Ban `transition: all`:** `transition: all` animates unintended layout properties whenever classes or state toggle. Always declare explicit properties (`transition: transform 150ms ease-out, opacity 150ms ease-out`).
- **Cap `will-change` GPU VRAM usage:** Never put `will-change: transform` globally or on list rows. Each promoted compositor layer allocates GPU texture memory and can trigger layer explosions. Apply transiently only when profiling proves paint cost.
- **Prevent CSS custom-property inheritance recalc storms:** Updating a CSS variable (`--mouse-x`, `--scroll-y`, `--progress`) on `:root` or a high-level container during scroll or pointer move forces style recalculation across EVERY descendant in the subtree. Scope dynamic custom properties to the leaf element, or write `transform` directly on that element.
- **Bound invalidation with CSS containment:** Apply `contain: layout style` (or `contain: content` on self-contained cards/widgets) and keep selectors flat (avoid deep descendant chains and high-ancestor `:has(...)` selectors over large DOMs).
- **Split oversized component stylesheets:** Component SCSS files above `24-50 kB` bloat JS/CSS chunks and increase style matching time. Extract shared primitives into global design tokens/utilities and split monolithic pages into smaller lazy sub-components.

---

## 8. Detached DOM Leaks and Web Worker Offloading

### Detached DOM Diagnosis (3-Snapshot Protocol)
The #1 SPA memory leak is a retained JS closure (listener, subscription, timer, singleton service map) referencing a removed DOM element, keeping the entire detached subtree alive across navigations.

1. Load Route A and capture Heap Snapshot 1 (baseline).
2. Navigate `Route A -> Route B -> Route A` 5 times (or open and close the target modal 5 times).
3. Force GC (`HeapProfiler.collectGarbage` in CDP or DevTools trash icon) and capture Snapshot 3.
4. Filter Snapshot 3 by `Detached` (`Detached HTMLElement`) and inspect the **Retainers** tree.
5. In automated CI (`vitals-probe.mjs capture --leak-cycles 5 --leak-alt-url <url>`), fail if post-GC `JSHeapUsedSize` grows `> 15%` from cycle 2 to cycle 5 or if `Nodes` / `JSEventListeners` grow monotonically every cycle.

### Web Worker Offloading
Offload any CPU-bound task exceeding `30-50ms` to a dedicated Web Worker (`ng generate web-worker` or standard module Worker) so INP stays `<= 200ms`:
- PDF parsing/rendering (`pdfjs-dist` worker), client image compression (`OffscreenCanvas` + `createImageBitmap`), CSV/XLSX parsing and export, graph/tree layout algorithms, Markdown/syntax highlighting, and client-side search indexing.
- Pass multi-MB binary buffers via **Transferables** to achieve zero-copy handoff instead of blocking the main thread with structured cloning:
  ```ts
  const buffer = await file.arrayBuffer();
  worker.postMessage({ type: 'parse-csv', buffer }, [buffer]);
  ```
- Terminate ephemeral workers on completion or inside `destroyRef.onDestroy(() => worker.terminate())` so idle workers do not retain heap memory.
