---
name: ui-design
description: Design, polish, or redesign web/native UI with studio-grade, concept-first anti-slop craft, typography, surfaces, icons.
---

# UI Design

Craft interfaces that feel engineered for their specific product, never assembled from generic AI templates. Works with any stack (Tailwind, plain CSS, CSS Modules, Angular, React, Vue, Svelte, Astro, Expo/React Native).

**Read references on demand** (do not dump all of them into context for a small change):
- `references/studio-craft.md` - Craft Posture spectrum (`Strict System` vs `Creative-Within-Rules` vs `Concept-First Studio`), Allowed vs. Forbidden Creative-Within-Rules matrix, 4 Default AI Looks & Overcorrection Trap, concept-first worldbuilding & color-commitment grammars, Signature Move x Frequency Gate, Swap Test & Silhouette/Squint Test, and full Studio Loop.
- `references/surfaces-and-type.md` - concentric radii, optical alignment, OKLCH shadows vs borders, tonal surface ladders, light-mode anti-white-on-white separation, multi-panel resilience (OLED/IPS/VA/TN), deterministic WCAG/APCA/CIELAB contrast math (`scripts/contrast-audit.mjs`), hit areas, typography rendering, and compact telemetry widgets.
- `references/icons-and-navigation.md` - icon stroke weights, `currentColor`, RTL flipping, Navigation Laws (back, sheets vs modals vs routes, one-way doors), optimistic vs authoritative state updates, header dropdown a11y (Disclosure vs. Menubar), and pointer-safe hover corridors.
- `references/steering-moves.md` - playbooks for `bolder`, `quieter`/`distill`, `polish` (4-way drift triage), `clarify`, `colorize`, and mobile-web / iOS / Android native baselines.

Companion skills in this plugin:
- Motion, gestures, choreography or removal -> `ui-motion`
- Static slop lint, 85-rule engineering audit or fresh-eyes critique -> `ui-review`
- Adversarial worst-case data, CLS hunting or real-browser checks -> `ui-qa`
- Divergent 3-5 variant prototyping or 1:1 screenshot-to-UI -> `ui-explore`
- Faithful interactive HTML preview of existing screens as-is -> `ui-show`

---

## 1. Ground Before Writing Code

### Match the project's system first
Never introduce a second styling system (do not add inline Tailwind to a CSS Modules repo or vice versa) and never override an established font family or token file unless redesign is explicitly requested. Inspect existing tokens, theme files, `DESIGN.md` / `STYLEGUIDE.md`, and sibling screens first.

### Classify Visual Authority
State which level applies before editing:
- **Preserve:** existing design system is authoritative; use its tokens, components and layout grammar.
- **Expand:** existing system exists, but this surface needs new components or states derived from it.
- **Replace:** deliberate redesign of an existing screen. **Refinement preserves; redesign replaces** - never split the difference into half-polished leftovers of the discarded look.
- **Create:** net-new product or surface with no visual system yet.

### Classify the Visitor Mode (per surface, not per product)
A single product can have a Persuade landing page, an Operate app, and a Read docs section:
- **Persuade** (landing, pricing, onboarding pitch): visual identity may own composition and narrative pacing.
- **Operate** (apps, dashboards, settings, admin, tools): **familiarity beats novelty.** People who use tools like this should know where everything is before they notice the aesthetic. The visual identity lends **four things only**: type, palette, density, and (outside `Strict System`) at most one restrained signature move. It never invents a novel navigation model or weird controls. Product UI's failure mode is strangeness without purpose, not restraint.
- **Read** (docs, articles, changelogs, legal): identity owns the frame and serves the reading column (`~65ch`).
- **Experience** (portfolios, galleries, interactive demos): the artifact leads and chrome recedes.

### Classify Craft Posture (how far to push originality)
Pair Visual Authority and Visitor Mode with one explicit Craft Posture (full playbook in `references/studio-craft.md`):
- **Strict System** (`Preserve` + `Operate`/`Read`): follow existing tokens, primitives, and layout grammar strictly; zero visual invention.
- **Creative-Within-Rules** (`Preserve`/`Expand`): keep every locked token (palette, typeface, radius scale), but achieve studio-grade distinctiveness through spatial composition, typographic rhythm, hierarchy, tactile craft, and **one** restrained signature move.
- **Concept-First Studio** (`Create`/`Replace`): start from a domain-native visual concept (never adjectives like "clean/minimal/premium"), explore 3 distinct conceptual directions via `ui-explore` before committing, and earn **one** memorable signature move.

