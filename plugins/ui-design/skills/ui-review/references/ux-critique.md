# Separate-Context UX & Visual Critique

Use when evaluating rendered screenshots, live UI, or pre-ship builds. Never rely solely on self-grading by the agent that wrote the code.

---

## 1. The Separate-Context Critic Loop (Iterative Polish)

When refining a rendered screen visually:
1. **Use fresh eyes with posture-matched inputs.** Spawn a separate, read-only critic subagent with the Craft Posture, UI contract, visitor mode, and rendered screenshots - **not** the builder's narration and **not** static linter output yet, so holistic judgment stays unanchored. Match reference attachments to the posture so every Level 3 check is visually verifiable:
   - `Strict System` / `Creative-Within-Rules`: attach the **token spec + 1 sibling reference screenshot** from the existing app.
   - `Concept-First Studio`: attach the **`ui-explore` side-by-side comparison sheet** if verifying concept divergence visually (otherwise treat 3-concept divergence as an upstream `ui-explore` gate before visual critique).
2. **Walk this 5-level priority cascade and STOP at the first level with a material defect:**
   1. **Task truth** - Can the user immediately see what this screen is for and take the primary action?
   2. **States** - Are loading, empty, error, disabled and edge states honest and unbroken?
   3. **Contract & Originality** - Calibrate strictly to the declared Craft Posture:
      - `Strict System`: skip originality critique; verify strict token, grid, and primitive fidelity against the attached token spec and sibling reference screenshot.
      - `Creative-Within-Rules`: verify zero token drift against the attached token spec and sibling reference + 1 restrained signature move; flag the 4 Default AI Looks or Overcorrection Trap.
      - `Concept-First Studio`: verify the attached `ui-explore` comparison sheet (when provided) shows distinct concepts, plus Rule of 3, Silhouette/Squint Test, Single-Move Audit, and Swap Test (looks engineered for *this* product, not a template).
   4. **Structure** - Hierarchy, alignment, density, spacing rhythm, mobile/desktop fit, no collisions or clipping.
   5. **Finish** - Concentric radii, optical alignment, shadows/outlines, icon weights, micro-copy, dark-mode contrast.
3. **Return exactly ONE material finding - or `nothing material`.**
   - No numeric score padding, no praise, no laundry list of 12 tiny nits.
   - Fix that single highest-leverage defect, re-render, and repeat for **at most 3 rounds**.
   - **Keep the best candidate, not automatically the last** (if round 3 regresses clarity, revert to round 2).

---

## 2. Structured UX Critique Rubric (Full Audits)

When conducting a comprehensive design/UX critique (not a quick loop):

### A. Nielsen's 10 Usability Heuristics (`0-4` per heuristic, `/40` total)
Score each `0` (broken) to `4` (exemplary). Mark inapplicable heuristics `n/a` by Visitor Mode (e.g., error recovery on a static marketing page) and renormalize the denominator so irrelevant items never distort the score:
1. Visibility of system status
2. Match between system and real world
3. User control and freedom (undo, cancel, escape)
4. Consistency and standards
5. Error prevention
6. Recognition rather than recall
7. Flexibility and efficiency of use
8. Aesthetic and minimalist design
9. Help users recognize, diagnose and recover from errors
10. Help and contextual documentation

### B. Cognitive Load Audit (Cowan's `<= 4` Working Memory Limit)
Check for these concrete cognitive-load traps:
- **Choice overload:** `> 4` competing primary actions or dense ungrouped options at once.
- **The Memory Bridge:** forcing the user to remember a value from a previous screen/tab to complete the current form.
- **The Visual Noise Floor:** borders, shadows, badges, icons and dividers competing at equal visual weight.
- **Premature complexity:** exposing advanced settings before the primary workflow is understood.
- **Ambiguous hierarchy:** two buttons styled as primary, or headings indistinguishable from body labels.

### C. Persona Walk (Pick 2-3 Matching the Surface)
Walk the actual task flow through realistic user lenses:
- **Alex (Impatient Power User):** uses keyboard shortcuts, scans in 2 seconds, hates unnecessary animations and extra clicks.
- **Jordan (Confused First-Timer):** does not know domain jargon, needs clear defaults, empty states and safe undo.
- **Sam (Accessibility-Dependent):** navigates via keyboard/screen reader or 200% zoom, needs crisp focus rings, contrast and honest labels.
- **Riley (Stress Tester):** enters 60-character names, clicks twice, pastes formatted text, hits Back mid-flow, resizes to `320px`.
- **Casey (Distracted Mobile User):** one thumb on a 390px screen in bright light, slow connection, expects instant tap feedback and no accidental mis-taps.

---

## 3. Fresh-Eyes Pre-Ship Finish Disposition

For final sign-off on rendered captures (desktop + mobile + dark mode if supported):
- Inspect four concrete layers explicitly:
  - **IDENTITY:** passes the Swap Test and avoids the 4 Default AI Looks + Studio Portfolio overcorrection (respecting `Strict System` when familiarity is intentional).
    - **Silhouette / Squint Test:** blur/squint at the full-page screenshot, calibrated by Visitor Mode:
      - `Persuade` / `Experience`: fail if massing reads as a generic hero + 3-card row or terminal/paper template rather than a recognizable product silhouette.
      - `Operate` / `Read`: pass when the primary work surface or reading column dominates clearly over quiet chrome; fail if panels, badges, and cards flatten into equal-weight visual noise.
    - **Single-Move Audit:** answer "What single thing would a user describe to a teammate?" Fail if the answer is a disqualifier (e.g., purple blur, fake terminal, giant stacked serif) or if 3+ sections compete for the hero move.
  - **TYPE:** hierarchy, legibility, wrapping, dark-mode contrast, loaded webfonts.
  - **MATERIAL:** surface separation, elevation consistency, radii, outlines, borders.
  - **GROUND:** whitespace balance, margins, viewport fit, zero clipping or orphan overlaps.
- **Evidence rule:** the builder's narration of what was fixed is **not** evidence. Any claimed fix that is not visibly verified in the latest screenshots stays **unresolved**.
- Emit one of four exact dispositions:
  - `ship` - no material defects across all checked viewports and states.
  - `fix` - local defects clearly itemized; fix and recapture.
  - `rebuild` - structural or visitor-mode failure that polishing cannot rescue.
  - `recapture` - missing viewports, stale screenshots, or broken capture; cannot judge yet.
