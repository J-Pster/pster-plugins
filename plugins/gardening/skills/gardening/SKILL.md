---
name: gardening
description: Audit, author, prune, and lint global rules, AGENTS.md/CLAUDE.md/GEMINI.md, scoped rules, and skill budgets across AI agents.
---

# Context Gardening

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file.

Provider-agnostic context gardening for AI coding agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `~/.agents/AGENTS.md`, `.agents/rules/`, `.claude/rules/`, `.cursor/rules/`, `.github/instructions/`, and skill catalogs) across **Gemini / Antigravity, Claude Code, OpenAI Codex, Cursor, Windsurf, and GitHub Copilot**.

## Core Philosophy

Instruction files are **not a free accuracy multiplier**; they are probabilistic steering competing for a tight attention budget (~100–150 effective user instructions after the harness base prompt):
- Auto-generated `/init` tours degrade success (−0.5% to −3%) while adding ~20% token cost (ETH Zurich, 2026, `arXiv:2602.11988`).
- Compact, non-discoverable operational facts and indexes cut median runtime −28.6% (Lulla et al., 2026) and lift post-cutoff task accuracy from 53% to 100% (Vercel, 2026).
- Even frontier models ignore 22%–36% of prose rules, and bare prohibitions collapse up to 82.7% on mid-tier models (Tsuchida et al., 2026, `arXiv:2611.04367`).

**Apply three gates to every candidate rule before keeping or writing it:**
1. **Determinism Gate:** Can a linter, typechecker, test, schema, or pre-tool hook enforce it? Put it in tooling and delete the prose.
2. **Miss Test:** Would a frontier agent fail or guess wrong without this line? If no, delete it.
3. **Scope Gate:** Would this line be wrong or noisy in a different repo or folder? Move it down (Global → Repo Root → Path-Scoped → Skill).

## Mode Router

Pick the mode matching the request and read ONLY the matching L3 reference(s) below:

| Mode | When to Use | Read First (L3) |
|---|---|---|
| **`audit`** | Review, score, or find smells/conflicts/staleness in existing rules or global `AGENTS.md` | `${CLAUDE_SKILL_DIR}/references/smell-catalog.md` |
| **`author`** | Create or rewrite global rules, repo `AGENTS.md`, SSOT bridges, or path-scoped rules | `${CLAUDE_SKILL_DIR}/references/authoring-guide.md`, `${CLAUDE_SKILL_DIR}/references/provider-specs.md`, `${CLAUDE_SKILL_DIR}/templates/` |
| **`promote`** | Strip linter/security prose, extract path-scoped rules or skills, hand off deterministic checks | `${CLAUDE_SKILL_DIR}/references/smell-catalog.md`, `${CLAUDE_SKILL_DIR}/references/provider-specs.md` |
| **`prune-skills`** | Fix skill catalog overflow / silent truncation across `~/.agents/skills/` and repo skill dirs | `${CLAUDE_SKILL_DIR}/references/skill-budget-triage.md` |
| **`setup-ci`** | Add automated PR + weekly cron rule linting and doc-gardening maintenance loops | `${CLAUDE_SKILL_DIR}/references/cadence-and-ci.md`, `${CLAUDE_SKILL_DIR}/templates/garden-lint.yml` |

## Hard Rule: Script First, Never Prose-Guess

Run the zero-dependency deterministic linter BEFORE judging or editing any markdown rule file:

```bash
# Audit a repository
node "${CLAUDE_SKILL_DIR}/scripts/garden-lint.mjs" --repo . --json

# Audit global rules and skill catalog budget
node "${CLAUDE_SKILL_DIR}/scripts/garden-lint.mjs" --global --skills --json
```

Only after inspecting the script output do you run a targeted semantic pass for what static checks cannot prove (contradictions across files, stale architectural advice, and Miss Test pruning).

## Execution Workflows

### 1. `audit` - Deterministic + Semantic Health Check
1. Run `garden-lint.mjs` (`--repo <path>` and/or `--global --skills` with `--json`).
2. Read `${CLAUDE_SKILL_DIR}/references/smell-catalog.md` for severity thresholds and fix patterns.
3. Run a targeted semantic review across loaded instruction files for:
   - **Semantic contradictions** (global vs repo vs scoped vs live configs)
   - **Miss Test failures** (generic dev basics models already know)
   - **Prose-vs-Tooling leakage** (rules that belong in linters, hooks, or tests)
