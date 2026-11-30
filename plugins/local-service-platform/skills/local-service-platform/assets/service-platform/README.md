# Local service platform

One CLI for every local dev service of this repository: start in dependency order, health
checks, stop with the whole process tree, status and logs. Node 22+, no dependencies.

```
node tools/service-platform/svc.mjs status            # what is up, healthy, stopped
node tools/service-platform/svc.mjs up                # everything, in order (healthy ones are skipped)
node tools/service-platform/svc.mjs up api            # api and what it depends on
node tools/service-platform/svc.mjs down              # everything, dependents first
node tools/service-platform/svc.mjs restart web
node tools/service-platform/svc.mjs logs api -f       # follow a log (Ctrl+C detaches, the service keeps running)
node tools/service-platform/svc.mjs check             # validate services.json and print the start order
```

Add `--json` for machine-readable output (progress lines go to stderr).

## Files

| File | Tracked | What |
|---|---|---|
| `services.json` | yes | The service registry. |
| `services.local.json` | no | Per-machine overrides (copy `services.local.example.json`). |
| `run/` | no | Pid files, last oneshot results, the command lock. |
| `logs/<name>.log` | no | Output of each service, reset on every start. |

## Kinds

- `docker-compose`: `docker compose up -d` on start, `docker compose stop` on stop (volumes are kept).
- `process`: a long-running command, started detached; tracked by a pid file; stopped with its whole tree.
- `oneshot`: a step that must exit 0 (migrations, seeds, codegen). Runs when named, when a direct
  dependent is not healthy, or, when nothing depends on it, until it succeeds once.

A service whose health checks pass counts as healthy even if it was started outside this CLI
(`status` says "not started by svc"). `down <name>` frees the declared `port` even then.

Exit codes: 0 ok, 1 a service failed (the message names it and prints the tail of its log),
2 invalid config or usage.
