---
name: ui-qa
description: Hands-on UI resilience testing combining adversarial worst-case realistic data stress testing (break-ui), an executable Playwright/CDP Cumulative Layout Shift (CLS) hunter with Slow-4G throttling and red-outline before/after video comparison (cls-capture.cjs), and real-browser verification for scroll-reveal traps, Tab-walk focus visibility, mobile 320px/390px collisions and form validation recovery. Use when stress-testing a screen, hunting layout shifts or verifying rendered UI edge cases before shipping, or when the user says "quebra minha UI", "testa casos extremos", "corrige layout shift", "caça CLS", "pula quando carrega", "verifica no navegador", "break my UI", "stress test UI", "fix layout shift", "check CLS", "verify responsive UI".
---

# UI QA

> **Paths:** commands below use `${CLAUDE_SKILL_DIR}` for this skill's own folder. Claude Code expands it automatically. In any other agent, replace `${CLAUDE_SKILL_DIR}` with the folder this `SKILL.md` was loaded from (for example `~/.agents/skills/ui-qa`).

Happy-path data hides 80% of real UI bugs. Use the right mode below for the problem at hand:

- **Mode A — Break UI (Adversarial Data Stress Test):** feed realistic worst-case data into the UI to expose overflow, clipping, broken initials, layout collisions and pluralization bugs → read `references/break-catalog.md`.
- **Mode B — Hunt & Prove CLS Fixes (Layout Shift):** record Slow-4G + 4× CPU videos with red outlines on every moving element, fix the root causes, and prove zero shifts with side-by-side before/after video → read `references/cls-catalog.md` and run `scripts/cls-capture.cjs`.
- **Mode C — Real-Browser Rendering & A11y Verification:** check scroll-reveal traps, real Tab-walk focus occlusion under sticky headers, mobile `320px`/`390px` collisions, loaded fonts and form validation recovery → read `references/browser-checks.md`.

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

Read `references/browser-checks.md` and run the applicable checks against the running local app before signing off:
- Hidden-content check (no-JS + disabled `IntersectionObserver` + `prefers-reduced-motion`).
- Real `Tab`-walk checking `:focus-visible` contrast (`>= 3:1`) and zero occlusion behind sticky headers.
- Mobile `390px` and `320px` check (remembering headless Chrome's `<500px` `--window-size` crop quirk).
- Font-load and broken-image/blank-canvas check.
- Full form validation recovery cycle (`invalid -> fix -> blur/submit -> navigate away -> return`).
