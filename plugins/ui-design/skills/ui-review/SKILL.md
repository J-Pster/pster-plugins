---
name: ui-review
description: Audit, lint, and critique UI for AI-slop templates, originality, accessibility/engineering rules, and UX finish.
---

# UI Review

> **Paths:** commands below use `${CLAUDE_SKILL_DIR}` for this skill's own folder. Claude Code expands it automatically. In any other agent, replace `${CLAUDE_SKILL_DIR}` with the folder this `SKILL.md` was loaded from (for example `~/.agents/skills/ui-review`).

A three-layer UI finish gate: **mechanical lint -> surgical engineering audit -> separate-context UX critique**. Match the project's existing styling system and font family - never invent churn.

Read references on demand:
- `references/engineering-checklist.md` - ~85 framework-agnostic rules (a11y, focus, forms, typography, overflow, images, touch/drag, dark mode, i18n, hydration).
- `references/ux-critique.md` - Separate-context critic loop (1 finding/round, max 3 rounds), Nielsen 10 Heuristics (0-4 with `n/a` renormalization), 5 testing personas, Cowan `<= 4` cognitive load checklist, and fresh-eyes finish disposition.

## Posture Calibration

Set the Craft Posture before running Layer 1-3 so originality checks never fight intentional system conformance:

| Posture | CLI Flag | Enforcement Scope |
|---|---|---|
| **Strict System** | `--posture strict` | Suppress originality/template critique; enforce strict token & primitive conformance + craft/a11y floor. |
| **Creative-Within-Rules** | `--posture creative` (default) | Enforce BOTH zero token drift AND 1 restrained signature move; flag 4 Default AI Looks / Overcorrection Trap. |
| **Concept-First Studio** | `--posture studio` | Enforce 3-concept exploration, reflex-font ban, 4 Default AI Looks (Rule of 3), Overcorrection Trap, and Swap Test. |

---

## Layer 1: Deterministic Static Slop Check (Always Run First)

Run the zero-dependency linter on changed frontend files (or `--git` for uncommitted changes):

```bash
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --git
# Calibrate originality checks by posture (strict | creative | studio):
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --git --posture studio
# Or explicit files / stated radius scale:
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --radius 4,8,12 src/components/BillingCard.tsx
# Machine-readable JSON or fail on warnings:
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --git --fail-on warning --json
# Wiring-preservation ledger for refactors/redesigns (before -> after):
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --snapshot .ui-wiring.json src/components/BillingCard.tsx
node "${CLAUDE_SKILL_DIR}/scripts/ui-slop-check.mjs" --compare-wiring .ui-wiring.json src/components/BillingCard.tsx
```

What it catches mechanically (~50ms, zero dependencies):
- **Errors:** inert controls (`href="#"`, empty `onClick`/`onSubmit`, `TODO`/`coming soon` in buttons/links), viewport pinch-zoom lock (`user-scalable=no` / `maximum-scale=1`), `transition: all` / `transition-all`, global `0.01ms` reduced-motion kill, blocking `onPaste` (`preventDefault`), dropped interactive wiring (`href`, `routerLink`, `formControlName`, `data-testid`, `(click)`, `onClick`, `<button>`, `<input name=...>`) under `--compare-wiring`.
- **Warnings (Craft & A11y Floor):** missing `loading`/`empty`/`error` states, unguarded `outline-none`, `border-width` shifts on `:hover`/`:focus`, `dark-surface-missing-color`, `color-scheme-missing` on dark-theme CSS, `sticky-top-collision`, bare `1fr` grid tracks, `100vw` / `overflow-x: hidden` traps, `missing-reduced-motion`, `scale(0)` / Tailwind `scale-0` surface entrances, `mixed-neutral-families` (warm `stone` + cool `slate`/`zinc`/`gray`), `border-plus-wide-shadow`, `positive-tabindex`, `mobile-input-zoom` (`< 16px` inputs), `unlabeled-icon-button`, emoji in chrome, cross-file duplicate CTA labels, off-scale radii (`--radius`).
- **Warnings (AI Defaults & Posture):** multi-cue `paper-edition-cues`, `launch-page-cues`, `generic-dashboard-cues`, `dark-dev-tool-cues`, and `overcorrection-studio-cues` (all 5 suppressed under `--posture strict`), `new-font-import` (enforced under `--posture strict|creative` outside theme/layout/font entry files), `reflex-font-import` (enforced under `--posture studio`), AI decoration (purple/indigo slop gradients, `Sparkles`/`confetti`, decorative `animate-ping` / dot `animate-pulse`, `bg-clip-text`, `border-l-4` rounded cards), AI placeholder cast (`Priya`/`Okafor`/`Elara`/`Kestrel`/`Halcyon`/`Fieldnote`/`Lumen`), and `second-gen-slop-copy` (virtue-slop clusters & repeated contrast frames).
- **Counts (info):** SVG-stripped distinct accent hue count and raw color values.

A failed error count is a fix, not a judgment call.

---

## Layer 2: Engineering & Accessibility Code Audit

Choose depth:
- **`quick` (default for small PRs / single components):** inspect changed files against `references/engineering-checklist.md` and report at most **5 HIGH/MEDIUM findings**.
- **`full` (new screens, redesigns, pre-release):** inspect all categories in `references/engineering-checklist.md` and report at most **15 findings**.

### Output format (terse, high signal-to-noise)
Group by file using clickable `file:line` paths (mark clean files `✓ pass`), then include three compact tables so nothing is implied or padded:

```markdown
### Findings
src/components/PricingCard.tsx:42 [HIGH] icon-only button missing aria-label
src/components/PricingCard.tsx:67 [MEDIUM] flex child missing min-w-0; long email overflows container
src/components/Badge.tsx ✓ pass

### Coverage
| Category | Status | Notes |
|---|---|---|
| Accessibility & Focus | Checked | Tab order + aria-labels verified |
| Forms & States | Checked | Loading/empty/error present |
| Surfaces, Type & Dark Mode | Checked | Concentric radius + contrast ok |
| Originality & Posture | Checked / N/A (Strict System) | Posture rules + Swap Test |
| Motion & Performance | Not assessed | Static screen, no motion |

### Considered but Rejected
| Candidate | Why skipped |
|---|---|
| Custom font swap | Project uses system Inter via theme tokens (Preserve authority) |

### Verdict
`Approve` | `Needs changes` | `Block`
```

Never imply an uninspected category passed - mark it `Not assessed`.

---

## Layer 3: Separate-Context Visual & UX Critique (For Rendered Screens)

Do **not** grade your own render when accuracy matters - the agent that wrote the code anchors on what it built. When rendered screenshots or live views exist:
1. Follow `references/ux-critique.md`.
2. Spawn a **fresh, read-only critic subagent** (or separate review pass) receiving the posture-matched critic packet (**Craft Posture**, UI contract, visitor mode, rendered screenshots, plus **token spec + 1 sibling reference screenshot** for `Strict System`/`Creative-Within-Rules` or the **`ui-explore` comparison sheet** for `Concept-First Studio`) **before** seeing Layer 1 linter output so holistic UX judgment stays unanchored.
3. For iterative visual fixes, use the **1-finding-per-round protocol** (`Task truth -> States -> Contract & Originality -> Structure -> Finish`, max 3 rounds, keep the best candidate rather than the last).
4. For pre-ship sign-off, emit a strict 4-word disposition (`recapture | rebuild | fix | ship`) - any claimed fix not visible in the latest screenshot remains unresolved.
