# Gemini Illustrations

Consistent, workshop-grade technical illustrations, DIY step-by-step manuals, shopping flat-lays, and cutaway diagrams generated with Gemini image generation (`image-generator` / Nano Banana).

## Visual Reference Style

Every series generated through `/create-illustration` follows one cohesive editorial technical aesthetic: warm-white studio canvas (`#FAF9F6`), crisp dark-slate vector linework with soft realistic material shading, semantic orange/blue/red/green callout accents, and short native-language labels.

| Inventory Flat-Lay Archetype | 2-Panel Procedural Spread Archetype |
|---|---|
| ![Flat-lay style reference](./skills/create-illustration/assets/style-ref-flatlay.jpg) | ![2-panel style reference](./skills/create-illustration/assets/style-ref-2panel.jpg) |

## Skill

- `create-illustration` (`/create-illustration`): Plans a locked **Material & Component Registry** (`manifest.json`), validates 1-to-1 Bill-of-Materials parity deterministically before generating a single image, generates all panels in parallel using anchored style prompts, validates image headers/aspect ratios/numbering via `scripts/check-illustrations.mjs`, visually inspects every generated image, and delivers the guide inline with synchronized prose.

## Deterministic Verification

```bash
# 1. Pre-flight check: verify 1-to-1 material parity before generating images
node plugins/gemini-illustrations/skills/create-illustration/scripts/check-illustrations.mjs \
  --manifest path/to/manifest.json --plan-only --json

# 2. Post-generation check: verify files, PNG/JPEG/WebP magic bytes, 16:9 ratio, numbering, and manifest parity
node plugins/gemini-illustrations/skills/create-illustration/scripts/check-illustrations.mjs \
  --dir path/to/illustrations --manifest path/to/manifest.json --json

# Run plugin unit tests
node --test plugins/gemini-illustrations/tests/check-illustrations.test.mjs
```
