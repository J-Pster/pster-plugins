# Context Gardening Cadence & CI Automation

Treat `AGENTS.md`, global rules, and scoped rules as **production configuration code** — high-churn files that silently rot whenever paths, scripts, or dependencies change.

## Four-Cadence Maintenance Loop

### 1. Per-PR (Mistake → Rule or Sensor)
Whenever an agent repeats a mistake during a task, patch the harness in the **same PR** following the **Prose-to-Determinism Promotion Ladder**:
1. Can a linter, typecheck, test, schema, or `PreToolUse` hook catch it? → Add the deterministic check and **delete any prose**.
2. Folder/domain-specific gotcha? → Add 1 line to the nearest subdir `AGENTS.md` or path-scoped rule.
3. Multi-step procedure (>6 steps)? → Extract to a repo-scoped `SKILL.md`.
4. Universal non-inferable invariant? → Add 1 concise line to root `AGENTS.md`. If near the 150-line cap, **prune 1 stale line** (one-in, one-out rule).

### 2. Every PR + Weekly Cron (Deterministic CI Gate)
Run `garden-lint.mjs --repo . --strict` in CI on two triggers:
- **Pull requests** touching code *or* markdown (catches code refactors that delete files or rename `package.json` scripts referenced by `AGENTS.md`).
- **Weekly cron** (`0 9 * * 1`, Monday morning) to detect silent drift even when rules files were not edited.

Install using `${CLAUDE_SKILL_DIR}/templates/garden-lint.yml`.

### 3. Bi-Weekly / Monthly (Doc-Gardening Sweep — OpenAI Harness Pattern)
Run a lightweight scheduled or manual gardening pass:
1. Run `garden-lint.mjs --repo . --json`.
2. Diff `AGENTS.md` + `docs/` against the last 2–4 weeks of merged PRs.
3. Open a tiny (<1-minute human review) cleanup PR removing obsolete workarounds, patched library quirks, and drifted pointers.

### 4. Quarterly & On Major Model Upgrades (Model-Upgrade Pruning + Skill Audit)
- **Model-Upgrade Pruning:** Newer frontier models handle behaviors that older models needed explicit instructions for. Remove rules that fail the Miss Test on the current default model.
- **Memory Curation:** Audit auto-memory (`MEMORY.md`, 200-line/25 KB cap) and cross-session memory stores — promote proven team invariants into git/tooling and delete stale session notes.
- **Skill Budget Audit:** Run `garden-lint.mjs --global --skills` to keep global auto-discoverable skills ≤35 and total metadata ≤8,000–12,000 chars.
