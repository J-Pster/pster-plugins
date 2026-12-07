# Motion Physics, Curves & Choreography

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

1. **One entrance per container.** Never animate a panel AND stagger its children — pick one.
2. **Uniform stagger is forbidden.** Equal delays (`0, 50, 100, 150, 200ms`) feel mechanical (the group equivalent of `linear`). Use shrinking gaps (`0, 50, 90, 120ms` or `stagger(0.06, { ease: "easeOut" })`).
3. **Cap long lists.** Stop staggering after ~5 visible items so total entrance stays `<= 300ms` (for product UI: `30–60ms` gaps; for rare marketing heroes: up to `100ms`).
4. **Exiting elements leave layout flow immediately.** Use `AnimatePresence mode="popLayout"` (or `position: absolute` during exit) so siblings smoothly close the gap *while* the item fades out instead of snapping after exit finishes.
5. **Exits are simultaneous, shorter, and match entry direction.** Never reverse-stagger exits. Subtle in-place exits travel a fixed short offset (`-12px`, `150ms ease-out`); edge-attached surfaces (drawers, toasts) exit back to their origin edge (`translateY(100%)`). When direction depends on user action (next/prev), pass `custom` direction to **both** `AnimatePresence` and the animated child.
6. **`AnimatePresence initial={false}`:** add `initial={false}` on mounted lists/tabs/accordions so initial page load does not replay enter animations — *except* when a first-paint entrance is explicitly desired (e.g., toast mounting dynamically).

## 4. High-Craft Micro-Interaction Recipes

### Contextual Icon Cross-Fade (Copy → Check, Play → Pause)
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
With Motion, use `{ type: "spring", duration: 0.3, bounce: 0 }`. For subtle crossfade seams on text/surfaces, `filter: blur(2px)` masks jumps — never animate blur above `20px` (heavy GPU stall, especially Safari).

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