### Write a 7-line UI Contract (for new screens or redesigns)
Before building a non-trivial screen, write down:
1. **Audience & primary task** - who is here and what single decision or action matters most.
2. **Posture, concept & signature move** - state the Craft Posture; for `Creative-Within-Rules` or `Concept-First Studio`, name the domain-native visual concept and **one** signature move (scroll fade-ups and hover lifts do not count).
3. **Default look & overcorrection trap** - name which of the **4 Default AI Looks** (Paper Edition, Launch Page, Generic Dashboard, Dark Dev Tool) or the **Studio Portfolio overcorrection** (off-white + giant headline + numbered mono labels + header clock) this category drifts into, and how your concept avoids it.
4. **Required objects & states** - loading, empty, error, partial, success, permission/read-only.
5. **Locked tokens & color commitment** - state the color commitment strategy (`Restrained` for `Operate`/`Read` and `Strict System`; or `Committed` / `Full Palette` / `Drenched` for `Create`/`Replace` `Persuade`/`Experience`), 1 neutral family (warm OR cool, never mixed), and 1 stated border-radius scale.
6. **Forbidden patterns** - what must stay out of this screen.
7. **Done when (incl. Swap Test)** - observable verification criteria, plus passing the **Swap Test** (dropping a competitor's logo onto the layout would feel unmistakably wrong).

Keep `PRODUCT.md` (durable product truth: users, job, constraints, real facts - zero visual recipes) separate from `DESIGN.md` (visual tokens and named rules). When creating a new visual system, write or update `DESIGN.md` **after** shipping from real code - a rulebook written before building gets defended against reality instead of describing it.

---

## 2. The Anti-Slop Craft Floor

These rules hold across every surface unless the product contract explicitly demands an exception:

1. **Coherent neutral family & declared color commitment.** Pick warm grays OR cool grays, never mix slate with stone. Under `Restrained` (`Operate`/`Read` and `Strict System`), stick to 1 accent hue and keep summaries, counts, metadata, and chrome neutral (reserving saturated color for primary actions and semantic status badges). Under declared `Committed` / `Full Palette` / `Drenched` strategies (`Create`/`Replace`), limit to 2-4 disciplined color roles while keeping text contrast `>= 4.5:1`.
2. **One corner-radius scale.** Every radius comes from the stated scale; nest concentrically (`outer = inner + padding`, see `references/surfaces-and-type.md`).
3. **Max two levels of surface nesting.** Never wrap a card inside a patterned panel inside another card. Never add a border/card wrapper around a component that is already a card.
4. **Zero emoji in UI chrome.** Never put emoji or raw Unicode arrows/stars in buttons, headings, nav items, tabs or labels; use one consistent icon set.
5. **One label per intent.** Pick one wording across the app (`Sign in` OR `Log in`, `Get started` OR `Start free`) and never vary interface nouns for literary effect.
6. **Emphasis stays inside the typeface family.** Use weight, size, spacing or contrast - avoid dropping random italic-serif words inside sans headlines as a decorative tic.
7. **Full state cycles are mandatory.** Every data-driven view implements loading, empty, error and populated states; every control has real behavior (zero `href="#"`, empty `onClick`, or "coming soon" dead buttons).
8. **Kill unchosen AI defaults:**
   - No kicker/eyebrow chips above every heading (`✦ FEATURES`, `01 / OVERVIEW`).
   - No gradient text, purple/indigo default gradients, sparkle/confetti badges, radial spotlight halos, or decorative pulsing dots.
   - No generic 4-card KPI dashboard header (`Total Revenue / Active Users / Conversion Rate`) unless those are the real primary task metrics.
   - No side-stripe `border-l-4` accent bars on rounded cards.
   - No stacking a 1px solid border under a wide soft shadow on the same surface - declare elevation once (border OR layered shadow).
   - **No "2000s ERP / Wireframe Light Mode" overcorrection:** never fix white-on-white by stacking 3+ competing mid-grays, darkening the root light canvas below `L* 95.5`, using steel-blue neutral chrome (`OKLCH C > 0.006 @ H 230-275deg`), or slapping `>= 3:1` SC 1.4.11 input borders onto text-labeled secondary buttons.
   - **Check model priors & 4 Default AI Looks (Rule of 3):** if the screen shares 3+ traits with the Paper Edition (serif + 1 italic accent word + mono eyebrows), Launch Page (black + purple glow + tilted screenshot), Generic Dashboard (4 KPI sparkline cards), Dark Dev Tool (grid + terminal mock + pulsing dot), or the Studio Portfolio overcorrection (off-white + giant headline + numbered mono labels + header clock), return to the concept (`references/studio-craft.md`). Avoid reflex fonts (*Inter-as-display, Space Grotesk, Plus Jakarta Sans, Fraunces, Playfair Display, Syne, DM Sans, Outfit*) when creating a new brand identity - if an existing repo already uses one, preserve it.
9. **Nothing jumps.** Keep row and button dimensions stable across state changes (swap copy in place; reserve label width instead of growing/shrinking buttons when saving).
10. **No duplicate information.** Never place a progress bar beside an item that already displays progress, or repeat a count already visible in the header.
11. **Marketing flair stays out of product UI.** Text reveals, number tickers, hero illustrations, ambient shaders and decorative gradients belong on Persuade pages, not inside Operate screens.

---

## 3. UI Copy & Form Honesty

- **Say each idea once.** If the heading explains the state, the subcopy must add new information or be deleted.
- **No AI placeholder cast or fake metrics.** Never invent `Priya`, `Okafor`, `Elara`, `Kestrel`, `Halcyon`, `Fieldnote`, `Lumen`, `Acme Corp`, `Lorem ipsum`, or fabricated stat strips (`99.9% uptime`, `10k+ teams`). Use real product data or obviously marked domain-authentic fixtures.
- **Watch 2nd-gen copy slop.** Do not replace hype words ("elevate", "seamless") with virtue-word slop ("calm", "quiet", "honest", "thoughtful") or repeat contrast frames ("X, not Y" / "rather than") in every section.
- **Longer product & marketing copy (`Persuade` / `Read` modes, onboarding, empty states):** if `write-like-human` / `writing-rules/scripts/cli.ts` is installed in the workspace, draft and lint longer prose through it; otherwise edit directly for concrete product specifics, human cadence, and zero AI tics.
- **Forms never punish the user:**
  - Never pre-disable the submit button; allow submission to reveal clear inline validation.
  - Never block typing or paste (`onPaste` + `preventDefault`).
  - Validate on submit (and clear errors as fixed), bind errors via `aria-describedby`, and move focus to the first invalid field.
  - Trim trailing whitespace from IME/autocomplete inputs before rejecting.
  - Use `>= 16px` font size on mobile inputs to prevent iOS auto-zoom; never disable pinch-zoom (`user-scalable=no` / `maximum-scale=1`).
  - Never display a fake `"Thank you"` / `"Saved"` confirmation without a real backend/persistence call.
  - Verify the full validation recovery loop: `invalid input -> error shown -> fix -> blur/submit -> error cleared -> navigate away & return -> no stale error marker`.

---

## 4. AI & Agent Interface Discipline

When building chat, copilots, tool execution, traces or approval workflows:
- **Wait-time threshold:** `< 1s` or optimistic updates → show **nothing** (no flashing spinner). Waiting with no detail → minimal indicator. Real multi-step reasoning with sources/steps → collapsible reasoning block. Known layout loading → matching skeleton.
- **Honest status labels:** only show `"Searching the web"` or `"Reading files"` when the system actually emits that phase; if you only know `status === "streaming"`, say `"Thinking"` or `"Working"`.
- **One animated item per area:** one message, card, panel or composer gets at most one active animation at a time - never two animated items side by side.
- **Human-readable tool calls:** summarize each tool call in one plain line (`Searched docs for "webhooks"`), not raw JSON. Group consecutive tool calls into one collapsible block; break the group whenever assistant text arrives to preserve chronology.
- **Resolved approvals stay visible:** after a user approves or denies an action, morph the card into its resolved state in the timeline instead of deleting it. Guard optimistic decisions against stale polling responses overwriting the user's choice.

---

## 5. Before Calling It Done

1. Run the deterministic contrast auditor (`node "${CLAUDE_SKILL_DIR}/scripts/contrast-audit.mjs" --tokens <theme-file> --theme all --suggest`) on light and dark tokens to verify text (WCAG + APCA), calibrated surface separation (`surface-bordered dL* >= 3.5 / L* >= 95.5`, `surface-borderless dL* >= 5.0`, `surface-tint dL* >= 2.2`), SC 1.4.11 borders scoped to entry controls (`button-border` `1.45-2.3:1`), light neutral chroma caps (`OKLCH C <= 0.005`), and degraded-display resilience (TN/VA + 5% glare).
2. Run the static slop linter from `ui-review` (`ui-slop-check.mjs --posture strict|creative|studio`) matching the chosen Craft Posture on changed files.
3. Check surfaces, alignment, states and dark mode against `references/surfaces-and-type.md`.
4. For non-trivial UI work, verify the real rendered output across desktop and mobile viewports (and run `ui-review` / `ui-qa` when shipping significant changes).
