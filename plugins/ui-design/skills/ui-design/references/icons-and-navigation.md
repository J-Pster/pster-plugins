# Icons, Navigation Laws & State Discipline

---

## 1. Icon Craftsmanship

### Match stroke weight to adjacent text
Using a 24px icon grid as reference:

| Adjacent text | Icon stroke | Inline sizing |
|---|---|---|
| Regular (`400`, `14-16px`) | `1.5px` | `1em-1.25em` |
| Medium / Semibold (`500-600`) | `2px` | `1em-1.25em` |
| Bold (`700`) or standalone badge | `2.5px` | `1.25em` |

- **One icon library per surface.** Never mix Lucide, Heroicons, Tabler and hand-drawn SVGs in the same toolbar or screen.
- **Design/render at crisp grid sizes (`16`, `20`, `24`)**; avoid arbitrary `17px` / `21px` scaling that blurs 1px strokes on non-Retina displays.
- **Single `currentColor` SVG per icon.** Drive hover, active, selected and disabled states strictly via CSS `color` and `opacity` instead of swapping colored asset files.
- **Outline default, filled active.** In navigation bars, tabs and bookmark/like toggles, use outline icons at rest and filled variants for the active/selected state.
- **Local SVGs only.** Bundle icons locally (never hotlink remote icon CDNs at runtime).

### RTL Icon Flipping Matrix
Apply `[dir="rtl"] .icon-directional { scale: -1 1; }` **only** to directional glyphs:
- **Flip:** back/forward arrows, chevrons, text alignment, indent/outdent, list bullets, send/reply/forward, undo/redo, speaker sound waves, drawer/sidebar collapse icons.
- **Never flip:** brand logos, checkmarks, clocks/timers, search magnifying glasses, pencils, scissors, coffee cups, media playback controls (play/pause/skip stay LTR globally), question marks (unless Arabic script `؟`).

---

## 2. Navigation Laws

Clear spatial and state rules prevent frustrating web and mobile flows:

1. **Back undoes navigation, never events.** Pressing Back returns to the previous screen/view; it never cancels an already-committed action, deletes an item, or replays a mutation.
2. **Sheet vs Modal vs Route:**
   - **Sheet / Drawer:** single-step contextual pickers, filters, quick previews or action menus anchored to the current screen.
   - **Modal / Dialog:** focused, self-contained tasks or confirmations that require a decision before returning. **A sheet that grows a second step was a modal (or a route) all along.**
   - **Route (URL):** anything a user might bookmark, refresh, share by link, or step through in multiple stages. **If a link could open it, it is a route, not a `useState` sheet.**
3. **One-way doors leave the stack.** After completing an irreversible flow (checkout confirmed, onboarding finished, account deleted, form submitted), replace history instead of pushing so Back never drops the user back onto a stale submit screen.
4. **Block Back in exactly two cases:**
   - An irreversible network request is currently in flight (payment, transfer, destructive delete).
   - A modal/editor has unsaved user edits (prompt to discard or stay).
   Never trap Back on ordinary read/browse screens.
5. **URL owns view state.** Filters, active tabs, pagination, sort order and search queries should live in the URL so Refresh, Back/Forward and link sharing preserve exactly what the user sees.
6. **Relative vs absolute timestamps:** show relative time (`5m ago`, `Yesterday`) for recent items, and switch to an explicit absolute date after ~7 days (with full timestamp on hover/title).

---

## 3. Optimistic vs Authoritative State Updates

- **Optimistic updates (instant UI feedback + rollback on error):** use ONLY for low-stakes, easily reversible edits (likes, bookmarks, toggling a checkbox, renaming a draft, reordering a list). Always implement rollback + error toast if the request fails.
- **Authoritative updates (wait for server confirmation):** required for consequential or irreversible actions (payments, role/permission changes, billing updates, destructive deletes, publishing). Disable re-submission while in flight (keep visible button text stable - swap label in place with reserved width).
- **Guard against race conditions / stale polls:** when combining optimistic UI with polling or live refetching, track in-flight mutation IDs (or version stamps) so an older poll response cannot overwrite a newer user action and cause flicker.

---

## 4. Header Dropdown Accessibility & Pointer-Safe Corridors

### Disclosure vs. Menubar Law (WAI-ARIA APG)
- **Website primary nav & mega-dropdowns MUST use Disclosure Navigation:** mark up `<nav><ul><li><button aria-expanded="false" aria-controls="panel-id">`, preserve standard `Tab` order through trigger and panel links, toggle on `Enter`/`Space`, close on `Escape` **returning focus to the trigger `<button>`**, and close on `focusout` when `!navRef.contains(e.relatedTarget)`.
- **Never use `role="menubar"` or `role="menu"`** on site navigation or multi-column mega-menus - ARIA menu roles forbid rich HTML headings/cards, hijack `Tab`, and break screen-reader link navigation.
- **Reserve roving `tabindex` (`0` / `-1`) + Arrow/Home/End keys** strictly for application toolbars, context/action menus, tablists, and command palettes.

### Pointer-Safe Hover Corridors
- **Vertical gap bridge (trigger -> panel):** bridge the margin between trigger and floating panel with a zero-JS pseudo-element so crossing the gap never triggers `mouseleave`:
  ```css
  .dropdown-panel::before {
    content: "";
    position: absolute;
    inset: -10px 0 auto 0; /* match exact trigger-to-panel gap */
    height: 10px;
  }
  ```
- **Diagonal traversal across sibling triggers / submenus:** keep the active panel open while the pointer travels inside the triangle from its exit point to the panel's near corners. Prefer Floating UI `safePolygon({ requireIntent: true, buffer: 8 })`, or use the 6-line cross-product grace check with a `~250ms` fallback timeout:
  ```js
  export function inSafeTriangle(p, a, b, c) {
    const sign = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
    const d1 = sign(p, a, b), d2 = sign(p, b, c), d3 = sign(p, c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }
  ```
