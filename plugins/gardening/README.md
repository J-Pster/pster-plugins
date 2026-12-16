# gardening

Provider-agnostic context gardening and Agent Skill engineering for AI coding agents (**AGENTS.md**, **CLAUDE.md**, **GEMINI.md**, global rules, path-scoped rules, and cross-harness `SKILL.md` catalogs across Gemini/Antigravity, Claude Code, Codex, Cursor, Windsurf, and Copilot).

## What it includes

- **`gardening` skill** (`skills/gardening/SKILL.md`): Single domain-router skill (saves auto-discovery slots) with 5 operating modes:
  1. `audit` - script-first deterministic scan + targeted semantic contradiction review
  2. `author` - create or rewrite Global (`~/.agents/AGENTS.md`) or Repo (`AGENTS.md` + SSOT bridge) rules
  3. `promote` - move linter/security prose into deterministic checks, path-scoped rules, or repo skills
  4. `prune-skills` - diagnose and fix skill catalog budget overflow (100+ skills / silent truncation)
  5. `setup-ci` - install PR + weekly cron gardening lint workflow
- **`skill-creator` skill** (`skills/skill-creator/SKILL.md`): Cross-harness Agent Skill authoring, auditing, refactoring, and evaluation router with 5 modes (`create`, `audit`, `modify`, `refactor`, `eval`), grounded in `agentskills.io`, Claude Code, Antigravity/Gemini CLI, Codex CLI, Cursor, Copilot, and Windsurf specs.
  - **L3 references** (`skills/skill-creator/references/`): `spec-and-frontmatter.md`, `authoring-and-patterns.md`, `refactoring-playbook.md`, `eval-and-testing.md`.
  - **Templates** (`skills/skill-creator/templates/`): `atomic-skill.md`, `router-skill.md`.
- **Zero-dependency Node CLIs**:
  - `skills/gardening/scripts/garden-lint.mjs`: 12 deterministic checks (`size-budget`, `import-expansion`, `dead-paths`, `broken-commands`, `ssot-drift`, `lint-leakage`, `emphasis-inflation`, `bare-prohibitions`, `init-fossilization`, `blind-pointers`, `missing-contract`, `skill-budget`).
  - `skills/skill-creator/scripts/skill-lint.mjs`: Deterministic skill & catalog linter (`frontmatter-byte-zero`, `frontmatter-invalid`, `name-format`, `name-dir-mismatch`, `description-length`, `body-line-count`, `body-byte-size`, `broken-relative-links`, `hardcoded-personal-path`, `side-effect-auto-invocation`, `em-dash`, `catalog-budget`, `trigger-overlap`).
- **Evidence-backed references** (`skills/gardening/references/`): empirical research synthesis, 14-smell taxonomy, cross-model authoring guide (Gemini + Claude + Codex), provider specs, skill-budget triage, and maintenance cadence.
- **Minimal templates** (`skills/gardening/templates/`): `global-agents.md`, `repo-agents.md`, `scoped-rule.md`, `garden-lint.yml`.
- **Deterministic Hooks** (`hooks/` - Antigravity + Claude Code):
  - `test-tamper-guard.mjs` (`PreToolUse`): blocks newly added `.skip`/`.only`/`xit`/`@ts-nocheck`/`eslint-disable` in test files.
  - `workflow-trigger-hook.mjs` (`PreInvocation` / `UserPromptSubmit`): injects the Feature Delivery Pipeline contract only when triggered (0 tokens on normal turns; bypassable with *"rápido/direto/sem plano"*).
  - `verify-stop-gate.mjs` (`Stop`): blocks stopping with newly skipped tests, broken `AGENTS.md` refs, or failing `.trust-pyramid/config.json` `stopGate.command` (loop-safe).
- **Executable 3-Round Code Review Workflow** (`workflows/review-3x.py`): runs up to 3 independent read-only fresh-context reviewer rounds on real `git diff` + fixes + optional `verify_cmd`.

## Quick start

```bash
# Audit current repo's agent instruction files
node plugins/gardening/skills/gardening/scripts/garden-lint.mjs --repo .

# Audit global rules and skill catalog budget
node plugins/gardening/skills/gardening/scripts/garden-lint.mjs --global --skills

# Strict CI mode with JSON output
node plugins/gardening/skills/gardening/scripts/garden-lint.mjs --repo . --strict --json

# Lint a single Agent Skill strictly
node plugins/gardening/skills/skill-creator/scripts/skill-lint.mjs --skill plugins/gardening/skills/skill-creator --strict

# Lint an entire skills catalog (budget + trigger-overlap detection)
node plugins/gardening/skills/skill-creator/scripts/skill-lint.mjs --dir plugins/gardening/skills --json
```

## Run tests

```bash
node --test plugins/gardening/tests/garden-lint.test.mjs
node --test plugins/gardening/tests/skill-lint.test.mjs
```
