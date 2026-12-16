# Smell Catalog & Empirical Rubric (14 Smells)

Grounded in 2025–2026 empirical studies on agent instruction files:
- **ETH Zurich / LogicStar.ai** (`arXiv:2602.11988`, 438 tasks): LLM-generated `/init` files cut success −0.5% to −3% and add +19%–23% cost; human-written files only win when supplying non-discoverable facts.
- **Lulla et al.** (`arXiv:2601.20404`): Targeted `AGENTS.md` cuts median runtime −28.64% and output tokens −16.58%.
- **Vercel Eval** (2026): Skills suffer ~56% non-invocation without passive routing; an ~8 KB compressed passive index lifts post-cutoff accuracy from 53% to 100%.
- **Tsuchida et al.** (`arXiv:2611.04367`): Frontier models still violate 22%–36% of prose rules; Sonnet 5 drops from 71.6% (prescriptive) to 17.3% (bare prohibitive - 82.7% failure).
- **IFScale** (`arXiv:2507.11538`): Recall degrades uniformly above ~150–200 simultaneous constraints; hard ceiling ~68% at 500 rules. Base harness prompts already consume ~50 slots (HumanLayer).
- **Context Rot / Lost in the Middle** (Chroma 2025; `arXiv:2502.05167`; `arXiv:2307.03172`): Middle-placed constraints lose 20%–50%+ recall; multi-turn adherence drops ~39% (`arXiv:2505.06120`).
- **OSS Smell Corpus** (`arXiv:2606.15828`, 100 repos): >90% of repos contain smells - Lint Leakage (62%), Context Bloat (42%), Skill Leakage (35%), Conflicts (28%), Init Fossilization (24%), Blind/Stale Refs (16%).

---

## Deterministic Checks (`garden-lint.mjs` - 12 Checks)

| # | Check ID | Severity | Detection Threshold / Rule | Fix Pattern |
|---|---|---|---|---|
| 1 | `size-budget` | warn / error | Global: >80L warn, >120L or >6 KB error. Repo root: >150L warn, >200L error. Cumulative root→subdir >32 KiB (Codex cap) error. Single rule >12K chars (Windsurf) warn, >24 KB (Antigravity) error. `SKILL.md` >500L warn. | Delete discoverable prose; move domain details to path-scoped rules or L3 `references/`. |
| 2 | `import-expansion` | error / warn | Recursive `@path` / `@{path}` imports: broken target or cycle = error; >4 hops = error; expanded total exceeding size budget = warn/error. | Remember `@import` expands eagerly in Claude/Gemini (zero token savings). Replace with conditional pointer (`Read docs/x.md before editing ...`). |
| 3 | `dead-paths` | error | Backticked or markdown-linked repo paths (`src/...`, `docs/...`, `./...`, `scripts/...`) missing on disk (ignoring `<placeholder>`, glob `*`, URLs). | Update path to current location or delete obsolete pointer. |
| 4 | `broken-commands` | error | Shell commands in code fences or tables referencing missing `package.json` scripts (`npm/pnpm/yarn/bun run <x>`), missing `Makefile` targets (`make <x>`), or missing `./scripts/<x>` files. | Verify and replace with the exact runnable command. |
| 5 | `ssot-drift` | error / warn | ≥2 non-symlink, non-1-line-wrapper files among `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, `.github/copilot-instructions.md`. | Make `AGENTS.md` canonical; replace duplicates with symlinks, 1-line `@AGENTS.md` wrappers, or `.gemini/settings.json` `context.fileName`. |
| 6 | `lint-leakage` | warn | Prose directives about formatting/style (`semicolon`, `single quotes`, `2 spaces`, `indentation`, `trailing comma`, `sort imports`, `max line length`, `camelCase`) - escalated when ESLint/Biome/Prettier/Ruff/`.editorconfig` exists. | Enforce in formatter/linter config + pre-commit hook; delete prose line. |
| 7 | `emphasis-inflation` | warn | ALL-CAPS urgency tokens (`CRITICAL`, `IMPORTANT`, `NEVER`, `ALWAYS`, `MUST`, `MANDATORY`, `STRICTLY`, `!!!`) >5 per file or >1 per 20 lines. | Rewrite as calm, direct imperatives; reserve emphasis for genuinely destructive boundaries (≤2 per file). |
| 8 | `bare-prohibitions` | warn | Bullet starting with `Never` / `Do not` / `Don't` without a positive replacement (`use`, `instead`, `prefer`, `via`, `run`, `keep`) or rationale (`because`, `so`, `since`). | Rewrite to `Don't X; use Y instead (because Z)`. |
| 9 | `init-fossilization` | warn | ASCII directory trees (`├──`, `└──`), boilerplate `/init` headings (`## Project Overview`, `## Directory Structure`, `## Tech Stack`, `## Key Files`) duplicating `README.md`/`package.json`. | Delete the repo tour; keep only non-discoverable landmines and entry-point pointers. |
| 10 | `blind-pointers` | warn | References to `docs/*.md` or skills without a conditional trigger (`when`, `before`, `if`, `for`, `after`, `touching`, `editing`). | Add explicit trigger: *"Before changing migrations, read `docs/migrations.md`."* |
| 11 | `missing-contract` | warn | Repo root `AGENTS.md` lacks a Verification/Commands section or Escape Hatch (`blockers`/`stop`/escalation); Global rules with workflow pipelines lack a Fast Path / trivial-task escape hatch. | Add exact test/build commands, Fast Path (Tier 0), and explicit Blocker Escape Hatch at the bottom. |
| 12 | `skill-budget` | warn / error | Active auto-discoverable skills (excluding `disable-model-invocation: true`) >40 warn / >60 error; aggregate `name+description` chars >12,000 warn / >15,000 error; single description >130 chars warn / >1,024 error; `SKILL.md` >500 lines warn; likely repo-scoped prefix leaking into global `~/.agents/skills/`. | Run `prune-skills` mode (move repo skills out of home, disable auto-invocation on manual skills, compress descriptions, merge clusters). |

