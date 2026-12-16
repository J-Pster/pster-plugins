# Cross-Model Rule Authoring Guide (Gemini + Claude + Codex)

Write for the **intersection of failure modes** across all three frontier families so one canonical `AGENTS.md` works identically regardless of which provider or harness runs it.

## 1. Cross-Model Behavior Matrix

| Dimension | Claude (4 / 4.5 / 4.6) | GPT / Codex (4.1 / 5.x) | Gemini (2.5 / 3 / 4) | Shared Authoring Rule |
|---|---|---|---|---|
| **Emphasis & caps** | `CRITICAL` / `MUST` causes tool overtriggering and excessive exploration. | Literal on scope; skips uncontracted verification steps. | Logic-driven; conversational filler hurts; local code overrides vague prose. | **Calm, direct imperatives + explicit verification commands.** Never use panic-caps. |
| **Prohibitions** | Bare prohibitions drop sharply on mid-tier models (up to 82.7% failure). | Negative anchors highlight the forbidden token without a target. | Follows prescriptive replacement reliably. | Always write **`Don't X; use Y instead (because Z)`**. |
| **Contradictions** | Hedges or over-explores defensively. | Burns reasoning tokens reconciling conflicts; recency wins. | Drifts toward whichever rule matches nearby code. | **One canonical rule per concern.** Zero cross-file contradictions. |
| **Task sizing** | Over-plans trivial fixes if workflow rules lack an exit ramp. | Can stop early on complex tasks without a completion contract. | Concise defaults unless output/verification contract is explicit. | Always include **Tier 0 Fast Path** + **Verification Loop** + **Escape Hatch**. |

---

## 2. U-Shaped File Structure (Primacy + Recency, Thin Middle)

Because attention peaks at the **start** and **end** of context and dips 20%–50% in the middle:

1. **Top (Primacy - highest recall):**
   - Global: Communication & decision rules + Task-Sizing Gate (Tier 0 / 1 / 2).
   - Repo Root: Exact copy-pasteable Commands table + 3-tier Boundaries (**Always / Ask First / Never**).
2. **Middle (Minimal - keep thin):**
   - Non-discoverable invariants and gotchas (1 line each, with 1-clause *why*).
   - Compressed pointer index with **explicit conditional read triggers** (*"Before touching `src/billing/`, read `docs/billing-invariants.md`"*). Never paste code snippets or directory trees.
3. **Bottom (Recency - last thing before generation):**
   - **Executable Verification Loop:** exact proof required before claiming done.
   - **Escape Hatch:** what to do when blocked so the agent stops cleanly instead of inventing mocks or weakening tests.

---

## 3. Before / After Rewrites

### Bare prohibition → Prescriptive replacement + rationale
- **Bad:** `CRITICAL: NEVER use npm install or mock the database!!`
- **Good:** `Use pnpm (not npm) so lockfile hashes stay deterministic. Test DB changes against local Postgres; never replace failing DB tests with mocks.`

### Linter-in-prose → Delete & promote
- **Bad:** `Always use 2-space indentation, single quotes, no semicolons, and sort imports alphabetically.`
- **Good:** *(Delete from markdown; enforce in `biome.json` / `.eslintrc` + `pnpm lint` in the Commands table.)*

### Blind pointer → Conditional read trigger
- **Bad:** `See docs/architecture.md and docs/payments.md for details.`
- **Good:** `Before modifying webhook handlers or ledger rows, read docs/payments.md.`

### Workflow bloat → Size-gated pipeline with fast path
- **Bad:** `Always create a detailed phased plan, spawn 3 reviewers, and write a full report for every change.`
- **Good:**
  - `Tier 0 (1–2 files, trivial fix, or user says "quick/direct"): implement → run relevant test → deliver.`
  - `Tier 2 (feature, cross-layer, auth/payments/schema, or user approves full implementation): align decisions → plan → execute → fresh-context review → verify locally → deliver.`

### Fake self-review → Fresh-context review contract
- **Bad:** `Review your code 3 times before finishing.`
- **Good:** `Run up to 3 fresh-context review rounds (separate read-only reviewer subagent/delegate per round inspecting real git diff + spec, never self-review in the same context). Fix real findings between rounds; stop early when a round returns zero actionable findings.`

---

## 4. Formatting & Syntax Rules

- **Markdown first (95%):** Headings, concise bullets, compact tables. Lowest token overhead and natively parsed by every model.
- **Selective XML (5%):** Use XML tags (`<constraints>`, `<verification_loop>`) only when isolating strict data/instruction boundaries or conditional triggers - never wrap raw XML/HTML code inside them.
- **Line budgets:**
  - Global rules (`~/.agents/AGENTS.md`): **40–80 lines** (hard warn >80, fail >120).
  - Repo root (`./AGENTS.md`): **60–150 lines** (hard ceiling <200 lines / <8 KB).
  - Path-scoped rule: **20–80 lines**.
  - `SKILL.md` (L2): **<500 lines** (target <250 lines; push deep detail to `references/`).
- **Passive routing over skill-hope:** Models skip on-demand skills ~56% of the time when unprompted (Vercel, 2026). For your 3–10 mission-critical workflows, keep a 1-line passive trigger table in Global or Repo Root `AGENTS.md` pointing to the skill name.
