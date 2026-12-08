# Attribution & Third-Party Notices

This plugin synthesizes design-engineering principles, workflows and deterministic check patterns from the following open-source repositories. Where upstream scripts or patterns were adapted, their original copyright and license notices are preserved below.

## 1. Make Interfaces Feel Better
- **Repository:** https://github.com/jakubkrehel/make-interfaces-feel-better
- **License:** MIT — Copyright (c) 2026 Jakub Krehel
- **Adopted concepts:** Concentric border radius with >24px escape hatch, optical alignment offsets, OKLCH layered elevation shadows vs structural borders, neutral pure black/white inset image outlines, minimum hit areas with collision rule, icon stroke-to-text weight matching & RTL flip matrix, typography rendering (`balance`/`pretty`, root font smoothing, `tabular-nums`), contextual icon cross-fade, `AnimatePresence initial={false}` caveat, `static` press-scale opt-out, styling-system agnosticism, and structured review output (`quick`/`full`, Coverage table, Considered-but-Rejected table).

## 2. Emil Kowalski Design Engineering Skills
- **Repository:** https://github.com/emilkowalski/skills
- **License:** MIT — Copyright (c) 2026 Emil Kowalski
- **Adopted concepts & code:** Motion frequency gate, custom cubic-bezier curves, Apple/WWDC momentum projection & rubber-band physics, choreography rules (shrinking-gap stagger, `popLayout` exits, dynamic duration by delta), compositor performance & CSS-variable recalc storm diagnosis, safe animation removal hazards, mobile-web native baseline, Expo/Reanimated 4 patterns, adversarial UI stress-testing catalog (`break-ui`), divergent variant prototyping picker (`prototype`), and `cls-capture.cjs` (adapted from `skills/fix-layout-shift/scripts/shifts.cjs`, MIT).

## 3. Vercel Web Interface Guidelines & Agent Skills
- **Repositories:** https://github.com/vercel-labs/web-interface-guidelines and https://github.com/vercel-labs/agent-skills
- **License:** MIT — Copyright (c) 2025 Vercel Labs
- **Adopted concepts:** ~85 framework-agnostic web interface engineering, accessibility, form, hydration, dark-mode, i18n, touch/drag and SVG micro-rules, terse `file:line` audit format, and spatial view-transition semantics (hierarchical/ordered vs lateral navigation).

## 4. Impeccable
- **Repository:** https://github.com/pbakaus/impeccable
- **License:** Apache License 2.0 — Copyright (c) 2025 Paul Bakaus (with `ios.md` and `android.md` derived from `ehmo/platform-design-skills`, MIT)
- **Adopted concepts:** Visitor Modes (`Persuade` / `Operate` / `Read` / `Experience`), Visual Authority (`Preserve` / `Expand` / `Replace` / `Create`), `PRODUCT.md` vs post-build `DESIGN.md` separation, Refinement vs Redesign ("scope is sovereign"), Craft Floor & AI slop taxonomy (including reflex fonts and model-prior awareness), Nielsen 10 Heuristics (0–4 with `n/a` renormalization), 5 testing personas, Cowan <=4 cognitive load checklist, 4-way drift classification before polishing, dark-mode 3-axis typography compensation, hover-on-child-not-container rule, filmstrip motion failure modes, fresh-eyes finish disposition, and iOS/Android native checklists.
- **Notice:** Significant portions of conceptual vocabulary and heuristics in `ui-design`, `ui-motion` and `ui-review` were distilled and rewritten from Impeccable under the Apache License 2.0 (http://www.apache.org/licenses/LICENSE-2.0).

## 5. UIZZE / Anti UI Slop & Appllama Skills
- **Repository:** https://github.com/uizze/uizze (incorporating `Appllama/appllama-skills`, Copyright (c) 2026 Antmind Ventures Private Limited, MIT)
- **License:** MIT (root, `image-to-ui`, `codex-finish-gate`, Appllama) and Apache License 2.0 (`anti-ui-slop`)
- **Adopted concepts & code:** Deterministic finish-gate linter design (`ui-slop-check.mjs`, inspired by `count-finish.mjs` with SVG-stripped hue counting, cross-file duplicate CTA-per-intent detection, inert-control and missing-state checks), separate-context critic protocol (unanchored pass, 5-level priority cascade, 1 finding per round, max 3 rounds, keep best candidate not last), `UI_CONTRACT.md` & "category default vs predictable opposite" discipline, headless Chrome `<500px` iframe quirk, form validation recovery cycle, 1:1 `image-to-ui` workflow, and Appllama's 9 anti-slop laws and Navigation Laws.

## 6. Taste Skill
- **Repository:** https://github.com/Leonxlnx/taste-skill
- **License:** MIT — Copyright (c) 2026 Leonxlnx
- **Adopted concepts:** Second-generation AI copy anti-slop tells (placeholder cast, invented stat strips, virtue-word slop, over-correction traps), OKLCH auto-contrast token calculation, two-box nesting limit, dark-mode surface elevation contrast, and CDP verification patterns (`hidden-content` scroll-reveal traps, real Tab-walk `focus-hidden` under sticky headers, mobile collision checks, `font-load`).

## 7. affectUI
- **Repository:** https://github.com/flohoeller/affectui
- **License:** MIT — Copyright (c) 2026 Florian Höller (adfects)
- **Adopted concepts:** AI/agent UI restraint rules: wait-time threshold (`<1s` -> no loader), honest phase labels, one animated item per area, nothing jumps (swap text in place), quiet colors (status badges only), no duplicate progress/counts, no card-in-card wrapping, resolved approvals stay visible, grouped consecutive tool calls with human 1-line summaries, marketing-vs-product motion boundary, and `:root` dark-mode token pairing pitfall.

## 8. Hallmark
- **Repository:** https://github.com/nutlope/hallmark
- **License:** MIT — Together AI
- **Adopted concepts & code:** Static CSS/a11y checks (`border-width` shift on `:hover`/`:focus`, dark surface missing explicit `color`, sticky `top: 0` collisions, bare `1fr` grid tracks, `100vw` / `overflow-x: hidden` traps, missing `prefers-reduced-motion`), `--snapshot`/`--compare-wiring` refactoring ledger (inspired by `--before`/`--kept`), mechanized Playwright/CDP render probes in `render-probes.cjs` (pixel-behind contrast, `Tab`-walk `:focus-visible` ring sampling, `elementFromPoint` text occlusion, `375px` horizontal spill & clipped table columns adapted from `sloplint-render.mjs`), and `refcheck.mjs` docs-vs-code integrity validation.
