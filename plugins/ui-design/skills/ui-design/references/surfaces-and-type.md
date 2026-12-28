# Surfaces, Alignment, Shadows & Typography

## Table of Contents
- [1. Concentric Border Radius](#1-concentric-border-radius)
- [2. Optical Over Geometric Alignment](#2-optical-over-geometric-alignment)
- [3. Shadows for Elevation, Borders for Structure](#3-shadows-for-elevation-borders-for-structure)
- [4. Neutral Inset Image Outlines](#4-neutral-inset-image-outlines)
- [5. Minimum Hit Areas & Collision Rule](#5-minimum-hit-areas--collision-rule)
- [6. Typography Rendering & Scale](#6-typography-rendering--scale)
- [7. Dark Mode, Light Surface Separation & Deterministic Contrast](#7-dark-mode-light-surface-separation--deterministic-contrast)
- [8. Compact Telemetry & Live Status Widgets](#8-compact-telemetry--live-status-widgets)

Concrete visual-craft details that separate polished interfaces from default templates. Adapt syntax to the project's existing styling system (Tailwind, plain CSS, CSS Modules, etc.).

---

## 1. Concentric Border Radius

Nested rounded surfaces must share a center so curves run parallel instead of pinching at the corners:

```
outerRadius = innerRadius + padding
```

- Example: outer card `rounded-2xl` (`16px`) with `p-2` (`8px`) -> inner thumbnail/panel `rounded-lg` (`8px`).
- **Escape hatch:** when padding between container and child exceeds `24px`, treat them as separate visual planes and pick each radius independently from the stated scale.

## 2. Optical Over Geometric Alignment

Geometric centering often looks off-balance to human eyes. Adjust by `1-2px` when perception beats math:
- **Display text left edge:** apply `margin-inline-start: -0.05em` on `>= 48px` display headlines so capital stems align optically flush with body copy below instead of looking indented by font sidebearings.
- **Icon + label buttons:** reduce padding on the icon side by `2px` relative to the text side (e.g., `pl-3.5 pr-4` when icon is on the left, `pl-4 pr-3.5` when icon is on the right).
- **Play triangles & right-heavy glyphs:** nudge `margin-left: 2px` inside circular buttons so the visual mass sits at center.
- **Asymmetric icons (stars, carets, chevrons):** fix the SVG `viewBox` or path offset first; fall back to `1px` margin nudge only if you cannot edit the SVG.
- **Button cap-height centering:** if using `text-box: trim-both cap alphabetic`, apply it to an inner `display: block` `<span>`, never directly on an `inline-flex` button.

## 3. Shadows for Elevation, Borders for Structure

Declare elevation **once** - never stack a heavy 1px solid border under a wide soft shadow.

- **OKLCH Tonal Surface Ladder:** separate hierarchy through calibrated luminance steps with tightly tapered neutral chroma (`C <= 0.0045` on light surfaces) instead of pure `#000`/`#fff` or heavy borders. In **flat / shadowless light themes** (where blurred drop shadows are forbidden on inline surfaces), use the **bright neutral sweet spot** (`L* 95.8-96.5`, `delta-L* >= 3.5`, e.g., `#f3f4f6`) for hairline-bordered cards so cards survive TN/VA glare without turning the page overcast, and reserve `delta-L* >= 5.0` (`#e9ebee`) for borderless trays and active nav pills. Where blurred shadows are banned, a **zero-blur 1px bottom contact ledge** (`box-shadow: 0 1px 0 rgba(24, 26, 31, 0.05)`) seats white cards crisply with zero halo:
  ```css
  :root {
    --brand-h: 260; /* replace with product hue */
    --surface-0: oklch(0.967 0.003 var(--brand-h)); /* bright neutral canvas (#f3f4f6, L* 96.2) */
    --surface-1: oklch(0.940 0.004 var(--brand-h)); /* borderless tray / active pill (#e9ebee) */
    --surface-2: oklch(1.000 0.000 0);              /* raised data card / table row / input (#fff) */
    --dark-0:    oklch(0.145 0.008 var(--brand-h)); /* dark canvas (never #000) */
    --dark-1:    oklch(0.185 0.009 var(--brand-h)); /* dark card / sidebar */
    --dark-2:    oklch(0.230 0.010 var(--brand-h)); /* dark popover / elevated panel */
  }
  ```
- **Light mode elevated surfaces (cards, popovers, dropdowns):** use a 3-layer neutral shadow (crisp 1px ring + subtle lift + ambient depth) instead of a flat border:
  ```css
  --shadow-surface:
    0px 0px 0px 1px oklch(0 0 0 / 0.06),
    0px 1px 2px -1px oklch(0 0 0 / 0.06),
    0px 2px 4px 0px oklch(0 0 0 / 0.04);
  --shadow-surface-hover:
    0px 0px 0px 1px oklch(0 0 0 / 0.08),
    0px 1px 2px -1px oklch(0 0 0 / 0.08),
    0px 2px 4px 0px oklch(0 0 0 / 0.06);
  ```
- **Dark mode elevated surfaces & machined top bevel:** ambient shadows vanish on dark grounds. Define edges with a crisp hairline ring or a machined top-edge inset highlight paired with tight contact occlusion and ambient shadow:
  ```css
  --shadow-surface-dark: 0 0 0 1px oklch(1 0 0 / 0.08);
  --shadow-surface-dark-hover: 0 0 0 1px oklch(1 0 0 / 0.13);
  --shadow-raised-dark:
    inset 0 1px 0 0 rgba(255, 255, 255, 0.10),
    0 1px 2px rgba(0, 0, 0, 0.45),
    0 8px 24px -4px rgba(0, 0, 0, 0.35);
  ```
  Avoid four stacked near-black layers (page -> card -> panel -> inner UI); give elevated panels clear luminance contrast via `--dark-0/1/2`.
- **Keep solid borders for:** dividers, table cells, form inputs (accessibility contrast), selected states, and focus rings.
- **Hue consistency:** on non-neutral backgrounds, tint borders, shadows and muted text slightly toward the ground's hue instead of neutral gray.

## 4. Neutral Inset Image Outlines

Photos, avatars and media thumbnails whose edges match the page background bleed invisibly into the layout. Add a subtle **pure black or white** inset outline:

```css
/* Light mode */
outline: 1px solid oklch(0 0 0 / 0.1);
outline-offset: -1px;

/* Dark mode */
outline: 1px solid oklch(1 0 0 / 0.1);
outline-offset: -1px;
```
Tailwind: `outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10`.

- **Why pure black/white, never slate/zinc/accent:** tinted outlines pick up the surrounding color and look like dirt around the photo edge.
- **Why `outline` with `-1px` offset:** preserves exact image box dimensions with zero layout shift.

## 5. Minimum Hit Areas & Collision Rule

- **Touch / mobile:** minimum `44x44px` interactive target.
- **Dense desktop toolbars:** minimum `40x40px` (never smaller than `32x32px` when adjacent to another control).
- Extend small visual icons cleanly with a centered pseudo-element (`position: relative` on the control; `::after` centered at `44x44px`).
- **Collision rule:** never allow two adjacent controls' extended hit areas to overlap. Shrink extended pseudo-elements to the largest non-overlapping size.

## 6. Typography Rendering & Scale

- **Inverse Tracking Ladder:** tighten tracking and line-height as size increases; open tracking on uppercase micro labels:
  - **Display (`>= 36px`):** tracking `-0.03em` to `-0.04em` (hard floor `-0.04em` so glyphs never collide), line-height `0.95-1.1`.
  - **Body (`15-17px`):** tracking `0` to `-0.01em`, line-height `1.5-1.6`, measure `60-68ch`.
  - **Uppercase micro labels (`11-12px`):** tracking `+0.08em` to `+0.14em`, weight `500-600`.
- **Zero-Shift Interactive Typography:** never mutate `font-weight` on `:hover` or `.active` (widening glyphs shifts neighboring links/tabs horizontally). Keep weight constant and shift color/opacity, or reserve bold width with a hidden pseudo-element:
  ```css
  .nav-item::after {
    content: attr(data-label);
    font-weight: 600;
    height: 0;
    visibility: hidden;
    overflow: hidden;
    display: block;
    pointer-events: none;
  }
  ```
- **Wrapping:**
  - `text-wrap: balance` on headings and short callouts (`<= 6` lines Chromium / `<= 10` Firefox).
  - `text-wrap: pretty` on short-to-medium paragraphs, captions and UI copy.
  - Default wrapping on long body copy (`10+` lines) and code blocks (avoid perf overhead).
- **Font smoothing:** set `-webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;` **once at root (`html`/`body`)**, never selectively per component (mixed smoothing makes neighboring text look mismatched).
- **Tabular numerals (`font-variant-numeric: tabular-nums`):**
  - **Use on:** counters, timers, live metrics, financial/data table columns, progress percentages, timestamps that update.
  - **Skip on:** static display headlines, phone numbers, postal codes, version strings (note: in fonts like Inter, `tabular-nums` alters the glyph shape of `1`).
- **Prevent gradient banding:** when fading text/content into dark surfaces, test for CSS mask banding; prefer multi-stop eased gradients (`0%`, `19%`, `34%`, `47%`, `56.5%`, `65%`, `73%`, `80.2%`, `86.1%`, `91%`, `95.2%`, `98.2%`, `100%`) over harsh 2-stop linear fades.

## 7. Dark Mode, Light Surface Separation & Deterministic Contrast

- **Set `color-scheme: dark` on `<html>`** for dark themes (fixes native scrollbars, date pickers and controls), and explicitly style `<select>` `background-color` + `color` to avoid Windows white-on-white dark-mode bugs.
- **`:root` token pairing pitfall:** if you override any color token on `:root`, pair it with a dark-mode override too - a light-theme `:root` ink override leaks onto dark surfaces and produces dark-on-dark text.
- **Three-axis dark-mode typography compensation:** light text on dark backgrounds blooms optically. Compensate gently across all three axes: slightly more line-height, a touch more letter-spacing (`+0.005em` to `+0.01em`), and avoiding ultra-thin weights (`< 400` on body).
- **Modern anti-"2000s ERP" light-mode doctrine (4 laws):**
  1. **Max 2 primary shell planes:** pick either **Pattern A** (unified tinted chrome `#f7f7f8` + `#ffffff` canvas) OR **Pattern B** (unified `#ffffff` topbar + sidebar framing a bright neutral `#f3f4f6` canvas + `#ffffff` cards). Never stack 3-4 competing mid-grays across topbar, sidebar, canvas, and trays, and never darken the root light canvas below `L* 95.5` (overcast gray cliff).
  2. **High-lightness chroma taper:** cap light neutral surfaces at `OKLCH C <= 0.005` and structural borders/active pills at `C <= 0.008`. Never copy dark-mode blue-graphite chroma (`C = 0.011-0.025`) straight into light mode - at `L* > 90`, steel-blue chroma reads as dated Windows XP / 2003 ERP chrome.
  3. **Accurate WCAG SC 1.4.11 role splitting:** reserve `>= 3.0:1` resting borders strictly for form entry controls (`<input>`, `<textarea>`, `<select>`, checkboxes, radios) where the border defines the interactive hit target. Text-labeled secondary/toolbar buttons are normatively exempt under SC 1.4.11; style them with `1.45:1-2.00:1` resting borders + `#ffffff` surface + crisp `>= 4.5:1` ink + fill-led hover transitions so toolbars stay calm instead of turning into a dark wireframe cage.
  4. **Quiet data-table headers (`thead`):** tint `thead` lighter than `--bg` (`L* 97-98`, `dL* 2.2-3.0` off `#ffffff`, e.g., `#f6f7f9`), set header copy to muted `12px` `600`-weight ink (`>= 5.5:1`, `APCA Lc >= 75` on `thead`), and separate `tbody` rows with translucent `border-subtle` hairlines (`~1.18:1`).
- **Multi-panel hardware resilience (OLED, IPS, VA, TN, mobile glare):** high-contrast OLED/Retina dev laptops mask low-contrast failures. Office VA monitors suffer off-axis gamma shift; budget TN panels wash out all grays above ~`#f6f7f8` when tilted; bright office/outdoor glare lifts luminance by ~5%. Validate every token pair both at calibrated sRGB **and** under degraded display math (`gamma = 1.8`, `glare = 0.05`).
- **Role-calibrated deterministic contrast floors** (verify with `scripts/contrast-audit.mjs`, never eyeball):

| Role | Nominal floor (calibrated sRGB) | Ceiling / Anti-2000s guard | Degraded floor (`gamma=1.8`, `glare=0.05`) |
|---|---|---|---|
| `text` (12-17px body) | WCAG `>= 4.5:1`, APCA `|Lc| >= 75` (warn `60-74`) | - | WCAG `>= 3.3:1` |
| `text-muted` (labels, metadata, `thead`, links) | WCAG `>= 4.5:1` on `--panel`, `--surface-muted`, and `--bg`, APCA `|Lc| >= 60` | - | WCAG `>= 3.2:1` |
| `control-border` (entry controls ONLY: inputs, selects, textareas, checkboxes; SC 1.4.11) | WCAG `>= 3.0:1` on `--panel` and `--bg` | - | WCAG `>= 2.2:1` |
| `button-border` (text-labeled secondary/toolbar buttons; SC 1.4.11 exempt) | WCAG `>= 1.45:1`, APCA `|Lc| >= 20` | Warn if `> 2.30:1` or `OKLCH C > 0.008` | WCAG `>= 1.30:1` |
| `border` (cards, tables, shell dividers in flat UI) | WCAG `>= 1.32:1`, APCA `|Lc| >= 16`, CIELAB `dL* >= 10.5` | Warn if `> 1.85:1` or `OKLCH C > 0.008` | WCAG `>= 1.22:1` |
| `border-subtle` (table row hairlines, internal rules) | WCAG `>= 1.15:1`, CIELAB `dL* >= 6.0` | - | WCAG `>= 1.10:1` |
| `surface-bordered` (light canvas vs bordered `#fff` card) | CIELAB `dL* >= 3.5`, OKLCH `dL >= 0.030` | Warn if `L* < 95.5` or `OKLCH C > 0.005` | CIELAB `dL* >= 2.5` |
| `surface-borderless` (Kanban trays, active nav pills) | CIELAB `dL* >= 5.0`, OKLCH `dL >= 0.044` | Warn if `OKLCH C > 0.006` | CIELAB `dL* >= 3.5` |
| `surface-tint` (hairline-bounded `thead`, recessed summary wells) | CIELAB `dL* >= 2.2`, OKLCH `dL >= 0.019` | Warn if `OKLCH C > 0.005` | CIELAB `dL* >= 1.6` |

- **Run the deterministic auditor** (zero dependencies; supports `--suggest` OKLCH binary search for nearest passing hex):
  ```bash
  node "${CLAUDE_SKILL_DIR}/scripts/contrast-audit.mjs" --tokens path/to/_themes.scss --theme light --suggest
  node "${CLAUDE_SKILL_DIR}/scripts/contrast-audit.mjs" --pair "#f3f4f6:#ffffff:surface-bordered" --pair "#d0d3d8:#ffffff:button-border" --json
  ```
- **OKLCH contrast tuning:** when deriving `--muted` or `--accent-ink` tokens, mix toward `--ink` (in OKLCH) until contrast clears the table above on **both** `--bg` and `--surface`. Taper chroma as lightness approaches extremes (`L > 0.9` or `L < 0.2`) so pastel highlights and dark fills never look muddy or neon.

## 8. Compact Telemetry & Live Status Widgets

Real operational telemetry (latency readouts, queue depth, health strips, active build indicators) must stay calm and legible, never imitating the banned Dark Dev Tool pulsing-dot cliché:

- **Zero-CLS numeric stability:** pair `font-variant-numeric: tabular-nums` with an explicit `ch` `min-width` and right alignment (e.g., `min-w-[5ch] text-right` / `min-width: 5ch; text-align: right;`) so transitions like `99ms -> 100ms` never jolt adjacent pills or buttons.
- **Static crisp semantic dot at steady state:** render a clean `6-8px` solid dot for settled health states (`Operational`, `Paused`, `Degraded`). Animate **only** on real state transitions or an active in-progress stream, respecting `prefers-reduced-motion` and the `> 5s` pause control rule.
- **Accessible live updates:** put `aria-live="polite"` + `aria-atomic="true"` on discrete state-change summaries (`Operational` -> `Degraded`) only - **never** attach `aria-live` to high-frequency numeric ticks (`req/s`, `ms`, byte counters) that flood screen readers.
- **Inline micro-sparklines & digit rolls:** set `vector-effect="non-scaling-stroke"` on SVG paths so 1px strokes stay razor-sharp across responsive widths; use vertical digit rolls strictly on low-frequency updates (`>= 2s` cadence), never on streaming counters.
