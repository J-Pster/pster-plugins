# Coverage model

**When to read this.** You need to know exactly what `coverage.mjs` checks and what it cannot see: the definition of "wired", the integrity algorithm, the CI job rule, and the self-attested versus anchored distinction.

## What is checked per repository

| Check | Pass condition | Failing consequence |
|---|---|---|
| Vendored kit present | `<kitDir>/VERSION.json` exists (`kitDir` from `.trust-pyramid/config.json`, default `tools/trust-kit`) | repo listed as `not covered` (warning) |
| Integrity | hash of vendored files = `VERSION.json` sha256 = hash of the SOURCE at that version | `TAMPERED`, exit 1 |
| pre-commit wired | git runs a hook that reaches the ratchet | `hooks NOT wired`, exit 1 |
| pre-push wired | same | `hooks NOT wired`, exit 1 |
| commit-msg wired | git runs a commit-msg hook that reaches the commit-message guard | `commit-msg NOT wired`, exit 1 |
| CI `Lint` job | a job named `Lint` exists | `CI Lint job MISSING`, exit 1 |
| Baselines valid | every `trust-baseline*.json` parses as a baseline | invalid baseline, exit 1 |
| Information only | enabled rules, frozen per rule, agent-guard rules file, ceilings, skew | none (warnings for skew) |

## What "wired" means

Hook files that git never runs enforce nothing, so wiring is judged by what git will do, not by what files exist.

- A hook in `.husky/` counts as before: the husky layout is the convention.
- A hook in any other committed directory (`.githooks`, `scripts/hooks`, ...) counts ONLY when `git config core.hooksPath` points at that directory. Otherwise the report says "exists but core.hooksPath is unset".
- A hook installed locally in `.git/hooks` counts (it is what git runs), though it is not versioned: prefer a committed directory plus `core.hooksPath`.
- Hook configs of the pre-commit framework and lefthook count when the config reaches the kit AND the matching hook has been installed into `.git/hooks`.
- A hook counts as wired when it REACHES the kit: the hook text mentions the ratchet or the kit directory directly, or names a repository script that does (an npm or pnpm script, a shell script, a node file), followed up to three levels. A hook that echoes a greeting is present but not wired.
- `commit-msg` is wired when its chain reaches the commit-message guard.
- Comment lines are ignored, so `# ratchet.mjs` in a comment does not count.

Limit: the report reads files and git config. It does not run the hooks. `ratchet-gate`'s `prove-gate.mjs` shows the hooks fail on a real violation; coverage shows they are in place on every repo.

## Integrity: recompute from the anchor

The hash definition (shared with the installer and the vendor verification script): sha256 over the files sorted by path, as the byte sequence `path NUL content NUL` for each file, content CRLF-normalized to LF before hashing. The file SET is part of the hash, so adding, removing or renaming a file changes it, and a Windows checkout with CRLF endings hashes the same as a Linux one. `VERSION.json` is excluded; in the source, the `test/` folder is excluded.

Algorithm for a repo whose `VERSION.json` says version V:

1. Read the vendored files and compute `vendoredHash`.
2. Resolve the kit source for version V from `--kit`:
   - a working-tree kit directory whose `kit.json` says V, or
   - a git repository where a tag `vV`, `V` or `ai-trust-pyramid@V` exists (files are read from the TAG, never the working tree), or
   - neither: version V is unknown to the source.
3. Compute `sourceHash` from the source files.
4. `OK` only when `vendoredHash = VERSION.json.sha256 = sourceHash`. Any mismatch is `TAMPERED` and the report says which pair differs and lists up to five changed, missing or extra files. An unknown version is also `TAMPERED` ("version V is not known to the source").
5. Without `--kit`, only `vendoredHash = VERSION.json.sha256` can be checked: status `SELF-ATTESTED` plus a warning to pass `--kit`.

## Self-attested versus anchored

The vendored verification script in each repo recomputes the hash and compares it with `VERSION.json`, but `VERSION.json` sits inside the copy: an agent that edits a kit file can rewrite the hash in the same commit, and the repo's own check passes. That is self-attestation: it catches accidents and lazy edits, not a determined one.

The anchor is this report. It recomputes the hash of the named source version FROM the source, outside the repo, and compares it with both `VERSION.json` and the files on disk. A rewritten hash no longer matches the source. The authority holds only when the report runs, so run it on a schedule and in the rollout (weekly cadence), from somewhere the governed agent cannot edit. Principle: an enforcement tool is pinned, hash-verified and audited from outside the repo it governs.

Origin: the first rollout copied kit files by hand and found drift in three of the first six repos. Hash verification caught accidents; the external anchor ended the self-attestation hole; a later release made the report also fail for a missing CI job and an unwired commit-msg hook, so it became the rollout check after every sync.

## CI Lint job

The report looks for a job named `Lint` (id `lint` or `name: Lint`, case-insensitive) in GitHub Actions workflows, a top-level `lint` job in GitLab CI, or a `lint` job in CircleCI. Name the job exactly that in `ratchet-gate`'s template. The job must also run on push to the default branch for a team that pushes there, which the audit script (`trust-audit`, `detect-enforcement.mjs`) flags; coverage only confirms the job exists.

Limits: it does not check that the job is a REQUIRED status check in the hosting provider (that is a repository setting the script cannot read), nor that the job calls the ratchet. Make the required-check setting part of the rollout checklist and the known-uncovered review.

## What coverage cannot see

- Repositories it was not pointed at, not cloned on this machine, or not git repositories (listed as not scannable).
- Repositories without a vendored kit (listed as not covered, a warning).
- Whether a hook is bypassed on a developer machine (`--no-verify`, a deleted hook): CI is the layer that cannot be skipped.
- Whether a required status check is configured at the host.
- Whether the rules in the baseline are the right ones: that is the audit's job.

Write these into the known-uncovered list. Coverage only reports what it can see.

## Reading frozen debt

Frozen violations per rule show where the debt lives. Treat the top rules as the burn-down queue (`ratchet-burndown`), and compare against the like-for-like trend (`baseline-history.mjs`) rather than the raw total: enabling a rule or widening a scope adds frozen entries on purpose.
