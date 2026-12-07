# UI Engineering & Accessibility Audit Checklist

Framework-agnostic craft checklist distilled from production web-interface standards. Flag real violations in `file:line` format; never invent churn outside the reviewed scope.

---

## 1. Accessibility & Semantic HTML
- Icon-only buttons have explicit `aria-label` (or visually hidden text).
- Form inputs have associated `<label>` (never rely on `placeholder` alone as a label).
- Native `<button>` for actions, `<a href>` for navigation (never clickable `<div>`/`<span>` without full keyboard/role parity).
- Decorative icons have `aria-hidden="true"`.
- Async status updates, toasts and inline errors use `aria-live="polite"` (or `role="alert"` for critical failures).
- Headings follow logical order (`h1` → `h2` → `h3`) with no skipped levels for visual sizing; use one `<h1>` per page.
- Skip-to-content link present on pages with repeated top navigation; semantic landmarks (`<main>`, `<nav>`, `<header>`, `<footer>`) used cleanly.
- Page `<title>` reflects current route/context.
- Contrast meets WCAG AA (`>= 4.5:1` body, `>= 3:1` large text & UI borders/focus rings; prefer APCA when available).

## 2. Focus & Keyboard Navigation
- Every interactive control has a crisp `:focus-visible` indicator drawn immediately (no fade-in transition).
- Never strip `outline: none` without an explicit replacement focus ring.
- Modals, dialogs and drawers trap focus while open, close on `Escape`, and restore focus to their trigger on close.
- Focused elements are never hidden underneath fixed/sticky headers (`scroll-margin-top` set on anchor targets and focusable sections).
- No positive `tabindex` (`tabindex="1"`, etc.); use natural DOM order or roving `tabindex` (`0`/`-1`) for composite widgets (tabs, toolbars, menus).
- Arrow keys navigate tabs, radio groups, menus and listboxes cleanly.

## 3. Forms & Validation
- Never pre-disable the submit button on incomplete forms; allow submit to reveal validation errors.
- Never block typing (even numeric fields accept input and validate clearly) and never block paste (`onPaste` + `preventDefault`).
- Validate on submit (clear errors on fix), bind field errors via `aria-describedby`, and move focus to the first invalid field.
- Trim leading/trailing whitespace from IME/autocomplete entries before rejecting.
- Inputs use `>= 16px` font size on mobile; never set `user-scalable=no` or `maximum-scale=1`.
- Set `type`, `inputMode`, `autoComplete`, `spellCheck={false}` (emails, codes, usernames) and `enterKeyHint` appropriately.
- Destructive actions require confirmation or offer immediate Undo.
- Unsaved form changes warn before navigation/close.
- Submit button keeps stable width and shows honest pending state while in flight; prevents double-submit.
- Validation recovery works cleanly: fixing an invalid field clears its error on blur/submit and revisiting the step never shows stale error markers.

## 4. Layout, Overflow & Content Handling
- Flex children that truncate text set `min-w-0` (`min-width: 0`).
- Grid tracks with variable content use `minmax(0, 1fr)` instead of bare `1fr` where overflow can blow out the track.
- Long unbroken strings (emails, URLs, German compounds) use `overflow-wrap: anywhere` or deliberate truncation; avatars/badges/icons inside flex rows set `flex-shrink: 0`.
- Never truncate numbers, currency amounts, dates or critical IDs; middle-truncate file names, paths and hashes.
- No unintended horizontal scroll at `320px`, `390px`, `768px`, `1024px`, `1440px`.
- Dialogs/modals and full-height panels handle overflow gracefully (`overscroll-behavior: contain`, scrollable body, sticky header/footer).
- Interactive targets meet `44×44px` on touch and `>= 40×40px` on desktop without overlapping adjacent extended hit areas.

## 5. Surfaces, Typography & Images
- Nested radii are concentric (`outer = inner + padding`, escape hatch `> 24px`).
- Elevation declared once (border OR layered shadow — never heavy border + wide shadow).
- Images/avatars on matching backgrounds use pure black/white inset `outline` (`outline-offset: -1px`), explicit `width`/`height` or `aspect-ratio` (prevents CLS), `object-fit: cover`, and descriptive `alt` (or `alt=""` if decorative).
- Above-the-fold hero images are eager/priority-loaded; below-the-fold images use `loading="lazy"`.
- `tabular-nums` applied to live counters, timers, numeric table columns and changing prices.
- `text-wrap: balance` on headings, `text-wrap: pretty` on short copy, `~65ch` max width on prose.
- Root-only font smoothing; never override an established project font family without redesign authority.

## 6. Dark Mode, Touch, Drag & Cross-Platform
- `color-scheme: dark` set on `<html>` in dark themes; native `<select>` has explicit `background-color` and `color` (fixes Windows dark-mode bug).
- Every `:root` color override has a matching dark-mode value.
- Hover styles gated inside `@media (hover: hover) and (pointer: fine)`.
- Desktop rubber-banding disabled (`overscroll-behavior: none` inside `@media (pointer: fine)`) while preserving mobile pull-to-refresh on standard pages.
- During active drag operations: disable `user-select` and mark non-target regions `inert` so accidental text selection and hover highlights cannot trigger.
- `touch-action: manipulation` on buttons/links; `touch-action: pan-y` on horizontal carousels.

## 7. Motion, Hydration & i18n
- Zero `transition: all` / `transition-all`; animate compositor properties (`transform`, `opacity`, `clip-path`).
- No `scale(0)` on surface entrances; popovers scale from trigger origin.
- `prefers-reduced-motion` degrades motion gently (no global `0.01ms !important` kill).
- Continuous loops `> 5s` expose a pause control; loading indicators use `150–300ms` show-delay and `300–500ms` min visible duration.
- No scroll-reveal content trapped at `opacity: 0` when JS is disabled or observer does not fire.
- Brand names, code tokens and technical identifiers wrapped in `translate="no"` where browser auto-translation would corrupt them.
- Dates, numbers and currencies formatted with `Intl.DateTimeFormat` / `Intl.NumberFormat`; pluralization uses `Intl.PluralRules`; grapheme slicing (initials, truncation) uses `Intl.Segmenter` instead of `.charAt(0)` / `.slice(0, 1)`.
- Dynamic client-only values (timestamps, locale strings) avoid SSR hydration mismatch.
- Large lists (`> 100` complex rows) virtualized; no layout-thrashing DOM reads inside write loops.
