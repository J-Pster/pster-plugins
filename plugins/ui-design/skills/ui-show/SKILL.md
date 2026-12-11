---
name: ui-show
description: Renders an interactive, faithful HTML preview of the current UI directly from the real source code (mobile or web) using real vector icons extracted from the project's node_modules and structured JSON fixture data, so the user can inspect layout, states, themes, and interactions without booting an emulator or dev server. Use when the user asks to "show the current UI", "mostra a UI atual", "visualiza essa tela aqui", "monta a tela como está hoje", "preview without emulator", "ui-show", or "/ui-show".
---

# UI Show

> **Paths:** commands below use `${CLAUDE_SKILL_DIR}` for this skill's own folder. Claude Code expands it automatically. In any other agent, replace `${CLAUDE_SKILL_DIR}` with the folder this `SKILL.md` was loaded from (for example `~/.agents/skills/ui-show`).

Build a **pixel-faithful, interactive HTML preview** of one or more screens **as they exist in the codebase right now**, driven by a **structured JSON data file** and **real vector icons extracted directly from the project's own icon font (`node_modules`)** — zero Unicode placeholders, zero CDN fetches, zero emulator boot time.

**Key distinction from sibling skills:**
- **`ui-show`** — faithful snapshot of the **current** implementation in code (zero unsolicited redesigns).
- **`ui-explore`** — divergent 3–5 variant prototyping for exploring **new** directions.
- **`ui-design` / `ui-review` / `ui-qa`** — redesigning, auditing, or stress-testing.

---

## Core Architecture (Data JSON + Real Icon Sprite + Template)

Never fake production icons with Unicode glyphs (`◔`, `▣`, `△`, `□`) or guess colors. Use the bundled Python pipeline:

1. **`scripts/extract-icons.py`** — reads the project's real icon font (`node_modules/@expo/vector-icons/.../Fonts/<Pack>.ttf` + `glyphmaps/<Pack>.json`, e.g., `Ionicons`, `MaterialIcons`, `Feather`, `FontAwesome`) via `fontTools`, extracts the exact vector `<path d="..."/>` for every requested icon, and emits a tiny inline `<svg>` `<symbol>` sprite (~4–8 KB, 100% offline, pixel-identical to Android/iOS production).
2. **`scripts/build-show.py`** — compiles `--template <template.html>` + `--data <data.json>` + `--repo <project-root>` into one self-contained HTML file by:
   - Auto-discovering every icon name in `data.json` (`icon`, `activeIcon`, `inactiveIcon`, `iconName`) and in the template (`ic('icon-name')`).
   - Extracting those exact `<symbol id="ic-<name>">` glyphs from `<repo>/node_modules`.
   - Injecting `<!--__UI_SHOW_ICONS__-->` (the SVG sprite) and `/*__UI_SHOW_DATA__*/` (the JSON data payload).

---

## Workflow

1. **Read the real source code first (mandatory — zero-drift fidelity rule):**
   - Inspect the exact screen component(s), child cards/rows/banners, exact icon names (`Ionicons` / `MaterialIcons` / etc.), and the project's real theme token files (dark and light palettes, border-radius scale, typography, spacing).
   - **NEVER guess or invent hex colors, border radii, avatar shapes, header chrome, tab bar chrome, or extra badges/pills.** Copy exact token values from the repo's real theme files (e.g., `dark-colors.ts`, `colors.ts`) and mirror untouched chrome (`DashboardHeader`, `ProfileHeaderButton`, `FloatingTabBar`, untouched cards) 1:1 from their real source components so **only** the explicitly changed elements differ from the live app.

2. **Author a structured fixture & theme JSON (`<scratch>/<name>-data.json`):**
   - Put all fake/realistic domain data, theme tokens (`dark` and `light`), navigation tabs (with `icon` and `activeIcon`), action tiles, lists, offline queue items, and states (`online`, `offline`, `empty`, etc.) in JSON so changing scenarios or stress-testing never requires rewriting HTML.
   - Use realistic domain-authentic fixtures (never `Lorem ipsum` or generic AI placeholder names).

3. **Author a clean HTML template (`<scratch>/<name>-template.html`):**
   - Include `<!--__UI_SHOW_ICONS__-->` inside `<body>` and `const DATA = /*__UI_SHOW_DATA__*/;` inside `<script>`.
   - Render every icon through a tiny helper:
     ```js
     function ic(name, size = 18, cls = '') {
       return `<svg class="ic ${cls}" width="${size}" height="${size}" aria-hidden="true"><use href="#ic-${name}"/></svg>`;
     }
     ```
   - Scope the app's dark/light CSS variables inside `.app-dark` / `.app-light` (never override host `:root` theme tokens).
   - **Mobile viewport standard (mandatory for mobile screens):** always size each phone frame to **iPhone 13 (`390px × 844px`)** with fixed height (`height: 844px; overflow: hidden`) and real internal vertical scrolling (`flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch`) on the screen scroll area while keeping the status bar / header / floating bottom tab bar anchored identically to mobile — never stretch the phone taller than `844px` to fit overflowing content.
   - Provide top controls for **Screen view**, **Theme (Dark / Light)**, and **Real states** (`Online`, `Offline + Queue`, `Empty`), plus working scroll, accordions, jump links, filters, and tab navigation.

4. **Compile with `build-show.py`:**
   ```bash
   python3 "${CLAUDE_SKILL_DIR}/scripts/build-show.py" \
     --template <scratch>/<name>-template.html \
     --data <scratch>/<name>-data.json \
     --repo /abs/path/to/project \
     --pack Ionicons \
     --out <target-html-path>
   ```

5. **Deliver inline when supported, with browser fallback:**
   - **If running inside Orca with `ORCA_CHAT_SCRATCH_DIR` set:**
     - Read `/opt/Orca/resources/native-chat-visuals/skills/orca-chat-visuals/SKILL.md` first and output `--out "$ORCA_CHAT_SCRATCH_DIR/<unique-name>.html"` (under 512 KB, no `100vh`, no local images when using inline `<script>`).
     - Embed it directly in the reply on its own line: `::orca-visual{file="<unique-name>.html" title="<Screen(s)> — Current UI"}`.
   - **Otherwise:** save to the session scratch folder and return clickable `file://` links.
