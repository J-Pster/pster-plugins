# Cumulative Layout Shift (CLS) Fix Catalog

Target `CLS = 0` on load and zero unexpected shifts after user input. Any shift that moves an interactive control (button, link, input, tab) is **highest severity** because it causes mis-taps.

---

## 1. Images, Media & Embeds
- **Always reserve space upfront:** set explicit `width` + `height` attributes (or CSS `aspect-ratio` on a sized wrapper) on every `<img>`, `<video>`, `<iframe>`, chart and ad/embed container.
- **Skeletons mirror final geometry:** match exact line count, height, padding and aspect ratio of the loaded component — a 40px skeleton replaced by a 140px card creates massive CLS.

## 2. Web Fonts (FOUT / Metric Mismatch)
- Preload critical primary fonts and pair with fallback font metric overrides (`size-adjust`, `ascent-override`, `descent-override`, `line-gap-override`) or `next/font` / framework metric matching so fallback and webfont occupy identical line heights and widths.
- Avoid late-swapping decorative display fonts on above-the-fold heroes (`font-display: optional` or matched metrics).

## 3. Buttons & Labels That Change Width on State Change
When `"Save"` switches to `"Saving..."` or `"Copied!"`, reserve the widest label's width with a CSS grid stack so nothing beside the button shifts:

```css
.stable-button {
  display: inline-grid;
  place-items: center;
}
.stable-button > span {
  grid-area: 1 / 1;
}
.stable-button > span[data-hidden="true"] {
  visibility: hidden;
}
```

## 4. Bold-on-Hover / Active Tabs Shifting Siblings
Changing `font-weight: 400 -> 600` widens text and pushes adjacent tabs sideways. Reserve the bold width using an invisible pseudo-element:

```css
.tab-label {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
}
.tab-label::after {
  content: attr(data-text);
  font-weight: 600;
  height: 0;
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
  user-select: none;
}
```

## 5. Scrollbars, Mobile Toolbars & Async Data
- **Scrollbar jump between short and tall views / modal lock:** set `scrollbar-gutter: stable` on the scrolling root so appearing/disappearing classic scrollbars never nudge centered layouts by `15px`.
- **Mobile address bar jump:** use `100svh` (not `100dvh`) for hero/above-the-fold blocks so scrolling past the browser chrome does not resize the section mid-scroll. Use `100dvh` only for fixed full-viewport app shells.
- **Dynamic banners / cookie bars / auth headers:** never insert async banners above already-painted content. Reserve their slot, dock them to the bottom, or overlay cleanly (`position: fixed`).
- **Filter/sort/pagination flicker:** preserve previous rows during refetch (`placeholderData: keepPreviousData` / optimistic dimmed list) instead of collapsing the list to a tiny spinner and re-expanding it.
- **Inline form errors:** reserve error-line min-height on tight horizontal forms, or place errors cleanly where they do not jump the submit button away from the pointer mid-click.