4. Output a compact ranked table: `File:Line | Smell | Severity | Target Layer | Exact Fix`.
5. Ask in plain text (or the runtime's question tool when available) before deleting load-bearing project rules if intent is ambiguous.

### 2. `author` - Write or Rewrite High-Compliance Rules
1. Inspect the target environment first (`package.json`, build/test scripts, linters, existing `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`/symlinks). Never guess commands or paths.
2. Read `${CLAUDE_SKILL_DIR}/references/authoring-guide.md` and pick the matching skeleton from `${CLAUDE_SKILL_DIR}/templates/`:
   - `global-agents.md` - Global SSOT (`~/.agents/AGENTS.md`, target **40–80 lines**)
   - `repo-agents.md` - Repo root SSOT (`./AGENTS.md`, target **60–150 lines**, hard cap **<200 lines**)
   - `scoped-rule.md` - Folder/glob-scoped rule (loaded lazily only when touching matching paths)
3. Enforce **U-shaped ordering**:
   - **Top (Primacy):** Core style / exact runnable commands / 3-tier boundaries (**Always / Ask First / Never**).
   - **Middle (Minimal):** Non-obvious invariants + pointer index with explicit read triggers (`Read X before editing Y`).
   - **Bottom (Recency):** Executable Verification Loop + **Escape Hatch** (stop and list `Blockers` instead of fabricating mocks or guessing).
4. Enforce **cross-model phrasing** (works on Gemini, Claude, and Codex):
   - Calm, direct imperatives (avoid ALL-CAPS urgency inflation).
   - Replace bare prohibitions with `Don't X; use Y instead (because Z)`.
   - Include a **Tier 0 Fast Path** in global workflow rules so 1–2 file fixes skip heavy planning/review pipelines.
5. Make `AGENTS.md` canonical and bridge other tools cleanly (see `${CLAUDE_SKILL_DIR}/references/provider-specs.md`).
6. Re-run `garden-lint.mjs` on the result and verify **0 errors** (and 0 avoidable warnings).

### 3. `promote` - Prose-to-Determinism Promotion Ladder
For every rule that fails the Determinism Gate or Scope Gate:
1. **Formatting / style / imports / unsafe commands / protected paths** → Move to ESLint/Biome/Ruff, TypeScript/mypy, CI tests, or `PreToolUse` guard hooks, then **delete the prose**. (If dedicated enforcement skills like `codify-correction`, `agent-guard`, or `ratchet-gate` are installed, hand off implementation to them.)
2. **Domain / folder-specific invariants** → Extract to subdir `AGENTS.md` or glob-scoped rule.
3. **Repeatable multi-step runbooks (>6 steps)** → Extract to a repo-scoped `SKILL.md` (with `disable-model-invocation: true` for side-effect or manual workflows).
4. **Universal non-inferable invariant** → Keep 1 crisp line in root `AGENTS.md` (delete 1 stale line if near cap).

### 4. `prune-skills` - Fix Skill Catalog Overflow
1. Run `node "${CLAUDE_SKILL_DIR}/scripts/garden-lint.mjs" --skills --json`.
2. Read `${CLAUDE_SKILL_DIR}/references/skill-budget-triage.md`.
3. Produce a concrete triage plan ranked by budget savings:
   - Move repo-specific skills out of `~/.agents/skills/` into their own repo `.agents/skills/`.
   - Mark manual / side-effect skills `disable-model-invocation: true`.
   - Compress verbose descriptions to ≤130 chars.
   - Collapse flat skill clusters into single domain-router skills.

### 5. `setup-ci` - Automate Gardening
1. Read `${CLAUDE_SKILL_DIR}/references/cadence-and-ci.md`.
2. Copy `${CLAUDE_SKILL_DIR}/templates/garden-lint.yml` into `.github/workflows/` (runs on PRs + weekly Monday cron to catch code refactors that break unedited `AGENTS.md` paths/commands).
3. Verify the CI command runs cleanly locally before committing.

## Verification Before Finishing

Never declare gardening work complete until:
1. `node "${CLAUDE_SKILL_DIR}/scripts/garden-lint.mjs"` runs cleanly on every edited target with **0 errors**.
2. Every referenced file path and shell command in edited rule files is verified on disk / in config.
3. Cross-provider SSOT symlinks or 1-line wrappers (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) have no drift.
