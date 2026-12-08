# Real-Browser & Device Verification Checks

Concrete verification recipes that catch bugs static code inspection misses.

Run the automated probe suite first (requires `playwright-core` and Chrome/Chromium):

```bash
node "${CLAUDE_SKILL_DIR}/scripts/render-probes.cjs" http://localhost:3000 --fail-on fail
# Flags: --json, --out <dir>, --storage-state <file>, --fail-on fail|warn|never, --tabs <n>
```

> **Paths:** `${CLAUDE_SKILL_DIR}` resolves to this skill's folder in Claude Code; replace it with the `ui-qa` folder path in other agents.

It automates checks 1–3 below (`contrast`, `focus-ring`, `text-occlusion`, `mobile-spill`) and writes `out/render-probes/report.md` + `report.json`. Use the recipes below to inspect failures and verify checks 4–6.

---

## 1. Scroll-Reveal Trap Check (`hidden-content`)
Ensure no above- or below-the-fold content is stranded at `opacity: 0` when reveal scripts fail or stall:
- Reload with `prefers-reduced-motion: reduce` emulated → every section must render immediately at `opacity: 1`.
- Reload with `IntersectionObserver` neutered (or JS disabled on content/marketing pages) → primary content must remain readable, never invisible.

## 2. Real Keyboard `Tab` Walk (`focus-visible` & `focus-hidden`)
Press `Tab` across every interactive control on the page:
- Verify the active element shows a visible focus ring (`>= 3:1` contrast against adjacent pixels) drawn on frame 1 (no fade-in).
- Verify `element.getBoundingClientRect().top` is **below** any fixed/sticky header bottom edge (`focus-hidden` bug → fix with `scroll-margin-top`).
- Verify `Escape` closes open dialogs/popovers and restores focus cleanly to the triggering button.

## 3. Mobile Viewport & Headless Chrome `< 500px` Quirk
Test at **`390×844`** (standard phone) and **`320×568`** (compact phone / 200% zoom proxy):
- **Headless Chrome quirk:** raw CLI `--window-size=390,844` in headless Chrome may clamp layout width near `500px` and crop instead of laying out at `390px`. Always use CDP `Emulation.setDeviceMetricsOverride` / Playwright `viewport: { width: 390, height: 844 }` (or a `390px`-wide iframe harness when using raw headless screenshot CLI).
- Assert `document.documentElement.scrollWidth <= window.innerWidth` (zero unintended horizontal overflow).
- Inspect fixed bottom bars and sticky headers for collisions covering buttons or form inputs.
- Check interactive bounding boxes: flag touch targets `< 44px`, and fail controls `< 32px` sitting within `8px` of a sibling control.

## 4. Visual Asset & Webfont Integrity
- **Fonts:** check `document.fonts` after `document.fonts.ready` to confirm declared custom font families actually reached `status === "loaded"` (catches typos, CORS blocks, or dead URLs).
- **Images:** confirm every visible `<img>` has `complete === true && naturalWidth > 0`.
- **Canvas / WebGL:** if the UI renders charts or shaders, confirm the canvas draws non-blank pixels and test fallback behavior when WebGL context creation fails (`getContext('webgl2') -> null`). Keep concurrent live WebGL contexts `<= 4`.

## 5. Form Validation Recovery Cycle
Never test only the happy path or only the error state — run the full cycle:
1. Submit empty or invalid input → verify clear error message appears, is linked via `aria-describedby`, and focus moves to the first invalid field.
2. Correct the value and blur/submit → verify the error message AND red error border/icon disappear completely.
3. Navigate away (previous step / another tab) and return → verify no stale error banner or orphaned red field border lingers.

## 6. Native Mobile Simulator / Emulator Checks
- **iOS Simulator:**
  - Dark mode toggle: `xcrun simctl ui booted appearance dark` (and `light`)
  - Dynamic Type: test largest accessible text sizes in Settings / Environment Overrides for clipping or overlap.
- **Android Emulator:**
  - Night mode toggle: `adb shell cmd uimode night yes` (and `no`)
  - Large font scale: `adb shell settings put system font_scale 1.3` (reset to `1.0` after testing).
