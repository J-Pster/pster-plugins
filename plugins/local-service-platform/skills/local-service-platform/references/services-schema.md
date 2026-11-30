# services.json reference

`tools/service-platform/services.json` is the registry; `services.local.json` (gitignored) holds
per-machine overrides. Both are validated once, when the CLI starts. Any problem (unknown field,
wrong type, unknown dependency, cycle, unknown placeholder) stops the CLI with exit code 2 and a
list of every problem found, so a typo never turns into a confusing runtime failure.

## Top level

| Field | Required | Meaning |
|---|---|---|
| `services` | yes | Non-empty array of services, in any order. Declaration order breaks ties in the start order. |
| `root` | no | Project root, relative to the folder holding `services.json`. Default `"../.."` (for `tools/service-platform/`). Every `cwd` is relative to it. |
| `lanIp` | no | IPv4 used for `${LAN_IP}`. Normally set only in `services.local.json`, when auto-detection picks the wrong adapter. |
| `description`, `$schema` | no | Free text; ignored. |

## Fields of every service

| Field | Required | Default | Meaning |
|---|---|---|---|
| `name` | yes | | Lowercase letters, digits, dashes. Used on the command line and for `logs/<name>.log`. |
| `kind` | yes | | `docker-compose`, `process` or `oneshot` (below). |
| `description` | no | `""` | Free text. |
| `dependsOn` | no | `[]` | Names that must be healthy (or, for a oneshot, have succeeded) before this one starts. |
| `cwd` | no | `"."` | Working directory, relative to `root`. |
| `env` | no | `{}` | Literal string values. Quote numbers: `"PORT": "3000"`. Placeholders allowed. |
| `envFile` | no | none | `.env` file relative to `cwd`, loaded at start. Must exist when the service starts. |
| `timeoutSec` | no | 120 / 60 / 600 | How long `up` waits for health (docker-compose / process) or for a oneshot to exit. |

Environment precedence, lowest to highest: the shell's environment, then `envFile`, then `env`.

## Kinds

### `process`: a long-running command

| Field | Required | Meaning |
|---|---|---|
| `command` | yes | One executable: `node`, `npm`, `npx`, `pnpm`, `python`, `go`, a path. Arguments go in `args`. `npm`/`npx` and other `.cmd` shims work on Windows. |
| `args` | no | Array of strings. Placeholders allowed. |
| `port` | no | The port it listens on. Enables the default `tcp` health check, a clear error when another process already holds the port, and freeing the port on `down`. |
| `health` | no | See below. Default: `tcp:<port>` with a port, else `process`. |

Started detached (it survives the CLI), tracked by `run/<name>.pid.json`, output in
`logs/<name>.log` (reset at each start, plus a line with the exit code if it dies). `down` kills
the whole process tree and anything still listening on `port`.

### `docker-compose`: containers

| Field | Required | Meaning |
|---|---|---|
| `composeFile` | no | Default `docker-compose.yml`, relative to `cwd`. |
| `composeServices` | no | Compose service names to start and check. Default: all of the file. |
| `projectName` | no | Compose project (`-p`). Set it when two compose files live in the same folder. |
| `health` | no | Default `docker`: every compose service running, and `healthy` when it declares a `healthcheck`. |

`up` runs `docker compose up -d`, `down` runs `docker compose stop` (containers and volumes are
kept; removing them stays a manual `docker compose down`). `env` and `envFile` are passed to
Compose, so they feed `${VAR}` interpolation in the compose file. `logs` shows `docker compose logs`.

### `oneshot`: a step that must exit 0

| Field | Required | Meaning |
|---|---|---|
| `command`, `args` | yes / no | As for `process`. |

Migrations, seeds, codegen, `adb reverse`. Runs in the foreground with output in its log; a non-zero
exit (or passing `timeoutSec`) fails `up` and stops the plan there. No `health`. When `up` runs it:

- it was named on the command line (`up migrate`), or
- a service that depends on it directly is in the plan and not healthy (so it runs before that
  service starts, and is skipped when the stack is already up), or
