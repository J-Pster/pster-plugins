# Angular 20 and SPA Runtime Performance

## Table of Contents

- [OnPush and Angular 20 Local Change Detection](#onpush-and-angular-20-local-change-detection)
- [Zoneless Migration Checklist](#zoneless-migration-checklist)
- [Signals, Computed, and linkedSignal Discipline](#signals-computed-and-linkedsignal-discipline)
- [Zone Pollution and NgZone.runOutsideAngular](#zone-pollution-and-ngzonerunoutsideangular)
- [Template Anti-Patterns and Fixes](#template-anti-patterns-and-fixes)
- [Effect Pitfalls and Reactive Loop Prevention](#effect-pitfalls-and-reactive-loop-prevention)
- [Keep-Alive LRU Tab Host vs NgComponentOutlet](#keep-alive-lru-tab-host-vs-ngcomponentoutlet)
- [Angular 20 Incremental Hydration](#angular-20-incremental-hydration)
- [React and Generic SPA Runtime Equivalence](#react-and-generic-spa-runtime-equivalence)

---

## OnPush and Angular 20 Local Change Detection

`ChangeDetectionStrategy.Default` is a performance defect. Under Zone.js, any DOM event, timer, XHR, or resolved Promise anywhere in the application invokes `ApplicationRef.tick()`, walking the entire component tree top-down.

- **Mandate `changeDetection: ChangeDetectionStrategy.OnPush` on 100% of components.** Enforce continuously with `perf-scan.mjs` (`angular-missing-onpush` + shrink-only `--baseline`) and set `@schematics/angular:component.changeDetection: "OnPush"` in `angular.json`.
- **Local Change Detection (Angular 17-20+):** When a `signal()` changes inside an `OnPush` component, Angular marks ONLY the consuming view dirty and marks its ancestors with `HasChildViewsToRefresh` (traversal only, not dirty). Unrelated sibling branches and non-dirty ancestors are skipped completely, turning O(tree) checks into O(depth + dirty views).

---

## Zoneless Migration Checklist

`provideZonelessChangeDetection()` eliminates `zone.js` (~13-15 kB gzipped), removes global monkey-patching of Promises/timers/events, shortens stack traces, and prevents accidental full-tree CD cycles.

1. **Achieve 100% `OnPush` coverage** across all components (run `perf-scan.mjs --rules angular-missing-onpush --json`).
2. **Eliminate implicit async mutations:** Every component property updated inside `subscribe()`, `setTimeout`, `fetch`, or WebSocket callbacks must update via a `signal()`, `toSignal()`, `async` pipe, or explicit `ChangeDetectorRef.markForCheck()`.
3. **Replace Zone stability hooks:** Replace `NgZone.onMicrotaskEmpty` / `NgZone.onStable` with `afterNextRender()`, `afterEveryRender()`, or `PendingTasks` (for SSR stability).
4. **Verify third-party UI libraries:** Ensure modals, datepickers, and overlays notify Angular via Signals, inputs, or `markForCheck()` rather than relying on Zone patching.
5. **Switch bootstrap and remove polyfill:** Add `provideZonelessChangeDetection()` to `app.config.ts`, remove `zone.js` from `angular.json` `polyfills` and `package.json`, and run E2E interaction tests to catch stale views.

```bash
# Scan OnPush gaps, template method calls, impure getters, and effect() traps
node ${CLAUDE_SKILL_DIR}/scripts/perf-scan.mjs --root . \
  --rules angular-missing-onpush,angular-template-method-call,angular-impure-template-getter,angular-effect-router-navigate \
  --json
```

---

## Signals, Computed, and linkedSignal Discipline

Prefer Signals over mutable fields and `BehaviorSubject` for synchronous view state:

- **`input()` / `input.required()`:** Signal inputs compose directly into `computed()` without `ngOnChanges` boilerplate.
- **`computed()`:** Lazy and memoized. Re-evaluates only when read AND a tracked signal dependency changed (`Object.is` or custom `equal` comparator).
- **`toSignal(obs$, { initialValue })`:** Bridges RxJS streams into signal-driven templates with automatic teardown on destroy.
- **`linkedSignal()` (stable in Angular 20):** Replaces the anti-pattern of mutating a writable signal inside an `effect()` whenever a parent input or collection changes.

```ts
readonly items = input.required<readonly WorkItem[]>();

// Resets cleanly when items() changes while remaining locally writable via .set()
readonly selectedId = linkedSignal<readonly WorkItem[], string | null>({
  source: this.items,
  computation: (nextItems, previous) => {
    const prevId = previous?.value ?? null;
    return prevId && nextItems.some((item) => item.id === prevId)
      ? prevId
      : (nextItems[0]?.id ?? null);
  },
});
```

---

## Zone Pollution and NgZone.runOutsideAngular

In Zone-based Angular apps, every monkey-patched async API triggers `ApplicationRef.tick()` on every firing. (`perf-scan.mjs` automatically skips `angular-zone-polling-or-raf` when `provideZonelessChangeDetection()` is detected or `zone.js` is absent.)

Wrap all high-frequency or non-UI-mutating sources inside `this.ngZone.runOutsideAngular(() => { ... })`, and re-enter via `this.ngZone.run(...)` ONLY when a visible UI state boundary actually changes:

- **Timers and animations:** `setInterval`, polling loops, countdown ticks (update only when the displayed unit changes), `requestAnimationFrame` loops.
- **High-frequency DOM events:** `scroll`, `wheel`, `mousemove`, `pointermove`, `touchmove`, `resize`, `dragover`. Never bind `@HostListener('window:scroll')` or `(mousemove)="..."` directly in templates (`angular-high-freq-hostlistener`); attach via `addEventListener(..., { passive: true, signal })` outside Angular and throttle to animation frames.
- **Observers:** `ResizeObserver`, `MutationObserver`, `IntersectionObserver`.
- **Realtime and imperative SDKs:** WebSocket/Socket.io heartbeats, WebRTC/SIP stats loops, Chart.js, ECharts, Mapbox, Leaflet, Monaco, PDF.js canvas renderers.

```ts
// Passive scroll listener outside Angular with AbortController teardown
private readonly ngZone = inject(NgZone);
private readonly destroyRef = inject(DestroyRef);
readonly isCompactHeader = signal(false);

ngAfterViewInit(): void {
  const controller = new AbortController();
  let rafId = 0;
  this.ngZone.runOutsideAngular(() => {
    window.addEventListener('scroll', () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const compact = window.scrollY > 96;
        if (compact !== this.isCompactHeader()) {
          this.ngZone.run(() => this.isCompactHeader.set(compact));
        }
      });
    }, { passive: true, signal: controller.signal });
  });
  this.destroyRef.onDestroy(() => {
    controller.abort();
    if (rafId) cancelAnimationFrame(rafId);
  });
}
```

---

## Template Anti-Patterns and Fixes

| Anti-Pattern | Failure Mode | Exact Fix | Scanner Rule |
|---|---|---|---|
| Parameterized method calls (`{{ formatStatus(row) }}`, `[disabled]="canEdit(item)"`) | Re-executes on every CD pass for that view (hundreds of calls per interaction on tables/lists). **Note:** zero-arg signal reads `count()` are O(1) tracked reads and are safe. | Derive per-row view models in `computed()`, use a `pure: true` `@Pipe`, or store precomputed fields on the signal array. | `angular-template-method-call` |
| Impure or async getters (`get filtered() { return this.list.filter(...); }` or HTTP/service calls in a getter) | Allocates fresh arrays/objects every CD cycle, breaks child `OnPush`, and when triggering async/state work causes **infinite CD freeze loops**. | Replace with `computed()` signal; never perform allocations, sorting, or async calls inside a template getter. | `angular-impure-template-getter` |
| Inline object/array literals (`[config]="{ pageSize: 20 }"`, `[cols]="['a', 'b']"`) | Fresh reference (`!==`) on every check retriggers child `input()`/`computed()`/`effect()` and defeats `OnPush`. | Hoist static literals to `readonly` class fields or derive dynamic objects via `computed()`. | `angular-ngcomponentoutlet-inline-inputs` |
| `@for (...; track $index)` on mutable, sorted, or filtered lists (or legacy `*ngFor` without `trackBy`) | Inserting, deleting, or reordering index 0 shifts `$index` on every row, forcing DOM mutations or component teardown/recreation and spiking INP. | Always `track item.id` (stable primitive key). Reserve `track $index` strictly for static immutable lists (e.g. skeletons). | `angular-for-track-index`, `angular-legacy-ngfor-no-trackby` |
| Impure pipes (`@Pipe({ pure: false })`) | Runs on every CD cycle regardless of input identity, identical to template method calls. | Use `pure: true` (default) with immutable values or move derivation into `computed()`. | Review check |
| Repeated expressions or duplicate `obs$ \| async` in template | Re-evaluates deep property paths or creates multiple redundant HTTP/stream subscriptions. | Bind once with Angular `@let` (`@let vm = vm$ \| async;`, `@let total = totalAmount();`). | Review check |

---

## Effect Pitfalls and Reactive Loop Prevention

Use `effect()` strictly to synchronize signal state with external imperative worlds (DOM/canvas APIs, `localStorage`, analytics, third-party widget `.setOptions()`).

1. **Cascading signal writes (`angular-effect-signal-write`):** Reading signal A and calling `.set()` / `.update()` on signal B inside `effect()` creates double-render cascades and fragile update order. Use `computed()` for derived state and `linkedSignal()` for resettable local state.
2. **Router-navigation guard storm loop (`angular-effect-router-navigate`):** Calling `router.navigate(...)` or `router.navigateByUrl(...)` inside an `effect()` that reads route/query/filter signals can fire repeatedly mid-transition, re-invoking guards and resolvers in an infinite loop.
   - **Fix:** Trigger navigation from explicit user event handlers or a `distinctUntilChanged()` RxJS pipeline instead of `effect()`. If an effect must sync URL state, compare the target URL against `untracked(() => this.router.url)` and bail out immediately when unchanged.
3. **Accidental tracked reads inside helpers:** Calling a utility method inside `effect()` that reads a high-frequency signal silently subscribes the effect to that signal. Wrap all non-trigger reads in `untracked(() => ...)`.

```ts
// BAD: reactive loop risk + accidental tracking
effect(() => {
  this.router.navigate([], { queryParams: { tab: this.activeTab() } });
});

// GOOD: event-driven navigation, or explicit URL guard with untracked()
onSelectTab(tab: string): void {
  if (tab === this.activeTab()) return;
  void this.router.navigate([], { queryParams: { tab }, queryParamsHandling: 'merge' });
}
```

---

## Keep-Alive LRU Tab Host vs NgComponentOutlet

### Why Naive Tab Implementations Fail

- **Eager `[hidden]` tabs:** Rendering every tab panel in DOM with `[hidden]` keeps all nodes, event listeners, pollers, and change-detection trees alive simultaneously, inflating memory and style recalculation.
- **`NgComponentOutlet` with inline inputs:** `[ngComponentOutletInputs]="{ orgId: orgId(), mode: 'edit' }"` allocates a new object every CD pass, re-applying inputs on every tick (`angular-ngcomponentoutlet-inline-inputs`). If using `NgComponentOutlet`, always pass a `computed()` inputs object. However, destroying and recreating heavy tabs on every click loses scroll/filter state and causes slow revisits.

### Keep-Alive LRU Tab Host Architecture

For multi-tab workspaces where users switch frequently between complex views, build a bounded Keep-Alive LRU host:

1. **Dynamic instantiation via `ViewContainerRef.createComponent`:** Maintain a `Map<tabKey, CacheEntry>` capped at an explicit LRU limit (e.g., `MAX_CACHED_TABS = 6`). Evict and call `componentRef.destroy()` on the least-recently-used entry when capacity is exceeded.
2. **Instant deactivation on backgrounded tabs:** When hiding a tab, set `[hidden]` / `display: none`, call `componentRef.changeDetectorRef.detach()` so it costs zero CD cycles, and flip a scoped `VIEW_ACTIVATION` signal (`isActive.set(false)`) injected into the tab subtree so background pollers pause synchronously.
3. **Sub-16ms reattach:** On revisit, unhide the cached host node, diff inputs with `Object.is` (calling `setInput()` only for changed keys), call `reattach()` + `markForCheck()`, and set `VIEW_ACTIVATION` back to `true`.
4. **Mandatory composite `tenantScopeKey` security eviction:** Stamp every cached entry with a composite scope key (`tenantId`, `orgSelection`, `userId`, `role`, `impersonationState`, `permissionsHash`). Whenever the active scope key changes, immediately evict and destroy all mismatched `ComponentRef`s so cross-tenant DOM or memory state can never leak.
5. **Typed `PreloadPolicy` and hover/focus prefetch:** Assign each route/tab a `PreloadPolicy = 'idle' | 'inside-area' | 'never'` (honoring `navigator.connection.saveData` and `2g`/`slow-2g` by skipping preloads). Warm `idle` tabs after initial settle (e.g., 6s delay, 300ms stagger) and call `prefetchTab(id)` on sidebar `(pointerenter)` and `(focus)` so first visits load chunks before the click lands.

```ts
export const VIEW_ACTIVATION = new InjectionToken<WritableSignal<boolean>>('VIEW_ACTIVATION');

interface CachedTab {
  ref: ComponentRef<unknown>;
  active: WritableSignal<boolean>;
  scopeKey: string;
  lastInputs: Record<string, unknown>;
}

// Core LRU activation & scope eviction inside the tab host component
function evictOnScopeChange(cache: Map<string, CachedTab>, nextScopeKey: string): void {
  for (const [key, entry] of cache.entries()) {
    if (entry.scopeKey !== nextScopeKey) {
      entry.active.set(false);
      entry.ref.destroy();
      cache.delete(key);
    }
  }
}

function deactivateTab(entry: CachedTab): void {
  entry.active.set(false); // synchronously pauses createPoller() timers
  (entry.ref.location.nativeElement as HTMLElement).hidden = true;
  entry.ref.changeDetectorRef.detach(); // 0 CD cost while backgrounded
}

function reactivateTab(entry: CachedTab, inputs: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(inputs)) {
    if (!Object.is(entry.lastInputs[k], v)) {
      entry.ref.setInput(k, v);
      entry.lastInputs[k] = v;
    }
  }
  (entry.ref.location.nativeElement as HTMLElement).hidden = false;
  entry.ref.changeDetectorRef.reattach();
  entry.ref.changeDetectorRef.markForCheck();
  entry.active.set(true);
}
```

---

## Angular 20 Incremental Hydration

For SSR applications (`@angular/ssr`), **Incremental Hydration** (stable in Angular 20) ships server-rendered HTML immediately for fast LCP and zero CLS while deferring JavaScript download and hydration per subtree:

```ts
// app.config.ts
export const appConfig: ApplicationConfig = {
  providers: [provideClientHydration(withIncrementalHydration())],
};
```

- `@defer (hydrate on viewport)`: Keeps below-the-fold sections dehydrated until scrolled into view.
- `@defer (hydrate on interaction)`: Angular Event Replay captures clicks/input on dehydrated HTML, downloads and hydrates the chunk, and replays the interaction seamlessly.
- `@defer (hydrate on idle)`: Hydrates secondary panels during idle frames.
- `@defer (hydrate never)`: Purely static server-rendered HTML (marketing copy, legal footers) that ships zero client JS.
- **Prevent hydration mismatches:** Never branch SSR template structure on `window`, `localStorage`, `Date.now()`, or `Math.random()`. Defer browser-only DOM work to `afterNextRender()` and transfer server API responses via `TransferState` to avoid duplicate client fetches and destructive DOM rebuilds.

---

## React and Generic SPA Runtime Equivalence

When applying these runtime principles outside Angular, map each invariant directly to the host framework:

| Performance Invariant | Angular 20 Idiom | React 18-19 / Generic SPA Equivalent |
|---|---|---|
| Granular subtree updates | `ChangeDetectionStrategy.OnPush` + Signals + `provideZonelessChangeDetection()` | React Compiler auto-memoization or targeted `React.memo` + stable props (only after profiler proof); fine-grained signals (Solid/Preact/Vue) |
| Derived state without effect cascades | `computed()` and `linkedSignal()` | Compute inline during render or `useMemo` (for genuinely expensive transforms); reset local state via `key` prop instead of `useEffect` `setState` |
| Side-effect loop safety | Avoid `router.navigate()` in `effect()`; use `untracked()` | Keep `useEffect` strictly for external sync; never omit/lie about deps or trigger unconditional navigation in effects |
| Stable list reconciliation | `@for (item of items(); track item.id)` | `items.map((item) => <Row key={item.id} />)` (never `key={index}` on mutable/sorted lists) |
| Code splitting by interaction/viewport | `@defer (on viewport / interaction; prefetch on hover)` | `React.lazy(() => import(...))` + `<Suspense fallback={<SizedSkeleton />}>` + hover preload |
| Keep input responsive under heavy renders | `scheduler.yield()` + Web Workers | `startTransition` / `useDeferredValue` + `scheduler.yield()` + Web Workers |
| High-frequency event hygiene | `runOutsideAngular` + `{ passive: true }` + rAF throttle | Ref-based updates (never `setState` on `mousemove`/`scroll`) + `{ passive: true }` + rAF throttle |
