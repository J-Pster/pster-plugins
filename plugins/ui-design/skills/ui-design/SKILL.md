---
name: ui-design
description: Generic, framework-agnostic UI design direction, anti-slop craft floor, visual polish and steering moves for web, mobile-web and native apps. Covers Visitor Modes (Persuade, Operate, Read, Experience), Visual Authority, UI Contracts, surfaces (concentric radii, optical alignment, OKLCH shadows, neutral image outlines, hit areas), typography, icons, navigation laws, AI/agent UI restraint, mobile-web native feel, and targeted adjustments (bolder, quieter, distill, polish, clarify, colorize). Use when building, redesigning, polishing or steering any UI, screen, component, form, dashboard or landing page, or when the user says "desenha essa UI", "melhora o visual", "tira cara de IA", "deixa mais bonito", "faz o design dessa tela", "anti-slop", "design this UI", "polish the interface", "make it bolder", "simplify this screen", "clean up the layout", "mobile-native feel".
---

# UI Design

Craft interfaces that feel engineered for their specific product, never assembled from generic AI templates. Works with any stack (Tailwind, plain CSS, CSS Modules, Angular, React, Vue, Svelte, Astro, Expo/React Native).

**Read references on demand** (do not dump all of them into context for a small change):
- `references/surfaces-and-type.md` — concentric radii, optical alignment, OKLCH shadows vs borders, pure black/white image outlines, hit areas, typography rendering, dark-mode 3-axis compensation, OKLCH contrast math.
- `references/icons-and-navigation.md` — icon stroke weights, `currentColor`, RTL flipping, Navigation Laws (back, sheets vs modals vs routes, one-way doors), optimistic vs authoritative state updates.
- `references/steering-moves.md` — playbooks for `bolder`, `quieter`/`distill`, `polish` (4-way drift triage), `clarify`, `colorize`, and mobile-web / iOS / Android native baselines.

Companion skills in this plugin:
- Motion, gestures, choreography or removal → `ui-motion`
- Static slop lint, 85-rule engineering audit or fresh-eyes critique → `ui-review`
- Adversarial worst-case data, CLS hunting or real-browser checks → `ui-qa`
- Divergent 3–5 variant prototyping or 1:1 screenshot-to-UI → `ui-explore`

---

## 1. Ground Before Writing Code

### Match the project's system first
Never introduce a second styling system (do not add inline Tailwind to a CSS Modules repo or vice versa) and never override an established font family or token file unless redesign is explicitly requested. Inspect existing tokens, theme files, `DESIGN.md` / `STYLEGUIDE.md`, and sibling screens first.

### Classify Visual Authority
State which level applies before editing:
- **Preserve:** existing design system is authoritative; use its tokens, components and layout grammar.
- **Expand:** existing system exists, but this surface needs new components or states derived from it.
- **Replace:** deliberate redesign of an existing screen. **Refinement preserves; redesign replaces** — never split the difference into half-polished leftovers of the discarded look.
- **Create:** net-new product or surface with no visual system yet.

### Classify the Visitor Mode (per surface, not per product)
A single product can have a Persuade landing page, an Operate app, and a Read docs section:
- **Persuade** (landing, pricing, onboarding pitch): visual identity may own composition and narrative pacing.
- **Operate** (apps, dashboards, settings, admin, tools): **familiarity beats novelty.** People who use tools like this should know where everything is before they notice the aesthetic. The visual identity lends **four things only**: type, palette, density, and one signature move. It never invents a novel navigation model or weird controls. Product UI's failure mode is strangeness without purpose, not restraint.
- **Read** (docs, articles, changelogs, legal): identity owns the frame and serves the reading column (`~65ch`).
- **Experience** (portfolios, galleries, interactive demos): the artifact leads and chrome recedes.

### Write a 6-line UI Contract (for new screens or redesigns)
Before building a non-trivial screen, write down:
1. **Audience & primary task** — who is here and what single decision or action matters most.
2. **Category default & predictable opposite** — name the cliché template for this category AND its obvious opposite (e.g. dark neon SaaS vs sterile white minimalism). **Choosing the opposite is still a rut**; name what this product actually shows that neither cliché has.
3. **Required objects & states** — loading, empty, error, partial, success, permission/read-only.
4. **Locked tokens** — 1 accent hue, 1 neutral family (warm OR cool, never mixed), 1 stated border-radius scale.
5. **Forbidden patterns** — what must stay out of this screen.
6. **Done when** — observable verification criteria.

Keep `PRODUCT.md` (durable product truth: users, job, constraints, real facts — zero visual recipes) separate from `DESIGN.md` (visual tokens and named rules). When creating a new visual system, write or update `DESIGN.md` **after** shipping from real code — a rulebook written before building gets defended against reality instead of describing it.

