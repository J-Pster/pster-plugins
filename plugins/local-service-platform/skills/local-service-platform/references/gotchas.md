# Gotchas

Lessons from a production-grade version of this platform that ran a multi-repo stack (NestJS,
Angular, Expo, Docker Postgres and Redis, tunnels, an Android emulator) on Windows for months, used
concurrently by humans and AI agents. Each entry says what breaks, why, and what the runtime does
about it, so nobody "simplifies" the fix away.

## Windows process spawning

- **`.cmd` shims need a shell.** `npm`, `npx`, `pnpm`, `yarn`, `expo` are `npm.cmd` and friends on
  Windows. `spawn('npm')` fails with `ENOENT`, and since Node 20.12 (CVE-2024-27980) spawning a
  `.cmd`/`.bat` without `shell: true` throws `EINVAL`.
- **Detached plus shell is worse.** A detached `cmd.exe` ignores `windowsHide` (a console window
  pops up for every service) and can drop the redirected output (empty log files). `pwsh.exe`
  spawned detached crashes before running anything, because it needs a console.
- **What the runtime does:** it spawns `node lib/runner.mjs` detached and hidden (a real `.exe`, none of
  the bugs above). The runner resolves the command through `PATH` and `PATHEXT`, starts `.cmd`/`.bat`
  targets with `shell: true` and quoted arguments, and everything else directly, always hidden and not
  detached, with output appended to the log. Do not replace this with `shell: true` on the outer spawn.
- **Hidden helpers.** A hidden detached process that calls a console tool (`netstat`, `pwsh`, `docker`)
  makes Windows open a new visible console for it unless that call also passes `windowsHide: true`.
  Every exec in the runtime does.

## Killing processes

- **Killing the top pid is not enough.** `npm run dev` is `cmd.exe -> node npm-cli.js -> node vite`;
  killing the first leaves the dev server alive as an orphan that still holds the port, so the next
  start fails with `EADDRINUSE`. The runtime kills the whole tree: `taskkill /PID <pid> /T /F` on
  Windows, a signal to the process group on macOS/Linux (SIGTERM, then SIGKILL after 5 s).
- **Orphans still happen** (the runner was killed by hand, a dev server re-parented itself). So `down`
  also kills whatever still listens on the service's declared `port`, then waits for the port to be
  free and fails loudly if it is not. Declare `port` on every service that has one.

## PID files

- **Stale pid files.** A crash or a reboot leaves `run/<name>.pid.json` behind. A pid file whose
  process is gone is reported (`stale pid file`) and removed, never trusted.
- **PID reuse after a reboot.** After a reboot the old pid can belong to an unrelated process (on
  Windows pid 4 is the kernel). A pid file written before the last boot is discarded without killing
  anything (`startedAt` is compared with the boot time).
- **Status never trusts the pid file alone.** Healthy means the health checks pass; the pid file only
  says which process tree `down` should kill.

## Ports

- **localhost has two loopbacks.** Vite and Angular often listen on `::1` only, other servers on
  `127.0.0.1` only. A check against one address reports a running server as down. TCP and HTTP checks
  against `localhost` try both.
- **Dev servers that drift.** Vite moves to 5174 when 5173 is taken, Next asks, Expo asks "use another
  port?". The service then runs on a port nobody expects and the health check times out. Pin ports
  (`--strictPort`, `-p`, `--port`) so a conflict fails fast.
- **Port held by someone else.** If the port is open, the checks fail, and the process is not ours,
  `up` refuses to start a second copy and names the pid holding the port. `down <name>` frees it.
- **Two services on one port** (an Expo Metro and another tool both on 8081) cannot run together.
  Give each its own port.

## Health

- **Running is not healthy.** A port opens before the app is ready (Angular compiling its first bundle,
  NestJS still connecting to the database). Starting a dependent at that moment gives
  `ECONNREFUSED`. Use a readiness route that touches the database.
- **Container healthy before the host port works.** Docker's `healthcheck` runs inside the container;
  on Docker Desktop (WSL2) the published host port can lag behind it. Check both:
  `"health": ["docker", "tcp:5432"]`.