---

## Semantic Checks (Targeted LLM Pass After Script)

| # | Smell | What to Look For | Fix Pattern |
|---|---|---|---|
| 13 | **Skill / Rule Overlap** | Multi-step numbered runbooks (>6 steps) embedded in always-on `AGENTS.md`, or rules duplicating an installed `SKILL.md`. | Replace inline procedure with a 1-line passive routing trigger pointing to the skill. |
| 14 | **Semantic Contradictions & Miss-Test Bloat** | Conflicting rules across Global → Root → Scoped → live configs (e.g., *"ask before any edit"* vs *"fix lint autonomously"*; `npm` in rules vs `pnpm-lock.yaml` on disk); generic dev platitudes (*"write clean code"*, *"handle errors properly"*). | Resolve conflict to one canonical rule; delete any line a frontier model obeys by default without prompting. |

---

## Six-Layer Placement Decision Table

| If the rule is... | Target Layer |
|---|---|
| Enforceable by linter, typechecker, test, CI, or `PreToolUse` hook | **Deterministic Harness** (delete prose) |
| Universal personal habit, communication style, task-sizing, or review protocol across *all* repos | **Global Rules** (`~/.agents/AGENTS.md`, 40–80 lines) |
| Repo-wide build/test commands, 3-tier boundaries, non-obvious invariants, doc/skill index | **Repo Root** (`./AGENTS.md`, 60–150 lines) |
| Specific to a package, folder, or file type (migrations, API routes, React/Angular UI, tests) | **Path-Scoped Rule** (subdir `AGENTS.md` or glob rule) |
| Repeatable multi-step vertical workflow, heavy checklist, template, or helper script | **Skill** (repo `.agents/skills/` if project-specific; global only if truly cross-repo) |
| Volatile session state, active workstream handoff, or unverified lesson | **Memory** (promote to git only once proven durable) |