---

## 2. The Anti-Slop Craft Floor

These rules hold across every surface unless the product contract explicitly demands an exception:

1. **One accent hue, one neutral family.** Pick warm grays OR cool grays, never mix slate with stone. Keep summaries, counts, metadata and chrome neutral; reserve saturated color for primary actions and semantic status badges.
2. **One corner-radius scale.** Every radius comes from the stated scale; nest concentrically (`outer = inner + padding`, see `references/surfaces-and-type.md`).
3. **Max two levels of surface nesting.** Never wrap a card inside a patterned panel inside another card. Never add a border/card wrapper around a component that is already a card.
4. **Zero emoji in UI chrome.** Never put emoji or raw Unicode arrows/stars in buttons, headings, nav items, tabs or labels; use one consistent icon set.
5. **One label per intent.** Pick one wording across the app (`Sign in` OR `Log in`, `Get started` OR `Start free`) and never vary interface nouns for literary effect.
6. **Emphasis stays inside the typeface family.** Use weight, size, spacing or contrast — avoid dropping random italic-serif words inside sans headlines as a decorative tic.
7. **Full state cycles are mandatory.** Every data-driven view implements loading, empty, error and populated states; every control has real behavior (zero `href="#"`, empty `onClick`, or "coming soon" dead buttons).
8. **Kill unchosen AI defaults:**
   - No kicker/eyebrow chips above every heading (`✦ FEATURES`, `01 / OVERVIEW`).
   - No gradient text, purple/indigo default gradients, sparkle/confetti badges, radial spotlight halos, or decorative pulsing dots.
   - No generic 4-card KPI dashboard header (`Total Revenue / Active Users / Conversion Rate`) unless those are the real primary task metrics.
   - No side-stripe `border-l-4` accent bars on rounded cards.
   - No stacking a 1px solid border under a wide soft shadow on the same surface — declare elevation once (border OR layered shadow).
   - **Check model priors:** resist defaulting to cream ground + serif display + italic accents (warm/editorial prior) or thin borders + grid backgrounds + `feTurbulence` grain (technical prior), and avoid reflex fonts (*Inter-as-display, Space Grotesk, Plus Jakarta Sans, Fraunces, Playfair Display, Syne, DM Sans, Outfit*) when creating a new brand identity — if an existing repo already uses one, preserve it.
9. **Nothing jumps.** Keep row and button dimensions stable across state changes (swap copy in place; reserve label width instead of growing/shrinking buttons when saving).
10. **No duplicate information.** Never place a progress bar beside an item that already displays progress, or repeat a count already visible in the header.
11. **Marketing flair stays out of product UI.** Text reveals, number tickers, hero illustrations, ambient shaders and decorative gradients belong on Persuade pages, not inside Operate screens.

---

## 3. UI Copy & Form Honesty

- **Say each idea once.** If the heading explains the state, the subcopy must add new information or be deleted.
- **No AI placeholder cast or fake metrics.** Never invent `Priya`, `Okafor`, `Elara`, `Kestrel`, `Halcyon`, `Fieldnote`, `Lumen`, `Acme Corp`, `Lorem ipsum`, or fabricated stat strips (`99.9% uptime`, `10k+ teams`). Use real product data or obviously marked domain-authentic fixtures.
- **Watch 2nd-gen copy slop.** Do not replace hype words ("elevate", "seamless") with virtue-word slop ("calm", "quiet", "honest", "thoughtful") or repeat contrast frames ("X, not Y" / "rather than") in every section.
- **Longer product & marketing copy (`Persuade` / `Read` modes, onboarding, empty states):** when a screen includes real prose (landing page copy, hero + feature sections, help text, release banners), draft and lint the copy through `write-like-human` (and `writing-rules/scripts/cli.ts`) so it reads like a human wrote it, with concrete product specifics and zero AI tics.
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
- **One animated item per area:** one message, card, panel or composer gets at most one active animation at a time — never two animated items side by side.
- **Human-readable tool calls:** summarize each tool call in one plain line (`Searched docs for "webhooks"`), not raw JSON. Group consecutive tool calls into one collapsible block; break the group whenever assistant text arrives to preserve chronology.
- **Resolved approvals stay visible:** after a user approves or denies an action, morph the card into its resolved state in the timeline instead of deleting it. Guard optimistic decisions against stale polling responses overwriting the user's choice.

---

## 5. Before Calling It Done

1. Run the static slop linter from `ui-review` (`ui-slop-check.mjs`) on changed files.
2. Check surfaces, alignment, states and dark mode against `references/surfaces-and-type.md`.
3. For non-trivial UI work, verify the real rendered output across desktop and mobile viewports (and run `ui-review` / `ui-qa` when shipping significant changes).
