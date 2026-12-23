# Divergent Variant Prototyping & Floating Picker

Use when the user wants to compare 3-5 genuinely distinct UI directions in the browser before committing to one.

---

## 1. What Makes Variants Actually Divergent

Never burn 4 variants on the same layout with different accent hex codes, and never commit to the first concept on a net-new screen or redesign. Match the degree of divergence to the Craft Posture first:

| Craft Posture | Visual Authority | Stays Locked Across Variants | Varies Across Variants |
|---|---|---|---|
| **Strict System** | `Preserve` (routine edit) | Existing tokens, layout, chrome, density, and visual grammar (render current UI via `ui-show` first) | Targeted controls, micro-copy, or local state treatment only (skip `ui-explore` unless asked) |
| **Creative-Within-Rules** | `Preserve` / `Expand` (focal section / new page) | Palette, font family, radius scale, surrounding shell, and navigation | 2+ *region-level* axes: composition, density contrast, typographic scale rhythm, inline focal artifact, micro-interaction |
| **Concept-First Studio** | `Create` / `Replace` | Anti-Slop Craft Floor, accessibility, state honesty | 2+ *page-level* axes: physical referent/concept world, layout geometry, palette commitment, typography register, focal artifact, signature move |

For `Creative-Within-Rules` (region-level) and `Concept-First Studio` (page-level), each variant must state its **concept thesis + one signature move** (passing the Swap Test and avoiding the 4 Default AI Looks) and vary at least **two structural axes** within its posture scope:
- **Layout geometry:** single focused column vs master-detail split vs multi-pane workbench vs specimen index / bottom-sheet drawer (page-level in `Studio`, region-level tracks in `Creative-Within-Rules`).
- **Information density:** compact high-density operator table vs spacious progressive-disclosure blocks.
- **Interaction model:** inline editing vs modal flow vs command-palette-first vs side inspector.
- **Visual hierarchy:** typography-led flat surfaces vs subtle elevated planes vs strong editorial contrast block.

Name each variant concisely by its architectural or conceptual thesis (`1. Split Inspector`, `2. Specimen Catalog`, `3. Guided Focus`), never `Option A / Option B`.

---

## 2. Floating Keyboard Picker Spec

Keep the picker strictly dev/prototype-only, floating bottom-center (`z-index: 9999`), unobtrusive, and removable in one delete:

- **Visual style:** compact dark-glass pill (`background: oklch(0.16 0 0 / 0.85)`, `backdrop-filter: blur(12px)`, `1px solid oklch(1 0 0 / 0.12)`, `border-radius: 9999px`, `color: white`, monospace keycaps).
- **Controls:**
  - `1`-`N` number keys switch directly to variant `1`-`N` (ignore keypresses when focus is inside `<input>`, `<textarea>`, `<select>`, or `[contenteditable]`).
  - `ArrowLeft` / `ArrowRight` cycle previous/next variant.
  - `R` remounts the active variant (`key` bump) to replay entrance animations cleanly.
  - `?v=<n>` query parameter sync (`history.replaceState`) so reloading or sharing a URL opens the exact variant.
- **No first-paint jump:** gate any sliding pill indicator behind a `data-ready` flag toggled after two `requestAnimationFrame` ticks so the active pill never animates in from `x = 0` on initial page load.

### Minimal Drop-In State Hook (Framework-Agnostic Logic)
```ts
export function getInitialVariant(count: number): number {
  const raw = Number(new URLSearchParams(window.location.search).get('v'));
  return Number.isInteger(raw) && raw >= 1 && raw <= count ? raw - 1 : 0;
}

export function syncVariantParam(index: number): void {
  const url = new URL(window.location.href);
  url.searchParams.set('v', String(index + 1));
  window.history.replaceState(null, '', url);
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}
```

## 3. Side-by-Side Comparison Sheet (Required When Showing Screenshots)

Whenever presenting Mode A variants to the user in chat:
- Generate **one single composite image** placing 1 representative screenshot of each variant **side by side horizontally** (equal height, dark neutral gutter, crisp top header label with `1. <Name>`, `2. <Name>`, `3. <Name>`).
- Present this composite image as a plain Markdown image (`![Comparison](file:///abs/path.png)`) so the user can zoom and compare all options together in one view.

## 4. Iterative Refinement Loop & Clean Exit

Never stop showing `ui-explore` prototypes until the user explicitly approves the final design:
- If the user asks for an adjustment, constraint, or hybrid ("use #1 but hide it at rest", "try smaller", "combine #2 with #4"), **keep iterating inside `ui-explore`** with 3-4 focused, structurally distinct variations of that narrowed direction.
- Do not switch to editing final production UI on an ambiguous tweak request; always present the updated interactive variants first and ask for explicit sign-off.

Once the user explicitly approves a winner to implement:
1. Promote the winning variant directly into the real route/component.
2. Delete the picker component, unused variant files and any `?v=` query parsing.
3. Run `ui-review` (`ui-slop-check.mjs --posture <strict|creative|studio>`) followed by `ui-review` Layer 3 separate-context fresh-eyes critique (`ux-critique.md`) on the promoted rendered implementation.
