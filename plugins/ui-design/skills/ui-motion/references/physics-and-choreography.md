# Motion Physics, Curves & Choreography

## Table of Contents
- [1. Custom Easing Curves & Timing Tokens](#1-custom-easing-curves--timing-tokens)
- [2. Apple / WWDC Gesture Physics](#2-apple--wwdc-gesture-physics)
- [3. Multi-Element Choreography](#3-multi-element-choreography)
- [4. High-Craft Micro-Interaction Recipes](#4-high-craft-micro-interaction-recipes)
- [5. Origin-Aware Popovers, Warm Tooltips & Zero-Jump Indicators](#5-origin-aware-popovers-warm-tooltips--zero-jump-indicators)
- [6. Interruptible CSS linear() Springs, WAAPI commitStyles() & Drag Deadzone](#6-interruptible-css-linear-springs-waapi-commitstyles--drag-deadzone)
- [7. Shared-Viewport Morphing Header Dropdowns](#7-shared-viewport-morphing-header-dropdowns)

Concrete curves, formulas and copy-ready patterns for high-craft UI motion.

---

## 1. Custom Easing Curves & Timing Tokens

Built-in CSS `ease-out` decelerates too weakly for responsive UI. Define strong curves once:

```css
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);        /* UI entrances, exits, popovers */
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);    /* On-screen position/morph changes */
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);     /* iOS sheet curve (500ms) */
  --ease-tactile: cubic-bezier(0.2, 0.8, 0.2, 1);    /* Micro hover/press (150ms in / 120ms out / 90ms press) */
}
```
- Small floating drawers/sheets override to `200ms cubic-bezier(0.165, 0.84, 0.44, 1)`.
- Toasts: `400ms` enter, crisp exit.
- Dynamic duration scaled to travel distance: `clamp(0.15s, Δheight / 500, 0.27s)`.

## 2. Apple / WWDC Gesture Physics

Split every gesture strictly into **Track** (1:1 pointer tracking, zero transition lag) and **Release** (velocity handoff):

```js
// Exponential momentum projection (use this, not Newtonian v²/2a)
// v in px/s, deceleration rate d = 0.998 (normal) or 0.99 (fast)
export const project = (v, d = 0.998) => (v / 1000) * (d / (1 - d));

// Rubber-band resistance past scroll/sheet boundaries
export const rubberband = (overshoot, dimension, c = 0.55) =>
  (overshoot * dimension * c) / (dimension + c * Math.abs(overshoot));
```

- **Velocity dismissal threshold:** dismiss a dragged sheet/toast when `Math.abs(delta) / elapsedMs > 0.11` (or `Math.abs(velocityPxPerSec) > 500`) even if it did not cross the 50% distance mark.
- **Spring defaults (Motion / Reanimated):**
  - Default UI transitions: `{ type: "spring", duration: 0.4, bounce: 0 }` (damping ratio `1.0`).
  - Gesture release with momentum: `{ type: "spring", duration: 0.4, bounce: 0.2 }` (damping ratio `0.8`).

## 3. Multi-Element Choreography

1. **One entrance per container.** Never animate a panel AND stagger its children - pick one.
2. **Uniform stagger is forbidden.** Equal delays (`0, 50, 100, 150, 200ms`) feel mechanical (the group equivalent of `linear`). Use shrinking gaps (`0, 50, 90, 120ms` or `stagger(0.06, { ease: "easeOut" })`).
3. **Cap long lists.** Stop staggering after ~5 visible items so total entrance stays `<= 300ms` (for product UI: `30-60ms` gaps; for rare marketing heroes: up to `100ms`).
4. **Exiting elements leave layout flow immediately.** Use `AnimatePresence mode="popLayout"` (or `position: absolute` during exit) so siblings smoothly close the gap *while* the item fades out instead of snapping after exit finishes.
5. **Exits are simultaneous, shorter, and match entry direction.** Never reverse-stagger exits. Subtle in-place exits travel a fixed short offset (`-12px`, `150ms ease-out`); edge-attached surfaces (drawers, toasts) exit back to their origin edge (`translateY(100%)`). When direction depends on user action (next/prev), pass `custom` direction to **both** `AnimatePresence` and the animated child.
6. **`AnimatePresence initial={false}`:** add `initial={false}` on mounted lists/tabs/accordions so initial page load does not replay enter animations - *except* when a first-paint entrance is explicitly desired (e.g., toast mounting dynamically).

## 4. High-Craft Micro-Interaction Recipes

### Contextual Icon Cross-Fade (Copy -> Check, Play -> Pause)
Swap tiny inline icons smoothly with `scale(0.25 -> 1)`, `opacity(0 -> 1)` and `blur(4px -> 0)` without shifting layout.

**Zero-dependency dual-DOM CSS version** (one icon sits in flow to lock width/height, the second overlays it):
```css
.icon-swap {
  position: relative;
  display: inline-grid;
  place-items: center;
}
.icon-swap > svg {
  grid-area: 1 / 1;
  transition: opacity 220ms cubic-bezier(0.2, 0, 0, 1),
              filter 220ms cubic-bezier(0.2, 0, 0, 1),
              scale 220ms cubic-bezier(0.2, 0, 0, 1);
}
.icon-swap > svg[data-active="false"] {
  opacity: 0;
  filter: blur(4px);
  scale: 0.25;
  pointer-events: none;
}
```
With Motion, use `{ type: "spring", duration: 0.3, bounce: 0 }`. For subtle crossfade seams on text/surfaces, `filter: blur(2px)` masks jumps - never animate blur above `20px` (heavy GPU stall, especially Safari).

### Asymmetric Hold-to-Confirm (`clip-path`)
```css
.hold-fill {
  clip-path: inset(0 100% 0 0);
  transition: clip-path 200ms var(--ease-out); /* fast snap-back on release */
}
.hold-button:active .hold-fill {
  clip-path: inset(0 0 0 0);
  transition: clip-path 2s linear; /* steady linear progress while holding */
}
```

### Pixel-Synced Tab Indicator (`clip-path`)
To keep active text color and pill background moving in exact lockstep, render a duplicated active-styled tab list on top of the base tab list (`aria-hidden="true"`, `pointer-events: none`) and animate its `clip-path: inset(0 <right>% 0 <left>% round 9999px)` on tab change.

### Cross-Browser SVG Transforms
Apply CSS transforms and transitions to a `<g>` wrapper (not directly to mixed SVG primitives) and set:
```css
transform-box: fill-box;
transform-origin: center;
```

---

## 5. Origin-Aware Popovers, Warm Tooltips & Zero-Jump Indicators

### Base UI / Radix & Native `[popover]` Origin Transitions
Scale popovers from their anchor (`--transform-origin`), make exits faster (`110ms`), and strip motion on `[data-instant]` (warm peer switches or keyboard skips):

```css
/* Base UI / Radix popover popup */
.popover-popup {
  transform-origin: var(--transform-origin);
  transition: transform 170ms var(--ease-out), opacity 150ms var(--ease-out);
}
.popover-popup[data-starting-style] { opacity: 0; transform: scale(0.95); }
.popover-popup[data-ending-style] { opacity: 0; transform: scale(0.96); transition-duration: 110ms; }
.popover-popup[data-instant] { transition: none; }

/* Native [popover] + CSS Anchor Positioning + @starting-style */
.native-popover[popover] {
  position-anchor: --trigger;
  top: calc(anchor(bottom) + 6px);
  left: anchor(left);
  transform-origin: top left;
  opacity: 0;
  transform: scale(0.95);
  transition: opacity 150ms var(--ease-out), transform 170ms var(--ease-out),
              display 150ms allow-discrete, overlay 150ms allow-discrete;
}
.native-popover[popover]:popover-open { opacity: 1; transform: scale(1); }
@starting-style {
  .native-popover[popover]:popover-open { opacity: 0; transform: scale(0.95); }
}
```

### Zero-First-Paint-Jump Shared Indicators
- **`useLayoutEffect` synchronous placement:** measure the active item before paint, write `transform: translate3d(x, 0, 0) scaleX(w / baseW)` with `transition: none` on frame 0, then flip `data-ready="true"` inside `requestAnimationFrame` so transitions arm only after initial placement.
- **Hover-pill state rule:** teleport cold on first enter (`transition: none` on transform, fade opacity in), glide warm between adjacent siblings (`transform 180ms var(--ease-out)`), and fade out cleanly on leave.
- **CSS Anchor Positioning zero-JS option:** assign `anchor-name: --active-tab` to the active item and position the indicator with `position-anchor: --active-tab; left: anchor(left); width: anchor-size(width);` plus transitions on `left`/`width` (or `inset`).
- **Route-tab & Frequency Gate caveats:** avoid Framer Motion `layoutId` on route-switching tabs (triggers main-thread layout measurement hitches across unmounts), and skip sliding indicators completely on 100+/day `Operate` tabs where instant selection feels fastest.

### Warm Tooltip Groups (Delay Open Only, `0ms` Close)
- **Radix:** `<Tooltip.Provider delayDuration={400} skipDelayDuration={300}>` and disable enter animation on `[data-state="instant-open"]`.
- **Base UI:** `<Tooltip.Provider delay={400} closeDelay={0}>` and set `transition: none` on `[data-instant]`.
- **Floating UI:** `<FloatingDelayGroup delay={{ open: 400, close: 0 }}>`.
- **Vanilla state machine:** track `let warmUntil = 0`. On pointer enter, if `performance.now() < warmUntil`, open in `0ms` with `data-instant`; otherwise wait `400ms`. On pointer leave, close in `0ms` and set `warmUntil = performance.now() + 300`.

---

## 6. Interruptible CSS linear() Springs, WAAPI commitStyles() & Drag Deadzone

- **Pointer drag deadzone (`4-6px`):** capture the pointer (`el.setPointerCapture(e.pointerId)`) on `pointerdown`, record `(startX, startY)`, and do not mutate `transform` until `Math.hypot(e.clientX - startX, e.clientY - startY) > 5`. Keeps ordinary clicks crisp instead of mushy.
- **Compositor-thread CSS `linear()` springs:** use pre-sampled `linear()` easing for discrete tactile transitions with zero JS RAF overhead:
  ```css
  :root {
    /* Critically damped spring (~320ms, subtle crisp settle) */
    --spring-snappy: linear(
      0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%,
      1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%,
      1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%,
      0.975 57.1%, 0.997 69.8%, 1.003 76.9%, 1.004 83.8%, 1
    );
  }
  ```
- **Interruptible WAAPI retargeting (`commitStyles()`):** freeze in-flight compositor state before starting a new target so mid-flight reversals never snap:
  ```js
  export function interruptAndRetarget(el, toTransform, easing = 'cubic-bezier(0.23, 1, 0.32, 1)', duration = 220) {
    for (const anim of el.getAnimations()) {
      try { anim.commitStyles(); } catch { /* detached/finished */ }
      anim.cancel();
    }
    const fromTransform = getComputedStyle(el).transform;
    return el.animate([{ transform: fromTransform }, { transform: toTransform }], {
      duration,
      easing,
      fill: 'forwards',
    });
  }
  ```

---

## 7. Shared-Viewport Morphing Header Dropdowns

Use this pattern strictly for **Occasional** marketing or product-hub header dropdowns (never 100+/day lateral `Operate` tabs):

- **Single morphing viewport:** host all dropdown panels inside one positioned viewport container (`overflow: hidden`) that animates `width` and `height` cleanly (`220-260ms cubic-bezier(0.16, 1, 0.3, 1)`) when switching between already-open triggers.
- **Directional content crossfade (`data-motion`):** when switching left-to-right or right-to-left while open, crossfade outgoing/incoming content with a subtle `+-16px` horizontal slide (`data-motion="from-start"` / `"from-end"` -> `translateX(+-16px)` to `0` over `180ms var(--ease-out)`). On initial cold open, fade/scale from the anchor with zero horizontal slide.
- **Direct destination links:** if a top-level nav item is also a landing route (e.g., `Pricing`, `Docs`), clicking it navigates directly instead of trapping the user inside a toggle-only trigger.
