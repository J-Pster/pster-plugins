# Divergent Variant Prototyping & Floating Picker

Use when the user wants to compare 3–5 genuinely distinct UI directions in the browser before committing to one.

---

## 1. What Makes Variants Actually Divergent

Never burn 4 variants on the same layout with different accent hex codes. Vary at least **two structural axes** per variant:
- **Layout geometry:** single focused column vs master-detail split vs multi-pane workbench vs bottom-sheet drawer.
- **Information density:** compact high-density operator table vs spacious progressive-disclosure cards.
- **Interaction model:** inline editing vs modal flow vs command-palette-first vs side inspector.
- **Visual hierarchy:** typography-led flat surfaces vs subtle elevated cards vs strong editorial contrast block.

Name each variant concisely by its architectural thesis (`1. Split Inspector`, `2. Dense Ledger`, `3. Guided Focus`), never `Option A / Option B`.

---

## 2. Floating Keyboard Picker Spec

Keep the picker strictly dev/prototype-only, floating bottom-center (`z-index: 9999`), unobtrusive, and removable in one delete:

- **Visual style:** compact dark-glass pill (`background: oklch(0.16 0 0 / 0.85)`, `backdrop-filter: blur(12px)`, `1px solid oklch(1 0 0 / 0.12)`, `border-radius: 9999px`, `color: white`, monospace keycaps).
- **Controls:**
  - `1`–`N` number keys switch directly to variant `1`–`N` (ignore keypresses when focus is inside `<input>`, `<textarea>`, `<select>`, or `[contenteditable]`).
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

## 3. Clean Exit

Once the user selects a winner:
1. Promote the winning variant directly into the real route/component.
2. Delete the picker component, unused variant files and any `?v=` query parsing.
3. Run `ui-review` (`ui-slop-check.mjs`) on the promoted implementation.
