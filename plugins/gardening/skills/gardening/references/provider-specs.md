# Cross-Provider Specification Reference (2025–2026)

## 1. Provider Matrix

| Provider / Harness | Project Root File(s) | Global File(s) | Path-Scoped Mechanism | Hard Caps & Budgets | Native `AGENTS.md` |
|---|---|---|---|---|---|
| **OpenAI Codex / `AGENTS.md` (AAIF)** | `AGENTS.md`, `AGENTS.override.md` | `~/.codex/AGENTS.md` | Subdir `AGENTS.md` / `AGENTS.override.md` (root → CWD) | **32 KiB** (`project_doc_max_bytes`) *cumulative* global → root → CWD; overflow silently truncates deeper files | Yes (canonical) |
| **Anthropic Claude Code** | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` | `~/.claude/CLAUDE.md` | `.claude/rules/*.md` (`paths:` YAML glob); lazy subdir `CLAUDE.md` | **<200 lines** recommended; `MEMORY.md` hard-cut at **200 lines / 25 KB**; skill listing ~1–2% context (~12–15K chars) | Fallback only when no `CLAUDE.md` exists in chain |
| **Google Gemini CLI** | `GEMINI.md` (or configured `context.fileName`) | `~/.gemini/GEMINI.md` | Subdir `GEMINI.md` (JIT downward, respects `.gitignore`) | Context-bound; supports `@./path.md` imports | Configurable via `.gemini/settings.json` |
| **Google Antigravity** | `AGENTS.md`, `GEMINI.md`, `.agents/rules/*.md` | `~/.gemini/GEMINI.md`, `~/.gemini/AGENTS.md`, `~/.gemini/config/rules/*.md` | `.agents/rules/*.md` (`trigger: always_on\|glob\|model_decision\|manual`) | **24 KB** per file (post-`@` expansion); **20,000 tokens** aggregate `defaultRulesBudget` (overflow demotes to path pointers) | Yes (first-class, symlink-deduplicated) |
| **Cursor** | `.cursor/rules/*.mdc`, `AGENTS.md` | Cursor Settings → Rules | `.mdc` frontmatter `alwaysApply: false` + `globs:` or `description:` | **<500 lines** recommended per `.mdc`; plain `.md` inside `.cursor/rules/` is ignored | Yes (root & subdirs) |
| **Windsurf / Devin** | `.devin/rules/*.md`, `.windsurf/rules/*.md`, `AGENTS.md` | `~/.codeium/windsurf/memories/global_rules.md` | YAML `trigger: glob\|model_decision\|manual` + subdir `AGENTS.md` | **6,000 chars** global; **12,000 chars** per workspace rule body | Yes |
| **GitHub Copilot** | `.github/copilot-instructions.md`, `AGENTS.md` | Personal user settings | `.github/instructions/**/*.instructions.md` (`applyTo:`) | Concise (<few thousand tokens); reads `AGENTS.md`, `CLAUDE.md`, *and* `GEMINI.md` | Yes (watch for duplicate token tax) |

---

## 2. Single-Source-of-Truth (SSOT) Bridging

Always treat **`AGENTS.md`** as the single canonical source of truth. Never maintain diverging copies across `AGENTS.md`, `CLAUDE.md`, and `GEMINI.md`.

### Global SSOT (Linux / macOS)
Store one file at `~/.agents/AGENTS.md` and symlink every provider to it:
```bash
ln -sf ~/.agents/AGENTS.md ~/.claude/CLAUDE.md
ln -sf ~/.agents/AGENTS.md ~/.codex/AGENTS.md
ln -sf ~/.agents/AGENTS.md ~/.gemini/GEMINI.md
```
Antigravity / Harpia deduplicates symlinks by resolved path so the file is never injected twice.

### Repo SSOT Strategies (Pick One)

| Strategy | Setup | Best For | Caveat |
|---|---|---|---|
| **A. Pure `AGENTS.md` + Gemini config** | Commit `./AGENTS.md` + `.gemini/settings.json` with `{"context":{"fileName":["AGENTS.md","GEMINI.md"]}}` | New repos, cross-OS teams (zero Windows symlink pain) | Any ancestor `CLAUDE.md` suppresses Claude Code's `AGENTS.md` fallback |
| **B. 1-Line Import Wrappers** | Canonical `./AGENTS.md` + 1-line `CLAUDE.md` containing `@AGENTS.md` (+ optional `GEMINI.md` containing `@./AGENTS.md`) | Mixed macOS/Linux/Windows teams using Claude Code + Gemini CLI | Keep wrapper strictly 1 line (Copilot reads all 3 files; extra text doubles tokens) |
| **C. Git Symlinks** | `ln -s AGENTS.md CLAUDE.md` | Linux/macOS-only repos | Breaks on Windows without Developer Mode + `core.symlinks=true` |

---

## 3. Critical Platform Gotchas

1. **Eager `@import` illusion:** `@path/to/file.md` in `CLAUDE.md` / `GEMINI.md` expands **eagerly at startup** (max 4 hops / 5 levels in Claude Code). It saves **zero tokens** and counts toward Antigravity's 24 KB file cap. Use conditional pointers (*"Read `docs/x.md` before editing `src/x/`"*) for true lazy loading.
2. **Hook fail modes differ:**
   - Claude Code / Cursor / Windsurf: exit code `2` blocks a tool call.
   - Antigravity user `PreToolUse` hooks: **fail open** on crash; must exit `0` with JSON `{"decision":"deny","reason":"..."}`.
3. **Precedence order:** Global (lowest) → Repo Root → Subdir / Path-Scoped → Direct User Prompt (highest). Managed enterprise policy overrides everything.
4. **Skill auto-discovery caps:** Frontier harnesses cap L1 skill metadata (`name` + `description`) at ~1%–2% of context (~12K–15K chars). Overflow silently drops skills from the prompt.
