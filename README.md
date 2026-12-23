<div align="center">
  <img src="./assets/pster-plugins-banner.png" alt="pster-plugins" width="100%" />
</div>

# pster-plugins

João Pster's [Claude Code](https://code.claude.com) plugin marketplace.

```
/plugin marketplace add J-Pster/pster-plugins
```

| Plugin | What it does | Install |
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

## Use the skills in other agents

Every skill is a plain folder with a `SKILL.md` (the open Agent Skills format), so it also works in Codex, Gemini and Antigravity, OpenCode, Copilot, Cursor, [Orca](https://github.com/stablyai/orca) and other agents that read skills. Claude Code gets everything (skills and hooks) from the marketplace above; the steps here are for the skills only.

**From a local clone (Orca, Claude Code, Antigravity, Codex - live links, zero cached copies):**

```bash
node scripts/sync-local.mjs --install-hooks
```

This links every skill into `~/.agents/skills` and `~/.claude/skills`, wires plugin hooks directly from this clone, updates Antigravity's `~/.gemini/config/skills.json`, and installs `post-merge` / `post-checkout` git hooks so `git pull` stays in sync automatically. Run `node scripts/sync-local.mjs --check` to verify without modifying anything, or re-run `node scripts/sync-local.mjs` after adding, renaming or removing a skill locally.

**With the `skills` CLI** (Node 22.20 or later; lists all skills in this repo):

```
npx skills add J-Pster/pster-plugins
```

Pick the skills and agents in the prompt, or pass `--skill <name>` and `-a <agent>`. Add `-g` to install for every project instead of the current one.

**By hand:** clone this repo and link or copy each `plugins/<plugin>/skills/<skill>` folder into the skills folder of your agent. `~/.agents/skills` is read directly by Codex, OpenCode, Pi, Amp, Copilot and Orca. Claude Code reads `~/.claude/skills`, and Antigravity reads `~/.gemini/config/skills`. On Windows, a directory junction keeps the link live without admin rights:

```powershell
New-Item -ItemType Junction -Path "$HOME\.agents\skills\write-like-human" -Target "<clone>\plugins\blog-writing\skills\write-like-human"
```

**What differs outside Claude Code**

- Commands in `SKILL.md` use `CLAUDE_SKILL_DIR` for the skill's own folder. Claude Code fills it in; elsewhere, use the folder the skill was loaded from.
- `writing-rules/scripts/judge.ts` calls the Claude Code CLI (`claude -p`). Without it, run `judge.ts --emit-prompt <file>`, let any agent answer, and feed the answer back with `--verdict`.
- The hook that lints after every Write or Edit (`blog-writing/hooks`) only runs in Claude Code. In other agents, run `writing-rules/scripts/cli.ts` yourself.
- The skills read the author's voice data from the project's `.claude/voice/` folder when it exists. The folder name is a convention, and any agent can read it.

## License

[MIT](LICENSE)
