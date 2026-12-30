---
name: create-illustration
description: Generate consistent editorial technical DIY, manual, and diagram illustration series with Gemini image gen and visual QA.
---

# Create Illustration

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On harnesses that do not expand `${CLAUDE_SKILL_DIR}`, resolve `references/`, `scripts/`, and `assets/` relative to this file.

Produce cohesive, studio-clean technical illustrations (DIY step-by-step manuals, shopping flat-lays, cutaway cross-sections, architecture explainers, and installation guides) with Gemini image generation (`image-generator` / Nano Banana) so every panel in a series shares the exact same visual language, material textures, and terminology.

## Hard Rules

- **Lock the Material Registry first:** Before generating any image, write a `manifest.json` listing every material/component with its exact visual spec (`texture`, `color`, `thickness`, `label`). Every part drawn in Steps 2..N must exist in the Inventory/Materials panel and prose table (zero mystery parts).
- **Explicitly call out 2-in-1 composite layers:** If a single material has two distinct faces in cross-section (e.g., laminated foil + white 5mm foam), show and label the integrated cross-section on both the inventory flat-lay and cutting panel so readers never mistake an inner face for an unlisted item.
- **One visual system across every panel:** Warm-white `#FAF9F6` canvas, 16:9 landscape, crisp dark-slate linework with soft realistic shading, semantic accent colors, and short labels in the user's language. Read `references/visual-system.md` before drafting prompts.
- **Inspect every image before replying:** Run `check-illustrations.mjs` and open every generated image with your file/image viewer. Never deliver an uninspected image; regenerate any panel with material drift, spelling errors, clipped labels, or broken physical geometry.

## Workflow

1. **Scope and build the Locked Manifest (`manifest.json`):**
   - Inspect `references/visual-system.md` (exact prompt blocks, color tokens, and the 4 layout archetypes) and `assets/style-ref-flatlay.jpg` / `assets/style-ref-2panel.jpg` if you need visual calibration.
   - Choose an explicit output folder inside the current workspace or scratch directory (e.g., `<workspace>/illustrations/<topic>/`).
   - Author `<output-dir>/manifest.json` following the schema in `references/consistency-and-qa.md`: define `title`, `language`, `aspectRatio` (`"16:9"`), the complete `materials[]` registry, and sequential `panels[]` (`01-<slug>.jpg`, `02-<slug>.jpg`, ...).
2. **Pre-flight manifest check (before generating):**
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/check-illustrations.mjs" --manifest <output-dir>/manifest.json --plan-only --json
   ```
   Fix any missing-from-inventory, unknown-material, orphan-material, or numbering error until exit code is `0`.
3. **Generate all panels in parallel with anchored prompts:**
   - Launch one `image-generator` subagent (or the active harness's Gemini/Nano Banana image-generation tool) per panel in parallel.
   - Paste the exact **Style Anchor Block** from `references/visual-system.md` AND the exact `visualSpec` strings for every material appearing in that panel verbatim into the prompt. Never let two prompts describe the same object with different textures or colors.
   - Keep labels inside images short (2–6 words), concrete, accurately spelled in the user's language, and matching the prose/table terminology 1-to-1.
4. **Copy, deterministically validate, and visually audit every image:**
   - Save or copy the generated images to the exact sequential filenames in `<output-dir>/` (`01-...`, `02-...`).
   - Run the deterministic validator:
     ```bash
     node "${CLAUDE_SKILL_DIR}/scripts/check-illustrations.mjs" --dir <output-dir> --manifest <output-dir>/manifest.json --json
     ```
     Require exit code `0` (valid PNG/JPEG/WebP magic bytes, resolution >= 800x450, 16:9 aspect ratio, gapless sequence, 1-to-1 manifest parity).
   - Open **every** image using your image/file reader and score it against the 6 binary gates in `references/consistency-and-qa.md`.
   - If any panel fails (texture drift, typo, missing inventory item, wrong arrow direction, unreadable overlap), regenerate only the failing panel(s) with an explicit correction block and re-verify.
5. **Deliver inline beside matching prose:**
   - Embed each verified image inline right next to its matching section using Markdown image syntax with absolute file paths: `![<clear caption>](/absolute/path/to/01-slug.jpg)`.
   - Match the user's language, put the shopping/materials table first when producing a DIY guide, and ensure every measurement, material name, and step number in prose matches the illustrations identically.

## Resources

- `references/visual-system.md`: Complete visual style bible, color tokens, 4 canonical layout archetypes, and copy-paste prompt templates.
- `references/consistency-and-qa.md`: `manifest.json` schema, 1-to-1 Bill-of-Materials parity rules, 6-gate visual QA checklist, and regeneration policy.
- `scripts/check-illustrations.mjs`: Zero-dependency Node CLI validating manifest parity, file existence, PNG/JPEG/WebP headers, resolution, aspect ratio, and gapless `01..N` numbering.
- `assets/style-ref-flatlay.jpg`: Canonical flat-lay shopping/materials reference illustration.
- `assets/style-ref-2panel.jpg`: Canonical 2-panel procedural step-by-step reference illustration.

## Verification Before Finishing

1. `node "${CLAUDE_SKILL_DIR}/scripts/check-illustrations.mjs" --dir <output-dir> --manifest <output-dir>/manifest.json --json` exits `0` with 0 errors.
2. Every generated image was opened and visually verified against the 6 QA gates (same material textures across panels, 1-to-1 inventory parity, zero spelling errors, physically accurate geometry).
3. Every embedded Markdown image path is an existing absolute path on disk and matches its surrounding prose/table.
4. **Escape hatch:** If the image generator is unavailable or returns persistent capacity errors (e.g., HTTP 503), stop and report `### Blockers` clearly rather than delivering broken or unverified images.
