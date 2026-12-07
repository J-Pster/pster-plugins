# Animation Performance, Filmstrip Failure Modes & Safe Removal

---

## 1. Frame Budget & Compositor Rules

- **Frame budgets:** `16.7ms` at 60Hz, **`8ms` at 120Hz** (ProMotion displays and modern phones).
- **Compositor-only properties (safe to animate every frame):** `transform` (`translate`, `scale`, `rotate`), `opacity`, `clip-path` (GPU-accelerated in modern browsers), and light `filter` (`blur <= 8px`, `drop-shadow` — measure outside Chrome).
- **Never animate layout/paint properties during continuous motion:** `width`, `height`, `top`, `left`, `margin`, `padding`, `border-width`, `font-size`, or `box-shadow` (repaints every frame; animate a pseudo-element's `opacity` over a static `box-shadow` instead).

## 2. Subtle Performance Traps

1. **Inherited CSS-variable recalc storm:** updating a CSS custom property (`--drag-y`, `--swipe-amount`) on a parent container every pointermove frame forces style recalculation across *every descendant* on every frame (causes severe drag lag past ~20 children). **Fix:** mutate `element.style.transform` directly on the moving element (or use a non-inherited `@property` / WAAPI).
2. **Motion (`framer-motion`) main-thread triggers:** `motion < 14.2` animates shorthand `x`/`y`/`scale`/`rotate` on the main thread via rAF; `14.2+` hardware-accelerates them on HTML elements. However, `layout`, `layoutId`, `onUpdate`, `transformTemplate`, inertia, and `MotionValue`-driven transforms **always** run on the main thread — use CSS/WAAPI for motion that must stay smooth during route transitions or React hydration.
3. **Ban `transition: all` / `transition-all`:** explicitly list properties (`transition-transform`, `transition-opacity`, `transition-colors`). Note: Tailwind's bare `transition` utility includes `box-shadow` and `color`; prefer explicit `transition-transform` or `transition-[transform,opacity]` on hot interactive elements.
4. **Use `will-change` sparingly and transiently:** only `transform`, `opacity` or `filter`, and only on elements proven to drop frames (never blanket-apply `will-change: transform` to dozens of list items, which wastes GPU VRAM and blurs text; avoid `will-change: clip-path`).

## 3. Five Named Filmstrip Failure Modes

When reviewing animations at 10% speed or via frame captures, flag these five bugs by name:
1. **`entrance-replay`:** an already-visible component replays its mount animation on parent rerender, tab focus, or filter change (usually missing `initial={false}` or unstable React `key`).
2. **`crossfade-dip`:** two swapping views both fade through `opacity: 0.5` at the midpoint, exposing the background behind them (fix: keep outgoing solid underneath or overlap opacity curves).
3. **`orphan-linger`:** an exiting element lingers in layout flow or intercepts pointer clicks while fading out (fix: `pointer-events: none` + `popLayout` / absolute exit).
4. **`end-paint-swap`:** layer promotion ends when the transition finishes and subpixel text/shadow visibly snaps or shifts color (fix: match rest/active compositing or avoid unnecessary `translateZ(0)`).
5. **`start-jump` / `end-jump`:** element teleports on frame 1 or the final frame due to mismatched `transform-origin`, margin collapse, or border/padding measurement mismatch.

## 4. Safe Animation Removal Hazards

When deleting or simplifying an animation (using subtraction to improve speed and clarity), always audit these **4 removal hazards** before finishing:
1. **Orphaned hidden initial states:** removing an enter transition/JS observer while leaving `opacity: 0` or `transform: translateY(16px)` in CSS leaves content permanently invisible.
2. **Broken unmount callbacks:** removing `AnimatePresence` / CSS transition while code still waits on `onExitComplete` or `transitionend` to unmount a portal, unlock body scroll, or clean up state.
3. **Hidden CLS uncovered:** removing `layout` animation or opacity fade-in can reveal an underlying Cumulative Layout Shift that motion was masking — verify layout stability after removal.
4. **Focus-after-motion timing:** dialogs/drawers that delayed `.focus()` inside `onAnimationComplete` must focus synchronously on open once the animation is removed.
