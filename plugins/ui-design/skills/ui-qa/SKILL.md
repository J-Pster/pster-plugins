---
name: ui-qa
description: Hands-on UI resilience testing combining adversarial worst-case realistic data stress testing (break-ui), an executable Playwright/CDP Cumulative Layout Shift (CLS) hunter with Slow-4G throttling and red-outline before/after video comparison (cls-capture.cjs), and real-browser verification for scroll-reveal traps, Tab-walk focus visibility, mobile 320px/390px collisions and form validation recovery. Use when stress-testing a screen, hunting layout shifts or verifying rendered UI edge cases before shipping, or when the user says "quebra minha UI", "testa casos extremos", "corrige layout shift", "caça CLS", "pula quando carrega", "verifica no navegador", "break my UI", "stress test UI", "fix layout shift", "check CLS", "verify responsive UI".
---

# UI QA

> **Paths:** commands below use `${CLAUDE_SKILL_DIR}` for this skill's own folder. Claude Code expands it automatically. In any other agent, replace `${CLAUDE_SKILL_DIR}` with the folder this `SKILL.md` was loaded from (for example `~/.agents/skills/ui-qa`).

Happy-path data hides 80% of real UI bugs. Use the right mode below for the problem at hand:

- **Mode A — Break UI (Adversarial Data Stress Test):** feed realistic worst-case data into the UI to expose overflow, clipping, broken initials, layout collisions and pluralization bugs → read `references/break-catalog.md`.
- **Mode B — Hunt & Prove CLS Fixes (Layout Shift):** record Slow-4G + 4× CPU videos with red outlines on every moving element, fix the root causes, and prove zero shifts with side-by-side before/after video → read `references/cls-catalog.md` and run `scripts/cls-capture.cjs`.
- **Mode C — Real-Browser Rendering & A11y Verification:** run mechanized headless probes (`scripts/render-probes.cjs`) for pixel-behind contrast, real Tab-walk `:focus-visible` ring contrast, `elementFromPoint` text occlusion, and `375px` spill/table clipping, plus check scroll-reveal traps, loaded fonts and form validation recovery → read `references/browser-checks.md`.

---

## Mode A: Break UI Workflow

1. Read `references/break-catalog.md`.
2. **Never use nonsense strings like `"aaaaaaaaaa"`.** Use realistic production-grade worst-case inputs (multi-part names, stacked Vietnamese diacritics, ZWJ emoji, 30-character German compound words, long emails, extreme `4000×200` / `200×4000` images, `0` / `1` / `1,000+` items, `320px` viewport, `200%` zoom, RTL).
3. Wire a **dev-only** fixture/toggle (never shipped to production bundles) so you can flip between Normal, Empty, Long/Overflow, Extreme Media and Error states without editing mock data by hand.
4. Fix every failure at the layout/formatting layer (`min-w-0`, `flex-shrink: 0`, `overflow-wrap: anywhere`, `Intl.Segmenter`, `Intl.PluralRules`, deliberate truncate/wrap/middle-truncate rules), then remove temporary debug scaffolds when done.

---

## Mode B: CLS Hunter Workflow

Requires `playwright-core`, Chrome/Chromium, and optionally `ffmpeg` for side-by-side comparison videos.

1. Create a small local config (e.g. `shifts.config.cjs`, keep out of git):
   ```js
   module.exports = {
     baseURL: 'http://localhost:3000',
     routes: ['/', '/dashboard', '/settings'],
     network: 'slow4g', // 'slow4g' | '3g' | false
     settle: 3000,
     // Optional authenticated session (captured via `login` subcommand — passwords never touch the agent)
     // storageState: 'auth.json',
     // Optional interactive flows:
     // flows: { 'submit-invalid': { route: '/settings', steps: async (page) => { ... } } }
   };
   ```
2. Record **before** (if login is required, run `login` first so the human signs in directly in the browser):
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/cls-capture.cjs" run shifts.config.cjs before
   ```
   Output goes to `out/layout-shift/before/report.md` + `report.json` + `.webm` videos with red boxes flashing around every moving element.
   - Note: elements in `report.md` are named strictly by CSS selector path, never by inner text, to avoid prompt injection from untrusted page content.
   - Prioritize any shift marked **`moved an interactive element`** (causes user mis-taps — highest severity).
3. Fix each shift using `references/cls-catalog.md`.
4. Record **after** and generate side-by-side MP4 proofs:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/cls-capture.cjs" run shifts.config.cjs after
   node "${CLAUDE_SKILL_DIR}/scripts/cls-capture.cjs" compare before after
   ```
5. Verify `CLS = 0` (or near-zero with zero interactive shifts) on both desktop (`1440×900`) and mobile (`390×844`) and clean up temporary config/output files.

---

## Mode C: Real-Browser Verification Workflow

1. Run the mechanized Playwright render probes against URLs, local `.html` files, or your `shifts.config.cjs`:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/render-probes.cjs" http://localhost:3000/dashboard
   # Or reuse a CLS config / auth state and emit JSON:
   node "${CLAUDE_SKILL_DIR}/scripts/render-probes.cjs" shifts.config.cjs --storage-state auth.json --json
   ```
   Reports land in `out/render-probes/report.md` + `report.json` (elements are named strictly by CSS selector path, never inner text). Checks:
   - Text vs effective background, gradient stops, and pixel-behind contrast (`1440×900` and `375×812`).
   - Real keyboard `Tab`-walk checking `:focus-visible` visibility, `>= 3:1` ring contrast, and sticky-header occlusion.
   - `elementFromPoint` text-occlusion and `prefers-reduced-motion: reduce` hidden-content traps.
   - `375px` viewport horizontal spill (even behind `overflow-x: clip`), off-screen `<table>` columns, and dropped desktop text.

2. Read `references/browser-checks.md` and verify the remaining manual/device checks against the running app before signing off:
   - Font-load (`document.fonts`) and broken-image/blank-canvas check.
   - Full form validation recovery cycle (`invalid -> fix -> blur/submit -> navigate away -> return`).
   - Native simulator/emulator dark mode & dynamic font scale checks when touching mobile.
