# local-service-platform

An AI coding agent plugin (Agent Skills format) that sets up one command to run a repository's whole local stack. The agent
finds the project's services (Docker Compose databases, APIs, web dev servers, Expo Metro, workers,
migrations and seeds), copies a small Node CLI into the repo, writes its `services.json`, and proves
it works by bringing everything up and down.

```
node tools/service-platform/svc.mjs up            # everything, in dependency order, waiting for health
node tools/service-platform/svc.mjs status        # healthy / unhealthy / stopped, from live checks
node tools/service-platform/svc.mjs logs api -f
node tools/service-platform/svc.mjs down
```

The design comes from a CLI that ran a multi-repo stack on Windows for months, used at the same time
by people and AI agents; the project-specific parts were left out and the lessons are in
`skills/local-service-platform/references/gotchas.md`.

## Skill

| Skill | Command | What it does |
|---|---|---|
| `local-service-platform` | `/local-service-platform:local-service-platform` | Detects the services, installs the runtime in `tools/service-platform/`, writes `services.json`, runs `check`, `up`, `status`, `down` and reports. |

## Install

```bash
# Any supported AI agent (Codex, Antigravity, Claude Code, Cursor, Copilot, etc.)
npx skills add J-Pster/pster-plugins --skill local-service-platform
```

Or via Claude Code plugin marketplace:

```
/plugin marketplace add J-Pster/pster-plugins
/plugin install local-service-platform@pster-plugins
```

## The runtime

`skills/local-service-platform/assets/service-platform/`: Node 22+, ES modules, no dependencies.

- **Verbs:** `status`, `up [names|all]`, `down [names|all]`, `restart`, `logs <name> [-f]`, `check`; `--json` everywhere.
- **Kinds:** `docker-compose`, `process` (long-running, detached, pid file, log file), `oneshot` (must exit 0).
- **Order:** topological from `dependsOn`, cycles rejected at load.
- **Health:** `http`, `tcp`, `docker` (container health), `process`; arrays mean all must pass.
- **Config:** `services.json` plus a gitignored `services.local.json`, validated once at load with every problem listed.
- **Windows:** `.cmd` shims, hidden windows, `taskkill /T /F` tree kill, IPv4 and IPv6 loopback.
- **Idempotent:** healthy services are skipped; concurrent callers are serialized by a lock file.

Schema and examples: `skills/local-service-platform/references/services-schema.md`.

## Tests

```
cd plugins/local-service-platform
node --test
```

Unit tests cover config parsing and validation, local overrides, placeholders, the dependency graph
(order, closure, cycles), health-check parsing, `.env` parsing, Compose status parsing, LAN IP choice,
Windows command resolution and netstat parsing. An end-to-end test copies the runtime into a temp
project and drives `svc.mjs` against real Node processes.

## License

MIT
