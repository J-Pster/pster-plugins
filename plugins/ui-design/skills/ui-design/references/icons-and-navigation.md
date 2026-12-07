# Icons, Navigation Laws & State Discipline

---

## 1. Icon Craftsmanship

### Match stroke weight to adjacent text
Using a 24px icon grid as reference:

| Adjacent text | Icon stroke | Inline sizing |
|---|---|---|
| Regular (`400`, `14–16px`) | `1.5px` | `1em–1.25em` |
| Medium / Semibold (`500–600`) | `2px` | `1em–1.25em` |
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
- **Authoritative updates (wait for server confirmation):** required for consequential or irreversible actions (payments, role/permission changes, billing updates, destructive deletes, publishing). Disable re-submission while in flight (keep visible button text stable — swap label in place with reserved width).
- **Guard against race conditions / stale polls:** when combining optimistic UI with polling or live refetching, track in-flight mutation IDs (or version stamps) so an older poll response cannot overwrite a newer user action and cause flicker.