- nothing depends on it and its last run did not succeed.

## Health checks

`health` is one check or an array of checks; all must pass.

| Form | Meaning |
|---|---|
| `"http://localhost:3000/health"` | GET answers 2xx or 3xx (redirects are not followed). |
| `{ "type": "http", "url": "...", "expectStatus": 204 }` | GET answers exactly that status. |
| `"tcp:5432"`, `"tcp:host:5432"`, `{ "type": "tcp", "port": 5432, "host": "..." }` | A TCP connect succeeds. Host defaults to `localhost`. |
| `"process"` | The tracked process is alive. At start it must stay alive for about 2 seconds. `process` services only. |
| `"docker"` | Compose containers running and healthy. `docker-compose` services only. |

`localhost` is always tried on both `127.0.0.1` and `::1`: Vite and some other dev servers listen
on IPv6 loopback only. A service whose checks pass counts as healthy even when something else
started it; `status` then says "not started by svc".

Use the strongest check the service offers: a readiness route that touches the database beats an
open port, which beats a live process.

## Placeholders

Allowed in `env` values, `args` and http health URLs. Anything else in `${...}` is a load error.

| Placeholder | Value |
|---|---|
| `${PROJECT_ROOT}` | Absolute path of `root`. |
| `${LAN_IP}` | The machine's LAN IPv4: `lanIp` if set, else the first private address of a non-virtual adapter (WSL, Hyper-V, Docker, VPN adapters are skipped). Resolved only when used. |

## services.local.json

```json
{
  "lanIp": "192.168.1.50",
  "services": [
    { "name": "api", "env": { "LOG_LEVEL": "debug" } },
    { "name": "storybook", "kind": "process", "cwd": "apps/web", "command": "npm", "args": ["run", "storybook"], "port": 6006 }
  ]
}
```

An entry whose `name` exists in `services.json` replaces the fields it lists (`env` merges key by
key). A new name adds a local-only service and must be complete (`kind` and the rest). The merged
result goes through the same validation.

## Status states

| State | Kinds | Meaning |
|---|---|---|
| `healthy` | process, docker-compose | All checks pass. |
| `unhealthy` | process, docker-compose | Running (tracked pid alive, or containers up) but a check fails: booting, or broken. |
| `stopped` | process, docker-compose | Not running. A pid file whose process is gone, or that predates the last reboot, is reported and cleaned up, never killed. |
| `done` / `failed` / `never-run` | oneshot | Result of the last run. |

## Commands and exit codes

`status [names]`, `up [names|all]`, `down [names|all]`, `restart [names|all]`, `logs <name> [-f] [--lines N]`,
`check`, `help`; `--json` on any of them. Exit 0 on success, 1 when a service failed (the output
names it and prints the last 40 lines of its log), 2 for invalid config or usage.

`up api` starts `api` and everything it depends on. `down api` stops only `api` and warns about
running services that depend on it.

## Full example: Postgres in Docker, migrations, Node API, Vite web, Expo Metro on LAN

```json
{
  "root": "../..",
  "services": [
    {
      "name": "db",
      "kind": "docker-compose",
      "composeFile": "docker-compose.yml",
      "composeServices": ["postgres"],
      "health": ["docker", "tcp:5432"]
    },
    {
      "name": "migrate",
      "kind": "oneshot",
      "cwd": "apps/api",
      "dependsOn": ["db"],
      "command": "npm",
      "args": ["run", "migrate"],
      "envFile": ".env"
    },
    {
      "name": "api",
      "kind": "process",
      "cwd": "apps/api",
      "dependsOn": ["migrate"],
      "command": "npm",
      "args": ["run", "dev"],
      "port": 3000,
      "envFile": ".env",
      "env": { "PORT": "3000", "HOST": "0.0.0.0" },
      "health": "http://localhost:3000/health"
    },
    {
      "name": "web",
      "kind": "process",
      "cwd": "apps/web",
      "dependsOn": ["api"],
      "command": "npm",
      "args": ["run", "dev", "--", "--port", "5173", "--strictPort"],
      "port": 5173,
      "env": { "VITE_API_URL": "http://localhost:3000" },
      "health": "http://localhost:5173/"
    },
    {
      "name": "mobile",
      "kind": "process",
      "cwd": "apps/mobile",
      "dependsOn": ["api"],
      "command": "npx",
      "args": ["expo", "start", "--lan", "--port", "8081"],
      "port": 8081,
      "env": {
        "REACT_NATIVE_PACKAGER_HOSTNAME": "${LAN_IP}",
        "EXPO_PUBLIC_API_URL": "http://${LAN_IP}:3000"
      },
      "health": "http://localhost:8081/status",
      "timeoutSec": 180
    }
  ]
}
```

