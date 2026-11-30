---
name: local-service-platform
description: Installs and configures a "local service platform" in any repository, one dependency-free Node CLI (svc.mjs) that starts, stops, restarts, status-checks and tails the logs of every local dev service in dependency order with health checks (docker compose databases, APIs, web dev servers, Expo Metro, workers, one-shot steps like migrations and seeds), Windows-safe. Detects the project's services, copies the runtime, writes services.json, then runs and verifies it. Use when the user says "sobe tudo localmente", "cria um svc.mjs", "um comando pra subir todos os serviços", "sobe o banco, a API e o front em ordem", "orquestra os serviços locais", "start all services in order", "local service platform", "one command to run the whole stack locally", "dev services CLI", or asks to replace a pile of terminals, npm scripts and docker commands with one start/stop/status tool. Not for production deploys, CI pipelines or Kubernetes.
---

# Local service platform

Goal: the target repository ends with `tools/service-platform/` holding the generic runtime and a
`services.json` that describes its services, and `node tools/service-platform/svc.mjs up` brings the
whole stack up in order, verified healthy, from any shell, for a human or an agent.

The runtime is in `assets/service-platform/` next to this file. Never rewrite its logic inside the
target repo: copy it, then only write config. If the runtime needs a fix, fix it here, in the plugin.

Read before writing config: `references/services-schema.md` (every field, health checks,
placeholders, full examples including Expo on LAN). Read when something misbehaves, or before
adding a service of an unusual shape: `references/gotchas.md`.

## 1. Detect the services

Explore before asking. Build a table of candidate services: name, kind, cwd, command, port, health,
dependsOn, env source. Where to look:

- **Containers:** `docker-compose*.yml`, `compose*.yaml` (services, published ports, `healthcheck`,
  `env_file`). Each compose file usually becomes one `docker-compose` service, limited with
  `composeServices` when only part of it is local infra.
- **Long-running processes:** `package.json` scripts named `dev`, `start`, `start:dev`, `watch`,
  `serve` in the root and in every workspace (`apps/*`, `packages/*`, `services/*`); `Procfile`,
  `Makefile`, `turbo.json`/`nx.json` targets, `scripts/*.sh` or `.ps1` start scripts, the README
  "getting started" section, `.vscode/tasks.json` and `launch.json`.
- **Ports:** framework config (`vite.config.*` `server.port`, `next dev -p`, `astro.config.*`,
  Nest `main.ts` `listen`), `.env.example` (`PORT=`), compose port mappings.
- **Readiness:** a health route in the API (`/health`, `/healthz`, `/ready`, `/api/health`). Prefer
  one that checks the database. No route: use `tcp:PORT` and say so in the report.
- **One-shot steps:** migrations (`prisma migrate deploy`, `typeorm migration:run`, `knex migrate:latest`,
  `drizzle-kit migrate`, `alembic upgrade head`), seeds, codegen (`prisma generate`, GraphQL or
  OpenAPI codegen) that the dev servers need. They become `oneshot` services in `dependsOn`.
- **Mobile:** an Expo app (`app.json`/`app.config.*` with `expo`, `expo` in dependencies) becomes a
  Metro `process` service; decide LAN (Expo Go on a phone) versus emulator with the user.
- **Workers and tunnels:** queue workers, cron runners, `stripe listen`, `ngrok`. Include them only if
  the user wants them; they are documented as optional examples in the schema reference.
- **Env:** each service's `.env` / `.env.local` / `.env.example`. Secrets stay in `.env` files
  (`envFile`), never in `services.json`.

Then confirm the table with the user in one short message (which services, and anything you could
not determine). Ask only what the repo cannot answer.

## 2. Install the runtime

1. Check `tools/service-platform/` does not already exist. If it does, read it and ask before replacing.
2. Copy everything in `assets/service-platform/` (`svc.mjs`, `lib/`, `README.md`, `.gitignore`,
   `services.example.json`, `services.local.example.json`) to `<repo>/tools/service-platform/`.
   Another folder is fine if the repo has a convention; then set `"root"` in `services.json` to the
   path from that folder to the repo root.
3. Requires Node 22 or newer and nothing else: no `npm install`, no new dependencies.
4. If the repo lints or type-checks `tools/**`, run its lint on the copied files and fix only
   formatting the repo enforces (for example Prettier). If a rule rejects the runtime's design,
   report it to the user instead of rewriting the runtime.
5. Optionally add a root script, `"svc": "node tools/service-platform/svc.mjs"`, if the repo uses
   npm scripts as its entry points.

## 3. Write services.json

Write `tools/service-platform/services.json` from the table, following `references/services-schema.md`.
Rules that matter most:

- One service per thing that runs; `dependsOn` only for real start-order needs (the API needs the
  database and the migrations; the web app usually needs nothing but is nicer after the API).
- Docker infra: `docker-compose` with `health: ["docker", "tcp:<host port>"]` (container health alone
  can pass before the host port accepts connections) and an explicit `projectName` if several compose
  files share a folder.
- Every `process` service gets a `port` when it has one and a health check that proves it serves.
- Pin ports so dev servers fail instead of drifting (`--strictPort` for Vite, `-p` for Next).
- Machine-specific values (LAN IP, a different AVD, local tokens) go in `services.local.json`, never
  in `services.json`. Make sure `services.local.json`, `run/` and `logs/` are gitignored (the copied
  `.gitignore` does it).

## 4. Run and verify

Run every step; do not report success from reading the config.

```
node tools/service-platform/svc.mjs check            # config and referenced files; prints the start order
node tools/service-platform/svc.mjs up --json        # whole stack; long first runs: start it in the background
node tools/service-platform/svc.mjs status
node tools/service-platform/svc.mjs up --json        # again: every service must come back "skipped"
node tools/service-platform/svc.mjs logs <name> --lines 40
node tools/service-platform/svc.mjs down
```

- A failure names the service and prints the tail of its log. Fix the cause (wrong cwd, missing
  `.env`, port taken, health route wrong, compose project clash) and rerun `up`; `references/gotchas.md`
  lists the usual ones.
- If a service cannot run on this machine (missing Docker, missing SDK), say so; do not drop it
  from `services.json` silently.
- Stop what you started (`down`) unless the user wants the stack left running.

## 5. Hand over

- Add a short section to the repo's README (and `CLAUDE.md`/`AGENTS.md` if present) with the five
  commands above and the rule "start registered services through svc.mjs, not by hand".
- Report to the user: the services and their start order, the health check of each, anything left
  out or unverified, and that nothing was committed.

## Operating it as an agent

- Always pass `--json` when you read the output; progress goes to stderr, the JSON report to stdout.
- `up` is idempotent: call it instead of checking status first. It waits for health, up to each
  service's `timeoutSec`. For a slow first start (image pulls, first bundler build), run it in the
  background and wait for it to finish instead of blocking the conversation.
- Never start a registered service with its raw command (`npm run dev`, `docker compose up`): the
  CLI would not track it, and `status` would only see it through its health check.
- `down <name>` frees the service's declared port even from a process it did not start: tell the
  user when that is about to kill something they started by hand.
- Two `up`/`down` calls at once are serialized by `run/svc.lock`; a second caller waits.
