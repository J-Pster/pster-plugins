# Agent Skills Specification and Cross-Harness Frontmatter

## Table of Contents
- [1. Core agentskills.io Schema](#1-core-agentskillsio-schema)
- [2. Cross-Harness Frontmatter Matrix](#2-cross-harness-frontmatter-matrix)
- [3. Discovery Paths and Scope Precedence](#3-discovery-paths-and-scope-precedence)
- [4. L1 / L2 / L3 Context Budgets](#4-l1--l2--l3-context-budgets)
- [5. Portability and Packaging Rules](#5-portability-and-packaging-rules)

## 1. Core agentskills.io Schema

Portable skills use only the 6 core `agentskills.io` frontmatter keys:

| Key | Required | Spec Constraint |
|---|---|---|
| `name` | Yes | 1-64 chars, lowercase `a-z`, `0-9`, single `-` only; no leading/trailing `-`, no `--`, no XML tags; must match parent directory name. |
| `description` | Yes | 1-1,024 chars, non-empty string, no XML tags (`<`/`>`). Target <= 130 chars for catalog headroom; front-load triggers in the first 250 chars. |
| `license` | No | SPDX identifier or short license string. |
| `compatibility` | No | Max 500 chars describing runtime or platform requirements. |
| `metadata` | No | Flat `string -> string` map. Store vendor-specific metadata here when portability matters. |
| `allowed-tools` | No | Experimental space-separated string in `agentskills.io` (Claude Code also accepts YAML lists). Never rely on it as a security boundary. |

Standard subdirectories inside `<skill-name>/`:
- `references/` - L3 documentation loaded on demand (1 level deep).
- `scripts/` - executable deterministic utilities (stdout/stderr enters context; code does not).
- `assets/` (or `templates/`) - static templates, schemas, or fixtures.

## 2. Cross-Harness Frontmatter Matrix

| Field / Feature | agentskills.io | Claude Code | Antigravity / Gemini CLI | OpenAI Codex CLI | Cursor | VS Code / Copilot | Windsurf |
|---|---|---|---|---|---|---|---|
| `name`, `description` | Core | Yes | Yes (`name` optional in Antigravity) | Yes | Yes | Yes | Yes |
| `license`, `compatibility`, `metadata` | Core | Yes | Ignored safely | Ignored safely | Ignored safely | Yes | Ignored safely |
| `disable-model-invocation` | No | Yes | No | Use `agents/openai.yaml` (`policy.allow_implicit_invocation: false`) | Yes | Yes | No |
| `user-invocable`, `argument-hint` | No | Yes | No | No | Yes | Yes | No |
| `allowed-tools` | Experimental | Yes (list/str) | No | No | No | Yes | No |
| `when_to_use`, `context: fork`, `agent`, `model`, `effort`, `hooks`, `paths`, `shell`, `disallowed-tools`, `background` | No | Yes (Claude-only) | May reject or ignore | Ignored | Ignored | Ignored | Ignored |
| Runtime substitutions (`${CLAUDE_SKILL_DIR}`, `$ARGUMENTS`, `` !`cmd` ``) | No | Yes | Literal text | Literal text | Literal text | Literal text | Literal text |

**Portability rule:** Avoid putting Claude-only keys (`when_to_use`, `context`, `agent`, `hooks`, `model`, `effort`, `paths`, `shell`) at the YAML root of a cross-harness skill. Never rely solely on `when_to_use`: non-Claude harnesses ignore it completely.

## 3. Discovery Paths and Scope Precedence

Use `.agents/skills/<name>/SKILL.md` as the canonical cross-IDE repo path (read natively by Antigravity, Gemini CLI, Codex CLI, Cursor, VS Code/Copilot, and Windsurf).

| Harness | Project Paths | User / Global Paths | Scope Precedence |
|---|---|---|---|
| **Claude Code** | `.claude/skills/`, plugin skills | `~/.claude/skills/` | `enterprise > personal > project > plugin` |
| **Antigravity** | `.agents/skills/` (legacy `.agent/skills/`) | `~/.gemini/skills/`, `~/.gemini/config/skills/` | `workspace > global > built-in` |
| **Gemini CLI** | `.gemini/skills/`, `.agents/skills/` | `~/.gemini/skills/`, `~/.agents/skills/` | `workspace > global > built-in` |
| **Codex CLI** | `.agents/skills/` (walks up to repo root), `.codex/skills/` | `~/.agents/skills/` (legacy `~/.codex/skills/`), `/etc/codex/skills/` | `workspace > user > admin` |
| **Cursor** | `.cursor/skills/`, `.agents/skills/`, `.claude/skills/` | `~/` equivalents | `project > user` |
| **VS Code / Copilot** | `.github/skills/`, `.agents/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` | `workspace > user` |
| **Windsurf** | `.windsurf/skills/`, `.agents/skills/` | `~/.codeium/windsurf/skills/` | `workspace > user` |

**Shadowing trap:** Claude Code gives personal (`~/.claude/skills/`) higher priority than project (`.claude/skills/`). A repo-specific skill leaked into personal scope silently shadows the repo's own copy.

## 4. L1 / L2 / L3 Context Budgets

| Layer | What Loads | Hard / Practical Limits |
|---|---|---|
| **L1 (Startup Metadata)** | `name` + `description` of every auto-invocable skill | ~50-100 tokens/skill. Claude Code: 1%-2% of context window or ~15,000-16,000 chars total (`SLASH_COMMAND_TOOL_CHAR_BUDGET` / `skillListingBudgetFraction`); per-skill cap 1,536 chars (`description` + `when_to_use`), `/skills` UI truncates at 250 chars. Codex CLI: ~2% context or 8,000 chars default (newer versions omit descriptions by default). |
| **L2 (`SKILL.md` Body)** | Full `SKILL.md` on activation | Target < 250 lines; soft cap < 500 lines and < 5,000 tokens. Antigravity warns/truncates above **24,000 bytes** (~20,000-token active customization budget). |
| **L3 (On-Demand Assets)** | `references/`, `scripts/`, `assets/` | `references/` max 1 level deep; add a TOC if > 100 lines. `scripts/` source consumes **0** context tokens; only stdout/stderr enters context. Codex upload bundle caps: 50 MB zip, 500 files, 25 MB/file. |

## 5. Portability and Packaging Rules

1. **Byte-0 frontmatter:** `---` MUST begin at line 1, byte 0 (no BOM, blank lines, HTML comments, or H1 headings above it). Antigravity and Gemini CLI silently skip the entire skill otherwise.
2. **Valid YAML scalars:** Quote single-line descriptions containing `: ` or use folded (`>`) / literal (`|`) block scalars so strict YAML parsers do not break.
3. **No symlinks in distributed skills:** Containerized and sandboxed harnesses block symlink traversal into `references/` or `scripts/`. Distribute flat physical directories.
4. **Unix paths only:** Always use `/` separators; never hardcode `/home/<user>`, `/Users/<user>`, or `C:\Users\<user>\`.
5. **Fallback for Claude substitutions:** When using `${CLAUDE_SKILL_DIR}`, add a 1-line note explaining that non-Claude harnesses resolve `references/`, `scripts/`, and `templates/` relative to `SKILL.md`.
6. **Never treat `allowed-tools` as a security boundary:** Non-Claude harnesses ignore it, and Claude Code bypasses it under `allowManagedPermissionRulesOnly`. Enforce hard boundaries with OS/hook guards and scoped patterns like `Bash(git:*)`.
