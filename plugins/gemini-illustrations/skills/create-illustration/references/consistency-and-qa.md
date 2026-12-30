# Material Consistency, Manifest Contract & Visual QA

## Table of Contents
- [1. Why Illustration Series Break](#1-why-illustration-series-break)
- [2. Locked Material Manifest Schema](#2-locked-material-manifest-schema)
- [3. Six Binary Visual QA Gates](#3-six-binary-visual-qa-gates)
- [4. Regeneration & Partial-Failure Policy](#4-regeneration--partial-failure-policy)

## 1. Why Illustration Series Break

Parallel image-generation calls have no shared visual memory. Without a locked specification, three failure modes appear repeatedly:
1. **Material drift across panels:** Panel 1 renders bubble-wrap foil while Panel 3 renders white EPE foam, confusing the reader into thinking an unlisted foam appeared mid-tutorial.
2. **Bill-of-Materials mismatch:** Step 6 introduces a sealing strip or bracket that was never drawn in Image 1's shopping flat-lay.
3. **Silent typography or physics bugs:** Garbled diacritics, reversed airflow arrows, or a cutaway showing a solid wall where a passage should be open.

Locking `manifest.json` before generation and running `scripts/check-illustrations.mjs` eliminates failure modes #1 and #2 deterministically; mandatory image inspection catches #3.

## 2. Locked Material Manifest Schema

Save `<output-dir>/manifest.json` before running any image generator:

```json
{
  "title": "Dual-Hose Portable AC Mod (150mm)",
  "language": "pt-BR",
  "aspectRatio": "16:9",
  "materials": [
    {
      "id": "epe-foil-5mm",
      "label": "Manta EPE aluminizada 5mm (1,5m × 1,2m)",
      "visualSpec": "smooth metallic silver aluminum foil laminated to solid 5mm white EPE foam (2-in-1 sheet, NO bubble-wrap dimples)",
      "inInventory": true
    },
    {
      "id": "foam-tape",
      "label": "Fita de espuma p/ vedação (15–20mm)",
      "visualSpec": "dark-gray self-adhesive weatherstripping foam tape roll, 15-20mm thick, peel-off paper liner slightly lifted",
      "inInventory": true
    }
  ],
  "panels": [
    {
      "file": "01-materiais.jpg",
      "kind": "inventory",
      "title": "LISTA DE COMPRAS",
      "materialIds": ["epe-foil-5mm", "foam-tape"]
    },
    {
      "file": "02-medir-cortar.jpg",
      "kind": "steps",
      "title": "PASSO 1 E 2",
      "materialIds": ["epe-foil-5mm"]
    },
    {
      "file": "03-janela.jpg",
      "kind": "steps",
      "title": "PASSO 5 E 6",
      "materialIds": ["epe-foil-5mm", "foam-tape"]
    }
  ]
}
```

Rules enforced automatically by `scripts/check-illustrations.mjs`:
- Every `materialId` referenced in any panel must exist in `materials[]`.
- Every material used in any non-inventory panel (`kind !== "inventory"` and `kind !== "flatlay"`) must also appear in the inventory panel (unless explicitly marked `"inInventory": false` for an existing user-owned appliance/wall/window).
- Every material declared in `materials[]` must appear in at least one panel (no unused inventory items).
- Panel filenames must follow gapless `01-`, `02-`, ..., `NN-` numbering.

## 3. Six Binary Visual QA Gates

After `check-illustrations.mjs` exits `0`, inspect **every** image with your file/image viewer and check all 6 gates:

| # | Gate | Pass Condition | Fail -> Action |
|---|---|---|---|
| 1 | **Inventory Parity** | Every item in the prose shopping table is visibly drawn in Image 1, and no step panel introduces an unshown item. | Regenerate Image 1 (or fix manifest/table) until 1-to-1. |
| 2 | **Material & Texture Lock** | Same surface texture, thickness, and color across every panel (e.g., smooth foil + white EPE everywhere; never bubble-wrap in one and solid foam in another). | Regenerate drifted panel with explicit negative constraint (`NO bubble wrap`). |
| 3 | **Physical Accuracy** | Cutaways, open backs, airflow arrows, and clearances obey real physics (hot air exits out, cool/intake flows in, gaps align with real geometry). | Regenerate panel specifying exact arrow placement and cutaway geometry. |
| 4 | **Typography & Diacritics** | Every header, unit, and label is legible, properly spelled in the target language, and numerically identical to the prose. | Regenerate panel with shorter, quoted label strings. |
| 5 | **Layout & Whitespace** | Balanced framing, zero clipped words at canvas edges, no callout arrows crossing through text labels. | Regenerate panel reducing label count or simplifying sub-elements. |
| 6 | **Series Cohesion** | Matching `#FAF9F6` warm-white background, stroke weight, and 16:9 ratio across the full set. | Regenerate outlier panel copying the exact Style Anchor Block. |

## 4. Regeneration & Partial-Failure Policy

- **Surgical regeneration only:** Never discard passing panels when fixing one panel; regenerate only the failing panel(s) and re-run `check-illustrations.mjs`.
- **Composite-layer clarity rule:** If a viewer could ask "where did that inner layer come from?", add an explicit 2-in-1 callout to Image 1 and the cutting panel rather than explaining it only in prose.
- **Transient capacity errors (e.g., HTTP 503):** Retry once. If a minor cosmetic edit fails due to upstream capacity while the base generated image passes all 6 gates, deliver the verified base image and note the limitation transparently; if a critical gate (Gates 1–4) fails and cannot be regenerated, stop and report `### Blockers`.