Start order: `db -> migrate -> api -> web -> mobile`. Notes:

- `db` checks both the container health and the host port, because Docker can report the container
  healthy a moment before the published port accepts connections.
- `migrate` runs on the first `up`, and later only when `api` is not healthy.
- `api` binds `0.0.0.0` (`HOST`) so a phone on the Wi-Fi can reach it; `localhost` only would work
  for the web app but not for the phone.
- `mobile` (Expo Go on a phone): `REACT_NATIVE_PACKAGER_HOSTNAME` makes Metro advertise the LAN IP in
  the QR code and the `exp://` URL instead of a virtual adapter's address; `EXPO_PUBLIC_API_URL` is
  inlined into the bundle when Metro builds it, so changing it needs `restart mobile`, not an app
  reload. Metro's `/status` answers `packager-status:running`. Scan the QR code from
  `svc.mjs logs mobile`. Do not set `CI=1`: it disables Metro's reload. Metro's stdin is not a TTY,
  so Expo does not stop at interactive prompts.
- Android emulator instead of a phone: drop the two `${LAN_IP}` values and use
  `"EXPO_PUBLIC_API_URL": "http://10.0.2.2:3000"` (the emulator's alias for the host), or run
  `adb reverse tcp:3000 tcp:3000` as a oneshot and keep `http://localhost:3000`.

## Optional examples (add only when the project needs them)

```json
{ "name": "tunnel", "kind": "process", "command": "ngrok", "args": ["http", "3000"],
  "dependsOn": ["api"], "health": "http://127.0.0.1:4040/api/tunnels" }
```
A public URL for webhooks. Read the live URL from `http://127.0.0.1:4040/api/tunnels`; free ngrok
domains change on every start.

```json
{ "name": "stripe-webhooks", "kind": "process", "command": "stripe",
  "args": ["listen", "--forward-to", "localhost:3000/webhooks/stripe"], "dependsOn": ["api"] }
```
Health defaults to `process`. Needs `stripe login` once, done by a human before (an interactive
login must never sit inside `up`).

```json
{ "name": "emulator", "kind": "process", "command": "emulator",
  "args": ["-avd", "Pixel_8_API_35", "-no-boot-anim"], "timeoutSec": 180 },
{ "name": "emulator-ready", "kind": "oneshot", "dependsOn": ["emulator"], "command": "adb",
  "args": ["wait-for-device", "shell", "while [ \"$(getprop sys.boot_completed)\" != 1 ]; do sleep 1; done"],
  "timeoutSec": 240 }
```
An Android emulator whose process exists long before the guest has booted; the oneshot waits for
the boot. Start it as `up emulator-ready` (a named oneshot always runs; one that nothing depends on
otherwise runs only until its first success), or put `emulator-ready` in the `dependsOn` of the
service that needs the device. The AVD name is per machine: put `args` in `services.local.json`. `emulator` and `adb`
live in the Android SDK (`platform-tools`, `emulator`), which is often not on `PATH`: use full paths
in `services.local.json` or add them to `PATH`.

```json
{ "name": "worker", "kind": "process", "cwd": "apps/api", "dependsOn": ["db"],
  "command": "npm", "args": ["run", "worker"], "envFile": ".env" }
```
A queue worker with no port: health defaults to `process`.
