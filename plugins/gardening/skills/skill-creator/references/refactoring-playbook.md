# Skill Library Refactoring Playbook

Use this playbook to clean up bloated skills, resolve trigger collisions, fix scope pollution, and shrink a 50-150+ skill catalog back under harness metadata budgets.

## Table of Contents
- [1. Baseline Measurement](#1-baseline-measurement)
- [2. Step 1 - Relocate Repo-Specific Skills Out of Global Home](#2-step-1---relocate-repo-specific-skills-out-of-global-home)
- [3. Step 2 - Gate Side-Effect and Manual-Only Skills](#3-step-2---gate-side-effect-and-manual-only-skills)
- [4. Step 3 - Split Monolithic SKILL.md Files (L2 + L3)](#4-step-3---split-monolithic-skillmd-files-l2--l3)
- [5. Step 4 - Collapse Overlapping Flat Clusters into Routers](#5-step-4---collapse-overlapping-flat-clusters-into-routers)
- [6. Step 5 - Compress Descriptions Under Budget](#6-step-5---compress-descriptions-under-budget)
- [7. Post-Refactor Verification Gate](#7-post-refactor-verification-gate)

## 1. Baseline Measurement

Always capture quantitative baselines before moving or editing any skill:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/skill-lint.mjs" --dir <skills-root> --json
```

Record four baseline metrics:
1. **Auto-invocable skill count** and **total L1 description chars** (target: well under Claude Code's ~15,000-16,000 char ceiling and Codex's 8,000 char default ceiling).
2. **Oversized `SKILL.md` files** (>250 lines warn, >500 lines / >24,000 bytes error).
3. **Side-effect skills missing `disable-model-invocation: true`**.
4. **Pairwise trigger-overlap collisions** (token similarity >= 0.50).

## 2. Step 1 - Relocate Repo-Specific Skills Out of Global Home

Global `~/.agents/skills/` and `~/.claude/skills/` load into EVERY session across EVERY repository.

- **Why this goes first:** Moving stack- or repo-specific skills out of global scope yields the largest immediate budget savings and eliminates cross-project behavioral bleed. In Claude Code, personal scope (`~/.claude/skills/`) silently overrides project scope (`.claude/skills/`) of the same name.
- **Action:**
  1. Flag any global skill that references a single repository, private DB, internal CLI, or company-specific workflow.
  2. Move it into `<repo>/.agents/skills/<name>/` (or `<repo>/.claude/skills/<name>/` for Claude-only repos) and commit it with the repo.
  3. Remove the global copy (or symlink) so it cannot shadow the repo version.
  4. For shared multi-repo bundles, package them as a namespaced plugin (`/plugin-name:skill-name`).

## 3. Step 2 - Gate Side-Effect and Manual-Only Skills

Any skill that deploys, commits, pushes, opens PRs, mutates production databases, sends emails/SMS, or triggers billing must not auto-trigger.

- **Action:**
  1. Add `disable-model-invocation: true` to `SKILL.md` frontmatter.
  2. For Codex CLI portability, add `agents/openai.yaml` with `policy: { allow_implicit_invocation: false }`.
  3. Replace bare `Bash` in `allowed-tools` with scoped patterns (e.g., `Bash(git:*)`) or drop `allowed-tools` when OS/hook guards handle enforcement.
- **Double benefit:** Prevents autonomous/subagent/scheduled side effects AND removes the skill's description from Claude Code's `<available_skills>` startup listing budget while keeping manual `/skill-name` invocation working.

## 4. Step 3 - Split Monolithic SKILL.md Files (L2 + L3)

When `SKILL.md` exceeds 250 lines (or approaches 500 lines / 24,000 bytes):

1. Keep only the core decision tree, hard rules, mode table, and verification checklist in `SKILL.md` (target < 200 lines).
2. Extract deep specifications, rubrics, examples, and edge-case tables into flat, 1-level `references/<topic>.md` files.
3. Add a Table of Contents at the top of any reference file exceeding 100 lines.
4. Add explicit conditional read pointers in `SKILL.md` (`Read references/migrations.md before altering populated tables`). Never nest `references/a.md -> references/b.md`.
5. Extract deterministic validation, parsing, or formatting logic into zero-dependency `scripts/`.

## 5. Step 4 - Collapse Overlapping Flat Clusters into Routers

Flat registries with 20-50+ skills suffer severe routing interference (`SkillRouter`, `arXiv:2603.22455` measured a 37-44 pp accuracy drop on metadata-only routing at scale; `Skill++`, `arXiv:2610.35692` showed overlapping additions displace older skills).

1. Group skills flagged by `trigger-overlap` (or sharing one domain like `email-*`, `db-*`, `ui-*`) into one domain-router skill (`SKILL.md` + per-mode `references/`).
2. If internal sub-skills must remain separate folders, mark them `user-invocable: false` to declutter `/` menus.
3. **Preserve muscle memory safely:** Never hard-delete heavily used legacy `/command` names without a migration bridge. Keep a thin alias wrapper skill with:
   - `disable-model-invocation: true` (0 startup listing budget)
   - `user-invocable: true` (keeps `/old-name` working)
   - A 3-line body delegating to the new router skill.

## 6. Step 5 - Compress Descriptions Under Budget

Target **100-130 chars** per auto-invocable skill (allows ~100 skills inside a 15,000-char budget or ~60 skills inside an 8,000-char budget):

1. Rewrite in third-person imperative: `[Verb] [domain/artifact] for [use case]. Avoid for [near-miss].`
2. Front-load the highest-signal trigger terms in the first 50-100 chars.
3. Remove filler phrases (`Use this skill whenever the user asks to...`, duplicate trigger synonyms in multiple languages unless strictly needed for routing).
4. Verify no two sibling skills share >50% normalized description tokens.

## 7. Post-Refactor Verification Gate

Before merging any refactor:
1. Run `node "${CLAUDE_SKILL_DIR}/scripts/skill-lint.mjs" --dir <skills-root> --strict` and confirm 0 errors and 0 warnings.
2. Run trigger precision/recall evals via the router's `eval` mode on every modified description to prove compression did not cause false negatives or cross-skill hijacking.
3. Verify every moved or collapsed skill still resolves all relative `references/`, `scripts/`, and `templates/` paths.
