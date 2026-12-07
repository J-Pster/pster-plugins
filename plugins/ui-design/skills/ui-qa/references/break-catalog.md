# Adversarial UI Stress-Testing Catalog

Use realistic worst-case data — never `"aaaaaaa"` placeholder spam.

---

## 1. Realistic Worst-Case Test Inputs

| Failure class | Realistic input | What it exposes |
|---|---|---|
| Long hyphenated name | `Aleksandra Wiśniewska-Kowalczyk` | Header/card wrapping, avatar flex squeeze (`flex-shrink: 0` missing) |
| Multi-part name + suffix | `Christopher Alexander Montgomery III` | Naive `.split(' ')` initials (`CI` instead of `CM`), awkward truncation |
| Stacked diacritics | `Đặng Thị Ngọc Hân` | Tight `line-height` + `overflow: hidden` clipping top/bottom accents |
| Surrogate pairs / ZWJ emoji | `🦊 Fox`, `👩🏽‍💻 Priya` | `.charAt(0)` / `.slice(0, 1)` producing broken UTF-16 `` → use `Intl.Segmenter` |
| Long unbroken email | `bartholomew.fitzgerald@northwind-industries-holdings.example.com` | Missing `min-w-0` + `overflow-wrap: anywhere` blowing out flex/grid tracks |
| Long compound word (DE) | `Benachrichtigungseinstellungen` (30 chars) | Unwrapped headings overflowing `320px` cards (`overflow-wrap` / `hyphens: auto`) |
| Floating-point math | `0.1 + 0.2`, `$1,234,567.89` | Raw `0.30000000000000004`, missing `Intl.NumberFormat` or `tabular-nums` |
| Pluralization & boundaries | `0`, `1`, `2`, `1,482,910` | `"1 members"`, missing empty state, unformatted big integers |
| Epoch & timezone edges | `1970-01-01T00:00:00Z`, `2099-12-31` | Null-coalesced Unix `0` dates, local-vs-UTC off-by-one day bugs |
| Extreme aspect images | `4000×200` panorama, `200×4000` tall strip, broken `404` URL | Missing `aspect-ratio`, missing `object-fit: cover`, unstyled broken `<img>` alt |
| Collection cardinalities | `0` items, `1` item, `2` items, `1,000+` items | Missing empty state, orphan 1-item grid stretch, unvirtualized scroll jank |
| Deeply nested paths/IDs | `src/features/billing/invoices/2026/inv_01J9XK2M8P4Q7R9T.pdf` | Tail truncation hiding file extension or unique suffix |
| Viewport & accessibility | `320px` width, `200%` browser zoom, `dir="rtl"`, dark mode | Collisions, clipped modals, unflipped directional icons, invisible text |

---

## 2. Truncate vs Wrap vs Clamp vs Middle-Truncate

Pick deliberately per data type instead of slapping `truncate` everywhere:

| Content type | Strategy | Why |
|---|---|---|
| **Numbers, amounts, dates, statuses** | **Never truncate** | Cutting `$12,450` to `$12,4…` is data corruption. Wrap or resize container. |
| **File names, paths, hashes, long IDs** | **Middle-truncate** (`inv_01J…9T.pdf`) | Both prefix and file extension / trailing checksum carry identity. |
| **User names, titles in compact rows** | **Single-line ellipsis** (`min-w-0 truncate`) + full value on detail/tooltip | Keeps dense table/list rhythm stable. |
| **Descriptions, comments, error messages** | **Wrap or multi-line clamp** (`line-clamp-2`/`3` with expand option) | Single-line truncation hides meaning. |
| **Table headers & button labels** | **Keep concise + wrap cleanly** | Never clip action labels on `320px` or `200%` zoom. |

---

## 3. Common Layout Fixes

- **Flex row text overflow:** add `min-w-0` on the text container and `flex-shrink: 0` on adjacent avatars, icons and badges.
- **CSS Grid track blowout:** replace `1fr` with `minmax(0, 1fr)`.
- **Grapheme-safe initials:**
  ```js
  const firstGrapheme = (str) =>
    [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(str.trim())][0]?.segment ?? '';
  ```
- **Stacked diacritic clipping:** keep `line-height >= 1.25` on elements with `overflow: hidden` or add tiny vertical padding (`py-0.5 -my-0.5`).
