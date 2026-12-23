---
name: ui-motion
description: Animate, tune, or remove UI transitions, micro-interactions, spring physics, choreography, and Reanimated 4 gestures.
---

# UI Motion

Motion earns its place only when it clarifies spatial change, confirms physical input, or masks latency. **Passing the frequency gate with zero lines of animation is a success.**

Read references on demand:
- `references/physics-and-choreography.md` - custom cubic-bezier curves, Apple/WWDC momentum & rubber-band formulas, springs, shrinking-gap choreography, `popLayout` exits, contextual icon cross-fade, `clip-path` hold-to-confirm & tab indicators, origin-aware Base UI / `@starting-style` popovers, zero-jump `useLayoutEffect` & CSS Anchor shared indicators, warm tooltip groups, CSS `linear()` springs, WAAPI `commitStyles()` interruption, drag deadzone, and shared-viewport morphing dropdowns.
- `references/performance-and-removal.md` - `16.7ms`/`8ms@120Hz` frame budgets, compositor-only properties, CSS-variable recalc storm trap, Motion main-thread caveats, `transition: all` / `will-change` rules, 5 filmstrip failure modes, and Safe Removal Hazards checklist.
- `references/expo-native-motion.md` - React Native / Expo Reanimated 4, Worklets, Gesture Handler and Haptics patterns.

---

## 1. The Frequency Gate (Decide First Whether to Animate)

Before writing a single keyframe or spring, classify how often a real user triggers this transition:

| Interaction frequency | Examples | Motion budget |
|---|---|---|
| **100+ times / day** | Keyboard shortcuts, command palettes, tab switches, search filter typing, back navigation | **No animation. Ever.** Instant state change feels fastest. |
| **Tens / day** | Button press, hover, list row selection, inline toggles, subsequent tooltips | **Near-imperceptible (`<= 150ms`)** or instant. |
| **Occasional** | Modals, popovers, drawers, sheets, toasts, accordions | **Standard UI motion (`< 300ms`; drawers/toasts up to `400–500ms`).** |
| **Rare / first-time** | Empty-state intro, onboarding completion, milestone confirmation | **Delight budget** (still interruptible and skippable). |

- **Signature Move x Frequency Gate:** a creative signature move on `Operate` surfaces must respect the `0ms` 100+/day rule and never slow repeat navigation, typing, or tab switching.

### Craft Posture & Motion Character Presets

Match the `studio-craft.md` Motion Character directly to Craft Posture and concrete parameters:

| Motion Character | Craft Posture / Mode | Easing / Spring Preset | Budget |
|---|---|---|---|
| **Utility snap** | `Strict System` / `Operate` | `0ms` on 100+/day; `120-160ms cubic-bezier(0.2, 0, 0, 1)` on occasional transitions | Zero choreography |
| **Mechanical detent** | `Creative-Within-Rules` / precision tools | Tight critically damped spring (`stiffness: 500-650, damping: 38-45, mass: 0.8`) or `160-220ms cubic-bezier(0.23, 1, 0.32, 1)` | Max 1 restrained signature micro-interaction |
| **Fluid physical spring** | `Concept-First Studio` / `Experience` / `Persuade` | Velocity-preserving spring (`stiffness: 260-340, damping: 24-30`, `bounce: 0.15-0.2` only on real gesture velocity) | 1 signature centerpiece + quiet chrome |

## 2. Physics & Spatial Semantics

- **Finger / pointer involved → spring.** Direct manipulation (drag, swipe-to-dismiss, sheet pull) tracks 1:1 with the pointer, then hands off real release velocity into a critically damped spring (`bounce: 0`; use `bounce: 0.2` *only* when a gesture carried real momentum).
- **CSS / discrete state change → strong custom `ease-out`.** Never use `ease-in` for UI entrances (it feels sluggish at the start) and avoid weak built-in CSS `ease-out` - use `cubic-bezier(0.23, 1, 0.32, 1)`.
- **Spatial motion semantics:**
  - Use **directional slides ONLY for hierarchical navigation** (list → detail) or **ordered sequences** (wizard step 1 → 2, calendar prev/next).
  - **Lateral / unordered navigation (tab-to-tab, top-level sidebar sections) must NOT slide directionally** - it falsely implies spatial depth. Use instant swap or subtle cross-fade.

## 3. Hard Motion Invariants

1. **Never `scale(0)` on surfaces.** Popovers, menus, dialogs and cards enter from `scale(0.92–0.97)` + `opacity: 0` (never from `0`). *Scoped exception:* tiny inline contextual icon swaps (`copy → check`) may animate `scale(0.25) -> 1` with `blur(4px)` because the bounding box never changes.
2. **Origin-aware popovers.** Menus, dropdowns and popovers scale from their trigger anchor (`transform-origin: var(--transform-origin)` or computed edge). Centered modals stay `center`.
3. **Press feedback lands on press-in (`90–150ms`).** Buttons and clickable cards scale subtly to `0.96–0.97` (never below `0.95`); add a `static` opt-out prop for controls where scaling hurts alignment. List rows use a background highlight, **never** scale.
4. **Hover the child, never move the hit target.** Keep the hovered container stationary and translate an inner child (`.card:hover .card-surface { transform: translateY(-2px); }`) so moving elements never slide out from under a cursor near the edge and flicker. Wrap hover transforms in `@media (hover: hover) and (pointer: fine)`. *(Note: card hover lift is routine interactive feedback, never a signature move.)*
5. **Instant subsequent tooltips & hover-only reveal delay.** Delay the first tooltip in a group (`~300ms`), then make peer tooltips appear immediately (`0ms`) while the group stays warm. Set `transition-delay` on `:hover` only so mouse-out closes immediately.
6. **Interruptible by default.** Prefer CSS transitions and springs over CSS `@keyframes` for stateful UI so reversing mid-flight transitions smoothly from the current frame instead of snapping.
7. **Focus rings are instant.** Draw `:focus-visible` outlines immediately on the frame focus lands - never fade or animate focus rings in slowly.
8. **Loading-state anti-flicker.** Add a show-delay (`150–300ms`) before revealing a spinner and keep it visible for a minimum duration (`300–500ms`) once shown so fast responses never flash.
9. **Continuous motion > 5s needs a pause control.** Any ambient loop running longer than 5 seconds must expose a visible, keyboard-focusable pause control.
10. **Graceful `prefers-reduced-motion`.** Reduce motion means replacing spatial travel with gentle opacity fades or instant snaps while preserving essential state feedback - **never** drop a global `* { transition-duration: 0.01ms !important; }` bomb that breaks `transitionend` listeners and kills useful feedback. Every declared signature move must specify an explicit `prefers-reduced-motion` fallback that preserves its functional reveal without spatial travel.
11. **Inspect at 10% speed.** When reviewing non-trivial motion in DevTools, slow animations to `10%` to expose crossfade dips, start/end jumps, orphan lingers and paint swaps.
