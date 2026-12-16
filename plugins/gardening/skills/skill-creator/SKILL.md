---
name: skill-creator
description: Create, audit, modify, refactor, or evaluate Agent Skills (SKILL.md) with script-first linting and trigger tests.
---

# Skill Creator

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On harnesses that do not expand `${CLAUDE_SKILL_DIR}`, resolve paths relative to this `SKILL.md` directory (`references/`, `scripts/`, `templates/`).

Author, audit, modify, refactor, and evaluate cross-harness Agent Skills (`agentskills.io`, Claude Code, Antigravity/Gemini CLI, OpenAI Codex CLI, Cursor, VS Code/Copilot, Windsurf).

## Core Principles

- **Progressive disclosure (L1 -> L2 -> L3):** L1 (`name` + `description`, ~50-100 tokens) loads at startup; L2 (`SKILL.md`, <250 lines target / 500 hard cap, <24,000 bytes) loads on trigger; L3 (`references/` 1 level deep, `scripts/` executed with 0 code tokens in context, `assets/`/`templates/`) loads strictly on demand.
- **Focused modules beat monoliths:** Empirical benchmarks (SkillsBench) show 2-3 focused modules outperform exhaustive documentation dumps, which degrade task pass rates.
- **Script-first determinism:** Put parsing, validation, and repeatable transforms in zero-dependency `scripts/` that handle expected errors and emit predictable output ("solve, don't punt").
- **Side-effect isolation:** Skills that deploy, commit, push, mutate production DBs, or send external messages require `disable-model-invocation: true` (and `agents/openai.yaml` policy for Codex).

## Hard Rule: Script First, Never Prose-Guess

Run the deterministic linter BEFORE editing, auditing, or accepting any skill:

```bash
# Lint one skill
node "${CLAUDE_SKILL_DIR}/scripts/skill-lint.mjs" --skill <path-to-skill-dir> --json

# Lint an entire skills catalog (budget + trigger-overlap collisions)
node "${CLAUDE_SKILL_DIR}/scripts/skill-lint.mjs" --dir <path-to-skills-root> --json
```

Only after inspecting script output do you run targeted semantic checks (trigger boundary clarity, degrees of freedom, and eval coverage).

## Mode Router

Pick the mode matching the request and read ONLY the matching L3 reference(s):

| Mode | When to Use | Read First (L3) |
|---|---|---|
| **`create`** | Build a new atomic or domain-router skill from scratch | `references/spec-and-frontmatter.md`, `references/authoring-and-patterns.md`, `templates/` |
| **`audit`** | Inspect one skill or a catalog for spec bugs, bloat, or collisions | `references/spec-and-frontmatter.md`, `references/authoring-and-patterns.md` |
| **`modify`** | Update an existing skill's triggers, workflow, references, or scripts | `references/authoring-and-patterns.md` |
| **`refactor`** | Split monoliths, collapse flat clusters, relocate global skills, shrink budget | `references/refactoring-playbook.md`, `references/spec-and-frontmatter.md` |
| **`eval`** | Measure trigger precision/recall, run with-skill vs without-skill A/B evals | `references/eval-and-testing.md` |

## Execution Workflows

### 1. `create` - Author a New Skill
1. Clarify the exact workflow boundary, target scope (repo `.agents/skills/` vs global `~/.agents/skills/`), and whether the skill performs side effects (`disable-model-invocation: true`).
2. Read `references/spec-and-frontmatter.md` and `references/authoring-and-patterns.md`; choose `templates/atomic-skill.md` (single workflow) or `templates/router-skill.md` (3-6 modes).
3. Draft `SKILL.md` with `---` on line 1 byte 0, third-person `description` <= 130 chars front-loading trigger terms, U-shaped body < 250 lines, 1-level `references/`, and stdlib `scripts/` for deterministic checks.
4. Run `skill-lint.mjs --skill <dir> --strict` and unit-test any bundled scripts.

### 2. `audit` - Deterministic + Semantic Review
1. Run `skill-lint.mjs` with `--skill <dir> --json` (single skill) or `--dir <root> --json` (catalog).
2. Read `references/spec-and-frontmatter.md` and `references/authoring-and-patterns.md` for threshold rules and smell taxonomy.
3. Review findings alongside semantic checks: wrong freedom tier, vague/first-person triggers, nested `references/` chains, MCP-vs-skill leakage, or unverified third-party shell prerequisites.
4. Return a ranked table: `Skill/File:Line | Check | Severity | Exact Fix`.

### 3. `modify` - Targeted Skill Update
1. Run `skill-lint.mjs --skill <dir> --json` to capture the baseline before editing.
2. Read `references/authoring-and-patterns.md` to preserve description budgets, degrees of freedom, and cross-harness portability.
3. Apply minimal surgical edits; keep `SKILL.md` < 250 lines by placing deep tables or edge cases in 1-level `references/`.
4. Re-run `skill-lint.mjs --skill <dir> --strict` and any script or trigger tests to verify zero regressions.

### 4. `refactor` - Split, Collapse, Relocate, and Shrink
1. Run `skill-lint.mjs --dir <root> --json` to measure total description chars, line/byte bloat, and pairwise trigger overlap.
2. Read `references/refactoring-playbook.md` and `references/spec-and-frontmatter.md`.
3. Execute in priority order: relocate repo-specific skills out of global home, mark side-effect skills `disable-model-invocation: true`, split monoliths (>250-500 lines) into L2+L3, collapse overlapping flat clusters into a router (preserving thin legacy slash-command aliases if needed), and compress descriptions to <= 130 chars.
4. Re-run `skill-lint.mjs --dir <root> --strict` and verify catalog budget and collision counts dropped cleanly.

### 5. `eval` - Trigger and Task Quality Evaluation
1. Read `references/eval-and-testing.md`.
2. Build a balanced ~20-query trigger set (positive intents + domain near-miss negatives in `should_trigger: false`), split 60/40 train/holdout (`--holdout 0.4`), and optimize descriptions strictly on held-out precision/recall.
3. Run isolated with-skill vs without-skill A/B trials using discrete binary assertions and a blind 1-5 Content/Structure rubric across model tiers (fast + frontier).
4. Record pass rates, token/latency deltas, and add deterministic unit tests (`node:test`) for every bundled script.

## Verification Before Finishing

Never declare skill work complete until:
1. `node "${CLAUDE_SKILL_DIR}/scripts/skill-lint.mjs" --skill <dir> --strict` exits `0` with 0 errors and 0 warnings.
2. Every relative link (`references/`, `scripts/`, `templates/`, `assets/`) resolves to a real file on disk.
3. Every bundled script has passing automated tests and zero unpinned external dependencies.
4. **Escape hatch:** If target harness constraints, scope ownership, or eval baselines are missing, stop and list `### Blockers` instead of guessing.
