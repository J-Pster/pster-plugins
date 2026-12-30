# Visual System & Prompt Templates

## Table of Contents
- [1. Aesthetic Pillars](#1-aesthetic-pillars)
- [2. Color & Typography Tokens](#2-color--typography-tokens)
- [3. Copy-Paste Style Anchor Block](#3-copy-paste-style-anchor-block)
- [4. Four Canonical Layout Archetypes](#4-four-canonical-layout-archetypes)
- [5. Labeling & Language Rules](#5-labeling--language-rules)

## 1. Aesthetic Pillars

This system combines **IKEA-manual spatial clarity** with **modern editorial workshop illustration**:
- **Clean studio canvas:** Warm-white paper backdrop (`#FAF9F6`) with generous negative space; never draw cluttered rooms, wood tables, or heavy shadows.
- **Crisp linework + tactile realism:** Fine dark-slate (`#1E293B`) ink contours paired with soft, matte-to-metallic realistic shading so materials (foil, white foam, corrugated plastic, rubber weatherstripping, mesh) are instantly recognizable at a glance.
- **High-signal annotations only:** Every arrow, bracket, and badge encodes one physical fact (dimension, cut line, clearance, airflow direction, or do/don't rule). Zero decorative icons or filler paragraphs.

Reference files bundled in this skill:
- `assets/style-ref-flatlay.jpg` (canonical flat-lay inventory grid)
- `assets/style-ref-2panel.jpg` (canonical 2-panel procedural spread)

## 2. Color & Typography Tokens

| Role | Token | Usage |
|---|---|---|
| Canvas background | `#FAF9F6` | Uniform warm-white studio background across every image in the series |
| Primary ink & headers | `#1E293B` | Outlines, uppercase bold sans-serif headers, item labels |
| Panel divider | `#D4D4D8` | Thin 1px vertical hairline separating Left and Right panels |
| Dimensions & cut lines | `#EA580C` (orange) | Measurement arrows (`58 a 60 cm`, `L - 10 cm`), dashed cut lines, highlight pointers |
| Clearance / cool flow / motion | `#2563EB` (blue) | End clearances (`5 cm livre`), cool/intake airflow, flexible bend arrows |
| Hot flow / warnings / bans | `#DC2626` (red) | Hot exhaust arrows, forbidden zones (`X Nao tampar!`, `X Nunca colar no tubo`) |
| Verified / required actions | `#16A34A` (green) | Correct-method badges (`✓ Fita so na manta`, `✓ Grade superior livre`) |

Typography rules:
- Bold uppercase geometric sans-serif for headers (`LISTA DE COMPRAS - ...`, `PASSO 1 - ...`).
- Regular/medium sans-serif for callouts and item labels; high contrast against `#FAF9F6`.
- Keep every label to **2–6 words** plus exact metric numbers (`150 mm`, `5 mm`, `8 a 10 cm`).

## 3. Copy-Paste Style Anchor Block

Paste this block verbatim into every image-generation prompt in a series so style, lighting, background, and stroke weight stay locked across parallel subagents:

```text
Style anchor: 16:9 landscape technical DIY manual illustration on a uniform warm-white studio background (#FAF9F6). Clean vector-crisp dark-slate (#1E293B) ink linework with soft realistic material shading (modern IKEA-meets-editorial workshop aesthetic). Generous whitespace, zero clutter, zero photorealistic room backdrop. Bold uppercase dark-slate sans-serif panel headers; short, ultra-legible, accurately spelled <LANGUAGE> sans-serif labels. Semantic accents only: orange (#EA580C) for dimensions and dashed cut lines, blue (#2563EB) for clearances/intake airflow/flexibility, red (#DC2626) for hot exhaust/prohibitions, green (#16A34A) for positive checkmarks.
```

## 4. Four Canonical Layout Archetypes

### Archetype A: Materials / Components Flat-Lay (Image 01)
Best for: Shopping lists, parts inventories, toolkit overviews.
- Single full-width header at top-left (`LISTA DE COMPRAS - <TOPIC>` or `PARTS & TOOLS - <TOPIC>`).
- Balanced grid: `1x5` (for 5 items) or `2x3` (for 6 items), equal breathing room, consistent isometric/3/4 perspective per object.
- Centered 1–2 line label directly under every item matching the prose table verbatim.
- For composite 2-in-1 materials (e.g., foil + foam sheet, double-sided adhesive tape), angle or lift one corner slightly and add a short pointer (`2-em-1: aluminio + espuma 5mm`) so cross-sections in later steps never look like a missing item.

### Archetype B: 2-Panel Procedural Spread (Steps 1–2, 3–4, 5–6)
Best for: Paired sequential actions (measure + cut, assemble + mount, configure + verify).
- Clean 50/50 split with a thin vertical `#D4D4D8` divider.
- Centered uppercase header per side: `PASSO N - <VERB + OBJECT>` (or `STEP N - ...`).
- Keep object scale and orientation coherent from Left panel to Right panel.

### Archetype C: Cross-Section / Cutaway + Do/Don't Badges
Best for: Hidden clearances, internal layers, concentric gaps, and irreversible mistakes.
- Left panel: circular or orthogonal cutaway showing exact gap/layer order (`Folga: 1 a 2 dedos`, `Espuma p/ dentro`, `Aluminio p/ fora`).
- Right panel: 3/4 action view showing hands or tool performing the exact fastening step, anchored at the bottom with paired green (`✓ ...`) and red (`✕ ...`) pills.

### Archetype D: Full Context + Circular Zoom Inset
Best for: Final installation where one small mechanical detail determines success (e.g., window glass gap, connector seating, cable routing).
- Main view: clean 3/4 line-art installation showing overall routing and airflow arrows.
- Bottom-right circular zoom loupe with dashed leader line pointing to the critical junction, showing a top-down or macro cutaway with a crisp 2-line caption.

## 5. Labeling & Language Rules

- **Write every label explicitly in the prompt** wrapped in quotes (`"Fita de espuma na borda"`) with exact diacritics (`ã`, `ç`, `é`, `º`, `Ø`, `×`). Never let the image model invent labels.
- **Avoid dense prose inside images:** Move explanations > 6 words into the Markdown body below the image.
- **One unit system per series:** Do not mix inches and millimeters randomly unless both are paired intentionally (e.g., `150 mm (6")`).
- **Explicit negative material constraints:** Whenever a material could be confused with a lookalike (smooth EPE foam vs. bubble wrap, fluted polionda vs. solid cardboard), explicitly state BOTH what it IS and what it is NOT (`smooth silver foil + solid 5mm white EPE foam, NO bubble wrap dimples`).
