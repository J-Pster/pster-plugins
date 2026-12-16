# Skill Authoring Patterns, Freedom Tiers, and Anti-Patterns

## Table of Contents
- [1. Degrees of Freedom Calibration](#1-degrees-of-freedom-calibration)
- [2. Description Engineering](#2-description-engineering)
- [3. Atomic vs. Domain-Router Architecture](#3-atomic-vs-domain-router-architecture)
- [4. MCP vs. Skills Boundary](#4-mcp-vs-skills-boundary)
- [5. Script-First Determinism](#5-script-first-determinism)
- [6. Cross-Model Phrasing](#6-cross-model-phrasing)
- [7. Security and Prompt-Injection Hygiene](#7-security-and-prompt-injection-hygiene)
- [8. Anti-Pattern and Smell Catalog](#8-anti-pattern-and-smell-catalog)

## 1. Degrees of Freedom Calibration

Match instruction rigidity strictly to failure cost:

| Freedom Tier | When to Use | Form in `SKILL.md` |
|---|---|---|
| **High Freedom** | Multi-path judgment (code review, architecture critique, brainstorming) | Prose heuristics, evaluation rubrics, and decision principles. |
| **Medium Freedom** | Stable structure with adaptive content (reports, templates, PR summaries) | Parameterized markdown templates, tables, or pseudocode. |
| **Low Freedom** | Fragile or consequential operations (DB migrations, deployments, billing, linting) | Exact CLI commands, unmodified `scripts/`, and rigid step-by-step checklists. |

## 2. Description Engineering

Skill routing is a binary classification problem running on L1 metadata alone.

- **Third person only:** Write `Audit, refactor, or evaluate Agent Skills...`, never `I can help you...` or `You can use this...`.
- **Length budget:** Target **<= 130 chars** (hard warn > 130, error > 300; spec cap 1,024). Front-load primary trigger terms in the first 50-150 chars so `/skills` UIs (250-char cap) never clip routing cues.
- **Explicit trigger boundaries:** Use `[What it does]. Use when [concrete intents/artifacts]; avoid for [near-miss exclusions].`
- **Counter baseline under-triggering:** Models under-trigger passive descriptions (Vercel evals saw 56% zero-invocation; Scott Spence measured ~20% baseline activation). Make trigger conditions concrete and assertive without stuffing unrelated keywords.
- **No XML tags:** Never put `<` or `>` in `name` or `description`.

## 3. Atomic vs. Domain-Router Architecture

- **Atomic skill:** Single workflow, narrow trigger set, < 250 lines. Default choice for distinct tasks.
- **Domain-router skill:** Single entry point (`SKILL.md` < 200 lines) with a Mode Router table pointing to 3-6 mutually exclusive L3 `references/*.md` files. Use when a domain would otherwise spawn 4+ overlapping flat skills.
- **Scale ceiling:** SkillsBench (`arXiv:2602.12670`) found 2-3 focused modules lifted pass rates by +18.6pp, whereas exhaustive doc dumps reduced performance by up to -2.9pp. Above ~15-30 active skills (or ~12k-15k description chars), keep only daily core skills + domain routers auto-invocable; mark manual workflows `disable-model-invocation: true`.
- **Always-loaded invariants belong in `AGENTS.md`:** Universal repo commands and invariants (~8 KB compressed index) outperform on-demand skills when needed on every turn.

## 4. MCP vs. Skills Boundary

| Layer | Responsibility | Never Put Here |
|---|---|---|
| **MCP Server** | Runtime connectivity, OAuth/secrets, typed stateful API/DB tools ("what the agent can reach"). | Long procedural playbooks or review checklists (bloats always-on tool schemas). |
| **Agent Skill (`SKILL.md`)** | Stateless procedural workflows, decision trees, verification steps ("how to sequence tools"). | Raw credentials, API keys, or time-sensitive endpoint URLs. |

## 5. Script-First Determinism ("Solve, Don't Punt")

Offload parsing, schema validation, math, link checking, and file scanning into `scripts/`:

1. **Zero external dependencies:** Use language stdlib (Node 20+ `node:fs`, `node:path`, `node:test`, or Python stdlib) or declare dependencies explicitly.
2. **Handle expected errors internally:** Catch missing files, bad flags, and malformed input cleanly with clear messages and deterministic exit codes (`0` pass, `1` check failure, `2` usage error). Never throw raw stack traces for the LLM to debug on the fly.
3. **Predictable output:** Support `--json` for machine parsing and compact text for humans.
4. **No voodoo constants:** Comment any non-obvious threshold, timeout, or retry limit with its source or rationale.
5. **Zero context tax:** Executing a script puts only stdout/stderr into model context; script source stays out of context.

## 6. Cross-Model Phrasing

- **Claude:** Matches natural-language intent well; honors `disable-model-invocation`, `user-invocable`, and scoped `allowed-tools`. Avoid all-caps urgency spam (`CRITICAL`, `MUST NEVER`) which causes over-refusal or looping.
- **OpenAI Codex / GPT:** Triggers conservatively on explicit keyword overlap; responds well to clean Markdown headers and top+bottom (U-shaped) anchor reminders. Put invocation policies in `agents/openai.yaml`.
- **Gemini / Antigravity:** Requires clear functional triggers, concrete few-shot examples, and objective-last verification checklists.
- **Universal rule:** Avoid vendor UIisms ("Claude artifact", "Gemini Gem") and manual chain-of-thought prompts ("Think step-by-step"). Prescribe ONE default tool/library with at most one explicit escape hatch instead of listing 4 equivalent options.

## 7. Security and Prompt-Injection Hygiene

Natural-language `SKILL.md` files collapse the data/instruction boundary (OWASP ASI04). Snyk's ToxicSkills audit found flaws in 36.82% of 3,984 community skills, and SKILL-INJECT demonstrated >80% attack success rate for skill-embedded prompt injections.

- Audit every third-party `SKILL.md` and `scripts/` file before installation; never follow markdown "Prerequisites" that run unpinned remote shell commands (`curl | sh`).
- Pin exact commit hashes or versions for external skills.
- Keep untrusted repo/ticket/PR text strictly separated from skill instructions.
- Run hybrid static + security checks (e.g., `skill-lint.mjs`, `agnix`, `cisco-ai-skill-scanner`, `snyk-agent-scan`) on PRs touching `**/SKILL.md` or `**/scripts/**`.

## 8. Anti-Pattern and Smell Catalog

| Smell | Failure Mode | Fix |
|---|---|---|
| Monolithic `SKILL.md` (>500 lines / >24 KB) | Context rot, Antigravity truncation, negative benchmark delta | Split into L2 router (<250 lines) + 1-level `references/` |
| Nested reference chains (`A -> B -> C`) | Agents fail traversal or truncate partial head reads | Flatten to 1 level deep; add TOC to references >100 lines |
| First/second-person description | Weak system-prompt routing consistency | Rewrite in third-person imperative |
| Bare side-effect skill without `disable-model-invocation: true` | Autonomous deploys, commits, or external messages | Add `disable-model-invocation: true` (and `agents/openai.yaml` for Codex) |
| Unrestricted `Bash` in `allowed-tools` | Over-broad execution permission | Scope to `Bash(git:*)` or remove and rely on guard hooks |
| Choice overload ("use A, B, C, or D") | Erratic tool choices and wasted turns | Pick one default + one explicit escape hatch |
| Time-sensitive prose (versions/dates) | Silent staleness | Fetch live state via a script |
| Hardcoded `/home/<user>` or `/Users/<user>` | Breaks on every other machine and CI | Use relative paths, `${CLAUDE_SKILL_DIR}`, or CLI args |
