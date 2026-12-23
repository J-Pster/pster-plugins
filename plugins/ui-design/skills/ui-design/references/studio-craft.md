# Studio Craft, Concept-First Design & Anti-Template Discipline

## Table of Contents
- [1. Craft Posture Spectrum](#1-craft-posture-spectrum)
  - [Creative-Within-Rules: Allowed vs. Forbidden Moves](#creative-within-rules-allowed-vs-forbidden-moves)
- [2. The 4 Default AI Looks and Overcorrection Trap](#2-the-4-default-ai-looks-and-overcorrection-trap)
- [3. Concept-First Worldbuilding](#3-concept-first-worldbuilding)
  - [Color Commitment & Typography Pairing Guide](#color-commitment--typography-pairing-guide)
- [4. The Signature Move Rule](#4-the-signature-move-rule)
  - [Signature Move Taxonomy by Visitor Mode](#signature-move-taxonomy-by-visitor-mode)
- [5. The Swap Test](#5-the-swap-test)
- [6. The Studio Loop](#6-the-studio-loop)

Read this reference whenever building a net-new surface, redesigning an existing screen, or pushing an existing design system toward studio-grade distinctiveness without breaking its rules.

---

## 1. Craft Posture Spectrum

State the Craft Posture alongside Visual Authority and Visitor Mode before designing. It tells the team how far to push originality versus system fidelity:

| Craft Posture | Visual Authority | Best For | What Stays Locked | Where Distinctiveness Lives |
|---|---|---|---|---|
| **Strict System** | `Preserve` | Routine `Operate` / `Read` features, forms, settings, bug fixes | Tokens, primitives, layout grammar, navigation | Alignment, states, copy clarity, zero papercuts |
| **Creative-Within-Rules** | `Preserve` / `Expand` | High-visibility sections or new pages inside an existing brand (brand sites, product hubs) | Palette, typeface family, radius scale, spacing grid | Spatial composition, typographic rhythm, information architecture, tactile micro-craft, and **1** restrained signature move |
| **Concept-First Studio** | `Create` / `Replace` | Net-new products, hero pages, `Persuade` / `Experience` surfaces, full redesigns | Anti-Slop Craft Floor, accessibility, state honesty | Domain-native visual concept, custom composition, bespoke artifact, and **1** unforgettable signature move |

**Rule:** Creative never means undisciplined. Both `Creative-Within-Rules` and `Concept-First Studio` still obey every accessibility, state-cycle, typography, and motion invariant in `ui-design` and `ui-motion`.

### Creative-Within-Rules: Allowed vs. Forbidden Moves

Distinctiveness inside an existing system comes from composition, rhythm, and focal craft, never from inventing rogue tokens:

| Allowed (Zero New Tokens) | Forbidden (Breaks System Contract) |
|---|---|
| Asymmetric grid splits (`4+8`, `7+5`, `9+3`) on existing tracks | Introducing a new font family or unapproved display face |
| Skipping 1-2 type-scale rungs for strong focal contrast | Adding a second accent hue or off-palette gradient |
| Tight intra-group density (`4-6px`) vs wide macro breaks (`32-64px`) | Inventing off-scale border radii or bespoke shadow stacks |
| Tonal surface escalation (`surface-0 -> surface-1 -> surface-2` + hairlines) | Duplicating existing button, input, or badge primitives |
| One domain-native focal artifact built strictly from locked primitives | Inventing a novel navigation model or weird custom controls |

Six concrete zero-new-token levers:
1. **Scale jumps:** skip 1-2 rungs on the existing type scale (e.g., `48px` semibold `-0.03em` display paired directly with `12px` muted metadata) instead of stepping weakly through adjacent sizes.
2. **Density contrast:** tighten atomic pairs to `4-6px`, open macro section breaks to `32-64px`, and always place more space above a heading than below (e.g., `mt-8 mb-2` / `32px` top, `8px` bottom) so headings attach to their own section.
3. **Asymmetric composition on existing columns:** break symmetric `6+6` / `4+4+4` grids into `4+8`, `7+5`, or `9+3` tracks; keep `40-65%` negative space on `Persuade` surfaces so the primary artifact breathes.
4. **Tonal surface escalation:** step cleanly across `surface-0 -> surface-1 -> surface-2` plus `1px` hairlines instead of wrapping already-grouped lists inside nested cards.
5. **Optical micro-craft:** enforce concentric radii (`outer = inner + padding`), `font-variant-numeric: tabular-nums` on aligned numbers, `text-wrap: balance` / `pretty`, and `1-2px` optical edge nudges.
6. **One domain-native focal artifact:** compose a real product object (live command preview, inline diff timeline, precision spark-bar) exclusively from locked palette, type, and radius primitives.

---

## 2. The 4 Default AI Looks and Overcorrection Trap

AI slop is rarely ugly - it is every choice left on the statistical default. Generated interfaces almost always collapse into one of four recognizable templates:

1. **The Paper Edition:** warm off-white/cream ground, serif display headline with one italic word in the accent color, tiny uppercase monospace eyebrow labels above every section (`NOW BOOKING`, `01 / OVERVIEW`), editorial rule lines everywhere.
2. **The Launch Page:** pitch-black canvas, purple/indigo radial glow or spotlight halo, tilted SaaS dashboard screenshot, and a 3-column symmetric row of identical rounded feature cards.
3. **The Generic Dashboard:** four equal KPI metric cards with sparklines across the top, a generic smooth area chart below, and boxed cards wrapping every list item.
4. **The Dark Dev Tool:** `#0a0a0a` ground, thin `1px` low-opacity hairlines, faint background grid, fake terminal mockup, and decorative pulsing green status dots.

**The Rule of 3:** if your screen shares **3 or more traits** with any of the four default looks above, stop polishing it and go back to the concept.

### The Overcorrection Trap ("The Studio Portfolio Cliché")
Telling an AI "don't be generic" triggers a predictable second-order reflex:
- Off-white canvas + oversized tight-tracked display headline + numbered mono section labels (`01`, `02`, `03`) + a live local clock or city pair (`LISBON / NEW YORK`) in the header.

**Hard counter-rule:** never add decorative metadata labels, numbered monospace prefixes (`[01]`, `FIG. 04`, `v2.4.0`), or live clocks/cities that do not map to a real user task or live domain state. Minimalism is only one way to be specific - **aim for domain-specific, never "anti-generic" minimal.**

---

## 3. Concept-First Worldbuilding

Do not start a design from adjectives ("clean", "minimal", "modern", "premium"). Adjectives have no visual structure, so the model falls back to training-set averages.

Start from **one concrete, domain-native visual concept or physical referent** that translates directly into DOM/CSS structure (never decorative scenery):
- Running tracker -> athletics split-timer and lane-pacing instrument (tabular splits, lap bar, cadence strip).
- Sleep / circadian app -> 24-hour lunar/circadian dial and quiet bedside timetable built with real DOM ticks and controls.
- Plant care / greenhouse app -> botanical specimen index cards with real moisture and light calibration gauges.
- Open-source repositories page -> an engineering specimen catalog / hardware manifest with live metadata, language strips, and structured indexing.
- Creative studio -> architectural contact sheet / darkroom loupe where real photography leads and chrome recedes.

**Hard artifact rule:** no agent-drawn inline `<svg>` illustrations or cartoons. The primary focal artifact must be a real interactive DOM/data instrument or supplied photography/capture.

Derive **five coordinated choices** from that one concept:
1. **Spatial geometry:** what grid, asymmetry, index, or canvas structure mirrors the concept?
2. **Typography voice:** how do scale jumps, weight contrast, tabular numbers, and line measure reinforce it?
3. **Material & color:** pick an explicit color commitment strategy instead of hiding in timid monochrome beige.
4. **Primary focal artifact:** what real product object or interactive artifact sits at the center (never decorative filler)?
5. **Motion character:** select **Utility snap**, **Mechanical detent**, or **Fluid physical spring** using the concrete easing and spring presets in `ui-motion` (`SKILL.md` Section 1).

### Color Commitment & Typography Pairing Guide
- **4 Color Commitment Strategies** (declare one on `Create` / `Replace`; keep warm/cool neutral ramps unmixed and text contrast `>= 4.5:1`):
  - **Restrained** (`<= 10%` accent on neutral ground): default for `Operate` tools, `Read` views, and `Strict System`.
  - **Committed** (`30-60%` saturated surface): bold split column, anchored hero band, or tinted control rail.
  - **Full Palette** (`2-4` disciplined roles): primary ground, strong structural secondary, high-contrast ink, and surgical action accent.
  - **Drenched** (surface-as-color): saturated or deep-tinted canvas owns the viewport while elevation and ink adapt around it.
- **Typography Register Pairing:** cap at **2 families** (or **1** variable family + optional monospace strictly for real code/tabular telemetry). Avoid reflex fonts (`Inter`-as-display, `Space Grotesk`, `Plus Jakarta Sans`, `Fraunces`, `Playfair Display`, `Syne`, `DM Sans`, `Outfit`) on `Create` / `Replace`, pick loadable open-source or system pairings below, and verify webfonts actually load in the rendered page (never silently fall back to system Arial/Times):

| Register | Display / Heading | Body / UI | Mono / Tabular |
|---|---|---|---|
| **Technical Instrument** | `IBM Plex Sans` or `Geist` | `IBM Plex Sans` or `Geist` | `IBM Plex Mono` or `Geist Mono` |
| **Editorial Utility** | `Newsreader` or `Source Serif 4` | `Instrument Sans` or `Public Sans` | `JetBrains Mono` (code/data only) |
| **Industrial Grotesk** | `Archivo` or `Bricolage Grotesque` | `Public Sans` or system UI sans | `IBM Plex Mono` (`tabular-nums`) |

In **Creative-Within-Rules** mode, lock the project's existing palette, font family, and radius tokens first, then apply steps 1, 4, and 5 so the screen feels unmistakable *inside* the brand system.

---

## 4. The Signature Move Rule

Every non-trivial `Creative-Within-Rules` or `Concept-First Studio` surface earns **ONE signature move** - a single interactive, spatial, or tactile detail someone would actually describe to a friend.

### Signature Move Taxonomy by Visitor Mode

| Visitor Mode | High-Craft Signature Moves |
|---|---|
| **Persuade** | Live interactive product instrument embedded in the hero; tactile before/after scrub curtain; full-bleed physical artifact reveal |
| **Experience** | Single scroll-scrubbed mechanical transformation; shared-element layout morph; tactile specimen inspection |
| **Operate** | Instant keyboard-first command palette / inline quick-edit; magnetic drag-to-reschedule with ghost preview; split-inspector preserving table scroll |
| **Read** | Synchronized margin-note / code-highlight rail; inline live-editable figure; precision section jump rail |

- **Signature Move x Frequency Gate Bridge:** obey `ui-motion` discipline strictly - a signature move on `Operate` surfaces must **never** add animation delay to 100+/day actions (tab switch, shortcut, search typing, navigation), hijack scroll, or introduce ambient shaders or hover-delay friction.
- **Disqualified defaults (never count as a signature move):**
  1. Scroll fade-up or slide-in entrance reveals
  2. Generic card hover lift (`translateY(-2px)`) or soft hover border glow
  3. Neon or radial cursor glow / spotlight halos
  4. Typing cursor animation or marquee logo strips
  5. Pulsing status dots, floating icons, or decorative background grids
- **Quiet everything else:** execute one decisive move completely, then calm surrounding chrome so the move owns attention immediately.

---

## 5. The Swap Test

Before shipping - and before writing code on a new concept - run two fast falsification tests:

1. **The Swap Test:** mentally replace the product name and logo on the layout with a direct competitor's. **If nothing feels off, your idea never made it onto the page.**
   - On `Concept-First Studio` and `Persuade` / `Experience` surfaces, failing is a **concept failure** - return to Section 3 instead of tweaking padding or shadows.
   - On `Strict System` / `Operate` surfaces, familiarity is an asset: verify that the **domain objects, copy, and focal workflow** are genuinely specific to this product rather than generic SaaS filler.
2. **The Silhouette / Squint Test:** blur the rendered screenshot `~8px` (or view at `20%` scale). Pass only if **one primary focal anchor dominates** and section hierarchy reads cleanly from whitespace and scale contrast alone without reading any text. Fail immediately if the screen flattens into a uniform checkerboard of equal-weight cards.

---

## 6. The Studio Loop

Never commit to the first design on a net-new surface or explicit redesign. Run the full loop:

```text
concept (ui-design)
  -> 3 distinct directions (ui-explore)
  -> build & motion (ui-design + ui-motion)
  -> render real viewports
  -> fresh-eyes critique (ui-review: 4 Default Looks + Swap Test + 5-level cascade)
  -> stress test (ui-qa)
  -> refine (keep best candidate)
```

1. **Concept first:** write the UI Contract with Craft Posture, domain concept, and one signature move.
2. **Explore 3 worlds, not 3 color swaps:** use `ui-explore` to prototype 3 structurally and conceptually different directions before committing.
3. **Critique with fresh eyes:** use `ui-review` Layer 3 to check both functional quality (hierarchy, spacing, states, contrast) and originality (4 Default Looks, Overcorrection Trap, Swap Test, Silhouette Test).
4. **Refine ruthlessly:** fix one material defect per pass, verify on real rendered viewports, and ship only when it looks engineered by a dedicated studio.
