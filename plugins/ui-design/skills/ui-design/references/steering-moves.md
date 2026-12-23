# Steering Moves & Mobile-Native Baselines

Use these focused playbooks when adjusting an existing interface instead of starting from scratch.

---

## 1. Targeted Steering Moves

### Bolder (make it memorable without chaos)
- **Scope is sovereign.** "Everything else stays" is literal: do not churn unrelated layout or copy.
- **Make ONE decisive move completely, then quiet everything around it so the move is legible.** Pick one axis: typographic scale jump, bold color block/surface contrast, editorial grid asymmetry, or one signature focal artifact.
- **Skeleton test:** squint at the page - if you cannot name the single focal point in 2 seconds, you added noise instead of boldness.

### Quieter / Distill (remove visual noise)
- Strip every visual element that does not directly serve the primary task: decorative borders, redundant badges, repeated labels, unnecessary cards around already-grouped lists, icon tiles above every paragraph.
- Flatten nested containers to at most 2 levels; replace boxed borders with whitespace and typographic hierarchy.
- Collapse duplicate actions into one clear primary action + secondary ghost/text link.

### Polish (fix drift at the narrowest correct level)
Before editing CSS on an existing screen, classify every visual flaw into one of 4 causes:
1. **Missing token:** hardcoded hex/spacing/radius repeated across files → define or map to an existing design token.
2. **One-off implementation:** custom markup duplicating an existing shared primitive → replace with the shared component.
3. **Conceptual mismatch:** wrong component or surface mode for the job (e.g., modal used for a multi-step route) → fix the interaction model first, not its padding.
4. **Local defect:** alignment, spacing, contrast or state bug in one spot → fix locally.

Triage order: **1. Broken states & interactions → 2. Hierarchy & layout alignment → 3. Spacing & surface consistency → 4. Typography & icon precision → 5. Micro-motion & hover polish.**

### Clarify (tighten UX copy & feedback)
- Say each idea once; delete intros that merely paraphrase the heading.
- Use identical nouns across nav, headings, buttons and empty states - never vary wording for literary flair.
- Rewrite vague errors ("Something went wrong") into **what happened + what to do next** ("Could not save invoice - check your connection and try again").
- Empty states state what belongs here and give one concrete action to create the first item.

### Colorize (introduce color with deliberate commitment)
- **Calibrate by Visitor Mode:** keep `Operate` screens **Restrained** (`<= 10%` primary accent on neutral ground), while `Persuade` / `Experience` surfaces may intentionally choose **Committed** (`30-60%` saturated surface), **Full Palette** (`3-4` disciplined roles), or **Drenched** (surface-as-color) so colorization is deliberate rather than timid.
- Keep semantic colors (success/warning/danger/info) reserved strictly for real system status.
- In OKLCH, keep lightness contrast predictable across light/dark pairs and taper chroma near white (`L > 0.9`) and near black (`L < 0.2`).
- Never place raw neutral gray text directly on a saturated colored surface - use hue-tinted translucent ink or high-contrast pure white/near-black verified against `>= 4.5:1`.

---

## 2. Mobile-Web Native Feel Baseline

Apply this floor whenever building a web app or PWA used on phones:

1. **Viewport meta:**
   ```html
   <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
   ```
   Never add `user-scalable=no` or `maximum-scale=1`.
2. **Theme color (light & dark):**
   ```html
   <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
   <meta name="theme-color" content="#0b0b0c" media="(prefers-color-scheme: dark)" />
   ```
3. **Eliminate browser-y defaults:**
   ```css
   html {
     -webkit-text-size-adjust: 100%;
     -webkit-tap-highlight-color: transparent;
   }
   /* Prevent desktop rubber-banding; keep mobile pull-to-refresh on coarse pointers unless full app shell */
   @media (pointer: fine) {
     html { overscroll-behavior: none; }
   }
   ```
   For full-screen app shells (PWA/fixed-nav apps), set `overscroll-behavior: none` on `html, body` and `overscroll-behavior: contain` on inner scrollable panels/modals.
4. **Inputs `>= 16px`:** prevents iOS Safari automatic viewport zoom on focus.
5. **Fast tap response:** `touch-action: manipulation` on buttons and links (removes 300ms double-tap delay); `touch-action: pan-y` on horizontal carousels so vertical page scroll is never hijacked.
6. **Selection hygiene:** `user-select: none; -webkit-touch-callout: none;` on UI controls/tabs/toolbars **only** - never on `body` or readable content.
7. **Viewport units:** use `100dvh` for full-height app shells (adapts as address bar collapses) and `100svh` for static hero sections (prevents janky resize jump while scrolling).
8. **Safe areas:** respect `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` on fixed headers, bottom tab bars and floating action buttons.
9. **Hover gating:** wrap hover styles in `@media (hover: hover) and (pointer: fine)` so touch taps never leave stuck hover highlights.
10. **Press feedback:** give buttons/cards crisp `:active` feedback (`scale(0.97)`) and list rows a subtle background highlight (never scale list rows).
11. **Input keyboard types:** set `inputMode` (`numeric`, `decimal`, `email`, `tel`, `search`, `url`), `enterKeyHint` (`search`, `send`, `next`, `done`) and `autoComplete` on every form field.

---

## 3. Native iOS & Android Quick Floors

When working in native/Expo apps:
- **iOS (HIG):** respect safe areas and home indicator, support Dynamic Type without clipping, minimum `44×44pt` hit targets, prefer native navigation transitions and system sheets/pickers over web-style overlays, pair meaningful gestures with subtle `expo-haptics` (selection/impact/notification - never spam haptics on scroll). Verify dark mode and large text in Simulator: `xcrun simctl ui booted appearance dark`.
- **Android (Material 3):** minimum `48×48dp` touch targets, support edge-to-edge system bars (`WindowInsets`), predictive back gesture compatibility, ripple feedback on touch surfaces, respect system font scale (`1.3×`). Verify on emulator: `adb shell cmd uimode night yes` and `adb shell settings put system font_scale 1.3`.
