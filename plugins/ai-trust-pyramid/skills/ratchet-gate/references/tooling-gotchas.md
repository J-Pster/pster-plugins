# Tooling gotchas

**When to read this.** Something passes locally but fails in CI (or only on Windows), a linter upgrade changed the baseline, a hook silently does nothing, or you are about to blame the gate for a tool quirk.

## Linters and config

- **A config override replaces the whole rule config**, not just the field you wrote. An `overrides` entry that sets options for a rule drops options set elsewhere. Snapshot the effective config, not the file.
- **`extends` does not carry everything.** In oxlint it does not carry `plugins` or `env`; omitted plugins fall back to defaults that silently turn on extra rule families and drop globals. Keep `plugins` and `env` in the consumer config.
- **Enabling a plugin can enable its whole default category.** For example turning on a test-framework plugin may switch on all its correctness rules; set every other rule of the plugin off explicitly and enable only the ones you mean.
- **Rules enabled only inside `overrides`** must count as enforced. If `enabledRules` ignores them, a spec-only rule looks "just turned on" at the next `update` and its hits are refrozen. Lock it with a test.
- **Config order flapping.** Plugin lists printed by a tool can depend on the checkout path. Compare plugin lists as SETS; otherwise the same config fails in every checkout except the one that wrote the snapshot.
- **Ignore files.** A root `.eslintignore` can be read by other linters and silently drop files. The adapters pass `--no-ignore` where supported and exit 2 on a root ignore file they would otherwise honor. `.gitignore` is still honored by directory walks of some tools: list files explicitly for critical code.
- **`--fix` applies other rules' fixes.** Burn-down derives a temp config with every rule off except the allowlist; plain `--fix` once rewrote `void x;` to `x;` and collapsed `x as never as T`.
- **Type-aware linters and TypeScript major versions.** A type-check backend can lag a new compiler major; pin both and upgrade together, then rerun `update` and read every `LOOSENED` line.
- **Per-file config resolution cost.** Resolving a config per file through discovery can cost seconds per hundred files; pass the config file explicitly.
- **A linter upgrade** can add rules or change which files are linted. Upgrade in its own commit, run `ratchet --mode=check`, and treat a changed snapshot as a reviewed event.

## Windows

- **Never spawn `node_modules/.bin/*` shims.** They are shell scripts or `.cmd` files; spawning them from node does nothing or fails with `ENOENT`/`EINVAL`. Run the tool's JS entry through `process.execPath`.
- **CRLF.** A checkout with `core.autocrlf` changes file bytes. LF-normalize before hashing, and compare baselines and snapshots as parsed JSON or LF text.
- **Command-line length.** About 8,000 characters for `cmd.exe` and 32,767 for `CreateProcess`: chunk long file lists (depcruise, linters with an explicit file list).
- **Git Bash path conversion.** MSYS rewrites arguments that look like POSIX paths (`/c/...`); set `MSYS_NO_PATHCONV=1` when passing flags such as `/tmp` style values or API paths, and always pass paths to node scripts with forward slashes.
- **PATH in hooks.** Git hooks and fresh shells may lack directories added by a package manager (for example the winget links directory). `run.sh` appends known directories and checks that every required tool exists, exiting 2 with a message otherwise.
- **Junctions and symlinks.** Workspaces that link `node_modules` as a junction: never run an install inside them; `prove-gate.mjs` symlinks `node_modules` into its temp copy.
- **Husky shim.** See `wiring-hooks-ci.md`: import husky through node in the `prepare` script; the shim spawn silently leaves `core.hooksPath` unset.
- **File locking.** A child process that outlives its parent can keep a temp directory locked; tests clean up best effort.

## Git

- **Shallow clones** cannot resolve a base sha; the guard exits 2. Use `fetch-depth: 0`.
- **Merge conflicts in baselines:** never hand-resolve; rebase, then `update` (see `ratchet-algorithm.md`).
- **`git diff --cached` renames** need `-M`; the ratchet and the guard both pass it.
- **Sorted JSON** keeps diffs small; never reformat a baseline with a tool that reorders keys.

## Installing tools in CI

- Pin versions of external tools (tflint, trivy, linters) and run them offline where possible (`--skip-check-update`).
- Tools that download plugins at init need a token and network: do that in CI only, not in hooks.
- `winget` or package-manager shims may be missing on a fresh Windows runner; check tool presence first and fail with exit 2.

## Time budget

Measure and write down: staged pre-commit seconds, whole-repo pre-push minutes, CI minutes. A gate that is too slow gets bypassed with `--no-verify`. Prefer moving cost to CI over weakening the check.
