<div align="center">
  <img src="./assets/pster-plugins-banner.png" alt="pster-plugins" width="100%" />
</div>

# pster-plugins

João Pster's cross-agent skills, hooks, and deterministic audit plugins for any AI coding agent.

Every skill uses the open [Agent Skills](https://agentskills.io) format (`SKILL.md`), working across **Claude Code, Codex, Antigravity / Gemini, Cursor, Copilot, OpenCode, Windsurf, Harpia**, and other skill-compatible agents.

```bash
# Universal install for any supported AI agent (Node 22.20+)
npx skills add J-Pster/pster-plugins
```

Or add the plugin marketplace directly in Claude Code:

```
/plugin marketplace add J-Pster/pster-plugins
```

## Plugins

| Plugin | What it does | Claude Code |
|---|---|---|
| [blog-writing](plugins/blog-writing) | Writes and republishes blog posts in Portuguese, English and Spanish, and tests every text against a catalog of writing rules with a deterministic lint and an AI judge. | `/plugin install blog-writing@pster-plugins` |
| [local-service-platform](plugins/local-service-platform) | Installs one dependency-free Node CLI in any repository that starts, stops and checks every local dev service in dependency order with health checks. | `/plugin install local-service-platform@pster-plugins` |
| [ui-design](plugins/ui-design) | Generic UI design direction, anti-slop craft floor, motion engineering, deterministic UI slop linter + audit/critique, layout-shift & adversarial QA, and variant prototyping. | `/plugin install ui-design@pster-plugins` |
| [git](plugins/git) | Safe git workflows: conventional commits with gitmoji and zero AI attribution (`git-commit`), plus pushing the current non-main branch over HTTPS and opening or reusing a PR targeting `main` without ever merging into `main`/`master` (`commit-pr`). | `/plugin install git@pster-plugins` |
| [deterministic-parity](plugins/deterministic-parity) | Deterministic completeness and parity audits (`Expected \ RealSupply \ Allowlist = 0`) for cross-repo/cross-platform apps, runtime ports/forks, UI-to-backend contracts, and zombie-stub detection, plus behavior contracts that prove a feature works (claims bound to tagged tests and mutation controls). | `/plugin install deterministic-parity@pster-plugins` |
| [learning](plugins/learning) | Explains any concept, decision or piece of work from its foundation up: why before how, no term before it is defined, one running case from your own scenario, a quick-reference summary and a self-check. | `/plugin install learning@pster-plugins` |
| [code-comments](plugins/code-comments) | Deterministic code-comment hygiene and AI-slop cleanup (`Gap = UnresolvedRemove \ Allowlist \ Baseline = 0`) with a zero-dependency Node CLI, SHA-256 AST/token semantic-equivalence proof, B1-B10 vs G1-G8 taxonomy, bounded shard adjudication for ambiguous comments, and CI ratchet gates. | `/plugin install code-comments@pster-plugins` |
| [gardening](plugins/gardening) | Provider-agnostic context gardening for AI coding agents: author, audit, prune, and CI-lint global rules, `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, path-scoped rules, and skill catalog budgets across Gemini/Antigravity, Claude Code, Codex, Cursor, Windsurf, and Copilot with a zero-dependency Node CLI. | `/plugin install gardening@pster-plugins` |
| [youtube](plugins/youtube) | Slash-only YouTube transcript workflow (`/youtube-mcp`) powered by the local `@sinco-lab/mcp-youtube-transcript` MCP server, including guided setup and IPv4 troubleshooting. | `/plugin install youtube@pster-plugins` |
| [screenshot-testing](plugins/screenshot-testing) | Exercise local web or mobile features end-to-end, capture real step screenshots without staging or auth screens, validate them with `check-shots.sh`, and present visual proof inline in chat or on Linear, GitHub, or Jira. | `/plugin install screenshot-testing@pster-plugins` |
| [backend-performance](plugins/backend-performance) | End-to-end backend performance auditing, bottleneck hunting, and verified optimization for PostgreSQL 15-18, NestJS + TypeORM on Node.js, AWS Cognito auth hot paths, and AWS ECS/RDS Proxy/Redis/API Gateway/Lambda/SQS infrastructure, with deterministic static scanner (`perf-scan.mjs`), pool/capacity calculator (`pool-math.mjs`), and read-only review agents. | `/plugin install backend-performance@pster-plugins` |
| [frontend-performance](plugins/frontend-performance) | Framework-agnostic web frontend performance with first-class Angular 17-20+ (`@angular/build:application`, esbuild, Zoneless, Signals, `@defer`) doctrine, zero-dependency static/bundle CLIs, optional Playwright/CDP Core Web Vitals profiling, and shrink-only CI ratchet budgets. | `/plugin install frontend-performance@pster-plugins` |
| [ai-trust-pyramid](plugins/ai-trust-pyramid) | Turn prose rules for AI coding agents into architecture, deterministic checks, verification, and guard hooks with legacy violations frozen in a shrink-only baseline. | `/plugin install ai-trust-pyramid@pster-plugins` |
| [ratchet-deep-review](plugins/ratchet-deep-review) | Deep review of entries frozen in shrink-only lint baselines as bug and vulnerability candidates: risk-tiered triage with independent refuting verifiers, variant hunting, and root-cause fixes with regression tests. | `/plugin install ratchet-deep-review@pster-plugins` |
| [test-quality](plugins/test-quality) | Unified test quality doctrine and evidence-based test-suite auditing: unit/integration authoring, break-probe mutation proofs, hollow-oracle scans, feature completeness, protection maps, Stryker/kill-matrix audits, verdict rubrics, and test security audits, with blind test-writer, skeptic, and survivor-judge agents. | `/plugin install test-quality@pster-plugins` |
| [postgres-architect](plugins/postgres-architect) | Enterprise PostgreSQL 16-18 architecture, schema design, zero-downtime migrations, indexing/MVCC tuning, deterministic migration/entity scanners, ratchet debt triage, and fresh-context read-only review agents. | `/plugin install postgres-architect@pster-plugins` |
| [gemini-illustrations](plugins/gemini-illustrations) | Consistent editorial technical DIY manuals, shopping flat-lays, and step-by-step diagram series (`/create-illustration`) powered by Gemini image generation with locked material registries, deterministic manifest/image validation, and mandatory visual QA. | `/plugin install gemini-illustrations@pster-plugins` |

## Installation

Every skill is a plain folder with a `SKILL.md` (the open Agent Skills format), so it works across Codex, Gemini and Antigravity, Claude Code, OpenCode, Copilot, Cursor, Windsurf, Harpia, and any other agent that reads skills.

**With the `skills` CLI (recommended for any agent, Node 22.20+):**

```bash
npx skills add J-Pster/pster-plugins
```

Pick the skills and agents interactively, or pass `--skill <name>` and `-a <agent>`. Add `-g` to install globally across projects.

**From a local clone (live links across Antigravity, Codex, Claude Code, and `~/.agents/skills`, zero cached copies):**

```bash
node scripts/sync-local.mjs --install-hooks
```

This links every skill into `~/.agents/skills` and `~/.claude/skills`, wires plugin hooks directly from this clone, updates Antigravity's `~/.gemini/config/skills.json`, and installs `post-merge` / `post-checkout` git hooks so `git pull` stays in sync automatically. Run `node scripts/sync-local.mjs --check` to verify without modifying anything, or re-run `node scripts/sync-local.mjs` after adding, renaming or removing a skill locally.

**Manual link or copy:** clone this repo and link or copy each `plugins/<plugin>/skills/<skill>` folder into your agent's skills directory. `~/.agents/skills` is read directly by Codex, OpenCode, Pi, Amp, Copilot, and Harpia. Claude Code reads `~/.claude/skills`, and Antigravity reads `~/.gemini/config/skills`. On Windows, a directory junction keeps the link live without admin rights:

```powershell
New-Item -ItemType Junction -Path "$HOME\.agents\skills\write-like-human" -Target "<clone>\plugins\blog-writing\skills\write-like-human"
```

**Harness compatibility notes**

- Commands in `SKILL.md` use `CLAUDE_SKILL_DIR` for the skill's own folder. Harnesses that do not expand `CLAUDE_SKILL_DIR` resolve paths relative to the directory containing `SKILL.md`.
- `writing-rules/scripts/judge.ts` defaults to the `claude -p` CLI. With any other agent, run `judge.ts --emit-prompt <file>`, let your agent evaluate it, and pass the result back with `--verdict`.
- Post-edit hooks (`blog-writing/hooks`) run automatically in harnesses that support hook manifests. Elsewhere, invoke `writing-rules/scripts/cli.ts` directly.
- Writing skills read author voice data from `.claude/voice/` when present; the folder name is a convention readable by any agent.

## License

[MIT](LICENSE)