- **A live process proves little at spawn time.** A service with only a `process` check must stay alive
  across consecutive polls (about 2 s) before it counts as started, so an immediate crash is reported
  as a crash with its log, not as success.

## Docker Compose

- **`down` from another file can destroy your containers.** Two compose files in the same folder share
  the default project name (the folder name); `docker compose -f other.yml down` then removes the
  first file's containers too. This once caused weeks of random `ECONNREFUSED :5432`. Set
  `projectName` when files share a folder; the runtime's `down` uses `docker compose stop`, never
  `down`.
- **Docker not running** shows up as an unhealthy status with Docker's own error, and `up` fails on
  the first compose service. Start Docker Desktop yourself; the runtime does not launch it.

## Agents and blocking

- **Interactive steps hang an agent.** `aws sso login`, `stripe login`, `gh auth login` wait for a human
  in a browser. Never put them in a service or a oneshot. Do them once by hand, or check them before
  `up` with a short timeout.
- **Everything has a timeout.** `timeoutSec` bounds health waits and oneshots; a oneshot past it is
  killed with its tree. Raise it for slow first runs (image pulls, a cold bundler), do not remove it.
- **Concurrent callers.** Two agents (or an agent and a human) running `up` at once would double-spawn.
  `up`, `down` and `restart` take `run/svc.lock` (atomic create); the second caller waits, then finds
  the services healthy and skips them. A lock left by a killed process is reclaimed.
- **Run from anywhere.** Paths resolve from `svc.mjs`'s own folder, never from the current directory.

## Expo and phones

- **Wrong IP in the QR code.** Expo picks the first adapter, often a WSL, Hyper-V, Docker or VPN one the
  phone cannot reach. Set `REACT_NATIVE_PACKAGER_HOSTNAME` to `${LAN_IP}`; if the detected IP is still
  wrong, set `lanIp` in `services.local.json`.
- **Phone cannot connect at all.** Phone and computer must be on the same network (guest Wi-Fi often
  isolates clients), Windows Firewall must allow Node on the Private profile, and the API must listen on
  `0.0.0.0`, not `localhost`.
- **`EXPO_PUBLIC_*` is baked in at bundle time.** Changing the API URL needs `restart mobile`; reloading
  the app keeps the old value.
- **`CI=1` disables reload** in Metro. Leave it unset; the runner gives Metro no TTY, so Expo does not
  stop at prompts.
- **Emulator versus phone.** The Android emulator reaches the host at `10.0.2.2`, or at `localhost`
  after `adb reverse tcp:<port> tcp:<port>` (lost on every emulator restart, so make it a oneshot).

## Env and secrets

- Secrets live in `.env` files referenced by `envFile`, never in `services.json` (tracked).
- A malformed `.env` line fails the start with file and line number instead of being skipped.
- If the app also loads its own `.env` (dotenv), values set by `env`/`envFile` win only when the app's
  loader does not override existing variables (dotenv's default). Prefer one source per variable.

## Logs

- `logs/<name>.log` is reset at every start, so the tail of a failure is always from this attempt.
- The runner appends `"<command>" exited with code N` when the process ends, which separates "crashed"
  from "still booting".
- Follow mode (`logs <name> -f`) only reads; Ctrl+C detaches and the service keeps running.

## Repositories that restrict `process.env`

Some repos lint `process.env` out of everything except config modules (an ESLint
`no-restricted-properties` rule scoped to `**/config/**`). The runtime reads the environment only in
`lib/config/environment.mjs`, so it passes such a rule without edits. Keep it that way when changing
the runtime: new environment reads go through that module.

## Formatters and linters read only the root ignore files

The runtime's own `.gitignore` keeps `run/`, `logs/` and `services.local.json` out of git, but
Prettier (and some other tools) only read the root `.gitignore` or `.prettierignore`, so a
`format:check` fails on the state files after the first `up`. Add the three paths to the root
`.gitignore` too when installing outside the default layout or in a repo with a format check.
