# Wiring hooks and CI

**When to read this.** You are connecting the gate to git hooks and CI, choosing a hook mechanism, placing a slow check, or adding a deploy-time preflight for code that ships from a laptop.

## Hook mechanisms

| Mechanism | Use when | How it is wired |
|---|---|---|
| husky | the repo has `package.json` | `.husky/pre-commit`, `.husky/pre-push`, `.husky/commit-msg`; `core.hooksPath` is `.husky/_` after install; inline `prepare` script (`templates/husky-prepare-snippet.md`) |
| `.githooks` + `core.hooksPath` | no package manager (IaC repos, Go, Python services) | tracked `.githooks/` directory with one-line hooks; once per clone or worktree: `git config core.hooksPath .githooks` |
| `pre-commit` framework | Python-centric repos that already use it | `.pre-commit-config.yaml` with local hooks (`templates/pre-commit-config.yaml`) |
| lefthook | polyglot repos that want parallel hooks | `lefthook.yml` (`templates/lefthook.yml`) |

The installer's `--hooks auto` picks from `detect-stack` output. Hook files are one line each: `exec scripts/lint/run.sh pre-commit` or `node tools/trust-kit/commit-msg-guard.mjs "$1"`. Logic lives in one script shared by hooks and by hand (`templates/run.sh`), so there is one implementation to fix.

### Activation is checked, not assumed

Hook files that git never runs enforce nothing. After install run `git config core.hooksPath` and confirm it prints the directory you expect (`.husky/_` for husky). `trust-coverage` applies the same rule: hooks in `.husky` count as before; hooks in any other directory count only when `core.hooksPath` points there; a hook counts as wired when it reaches `ratchet.mjs` directly or through a repo script it names. On Windows never spawn `node_modules/.bin/husky` (a shell shim; spawning it does nothing, silently): import husky through node as the snippet does.

## What runs where, and why

| Stage | Runs | Why |
|---|---|---|
| pre-commit | `guard-baseline --mode=pre-commit`, then `ratchet --mode=pre-commit` (staged files), optional `format-check` | cheap, judges only this commit; ORDER MATTERS: the ratchet re-stages the baseline, so the guard must read it first |
| pre-push | `verify-vendor`, rule tests, whole-repo `ratchet --mode=pre-push` | catches what a staged-only run cannot (cross-file rules, other files affected by a rule change) |
| CI `Lint` job | everything above in `check` form, non-skippable | the only layer an agent cannot skip with `--no-verify` |
| commit-msg | `commit-msg-guard.mjs` | zero baseline by construction (history is not rewritten) |

Slow checks: `terraform validate` needs init, provider downloads and credentials, so it is slow and flaky as a hook; keep it as a manual script and a scheduled drift job. Dependency-cruiser is exact only on the whole graph: run it in pre-push and CI. Type-aware lint over the whole repo can take minutes cold: pre-commit lints only staged files, pre-push and CI take the full cost. Record the measured pre-push time in the ledger; if it passes about three minutes, add a watchdog or move work to CI.

Pre-commit refuses partially staged files. This is deliberate: the hook reads the disk, the commit takes the index.

## The CI `Lint` job

Name the job exactly `Lint` (the coverage report looks for it). Anatomy, in order:

1. `actions/checkout` with `fetch-depth: 0` (the guard needs history to find the base).
2. Verify vendor: `node tools/trust-kit/verify-vendor.mjs`.
3. Rule tests (your custom rules' own tests).
4. Per adapter config, in a loop: guard baseline (`TRUST_BASE_SHA=${{ inputs.base_sha || github.event.pull_request.base.sha || github.event.before }} node tools/trust-kit/guard-baseline.mjs --mode=ci --config=<file>`; an unknown sha exits 2, never "no baseline"), then `node tools/trust-kit/ratchet.mjs --mode=check --config=<file>`. Stale entries fail here.
5. External tools: the templates set up node only. If an adapter runs ruff, golangci-lint or another non-node tool, add a step that installs it (setup-python plus `pip install ruff`, setup-go, ...) before the guard loop; otherwise `ratchet --mode=check` exits 2 (`cannot run "ruff": executable not found`) on every pull request. The installer prints a `manual` note for `sarif`.
6. Optional, commented in the templates: text lint and `format-check.mjs --base=$TRUST_BASE_SHA` on changed files.

Least privilege: the GitHub template sets `permissions: contents: read` because the job runs code from the PR branch. Pin third-party actions (`actions/checkout`, `actions/setup-node`) to a full commit SHA in your own repo instead of a floating tag.

Triggers: pull requests AND push to the main branch. A team that pushes directly to main would otherwise have no server-side check at all. Use `concurrency`, but cancel in-progress runs only for pull requests (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`): cancelling a push to the main branch would leave that commit without a server-side check, and the next push is compared only with its own previous tip. Templates: `templates/github-actions-lint.yml`, `templates/gitlab-ci-lint.yml`.

**Zero base on push.** On a push to the main branch, `github.event.before` is the all-zero sha after a force-push or for the first push of a new branch. The guard then exits 2 ("base is not a commit"), so the `Lint` job goes red. That is loud and safe: recover with GitHub's "Run workflow" and its `base_sha` input (the template maps it to `TRUST_BASE_SHA`; a plain re-run cannot set env vars), or on GitLab a pipeline variable `TRUST_BASE_SHA=<sha>`; never skip the guard or edit the workflow to loosen it.

**GitLab base.** Merge request pipelines use `CI_MERGE_REQUEST_DIFF_BASE_SHA`; branch pipelines (push to the main branch) use `CI_COMMIT_BEFORE_SHA`, the previous tip, which is all-zero for the first push of a new branch (guard exits 2, same as GitHub). The template fails when neither is set, so the guard never compares HEAD with itself.

**Required status check** is a platform setting (branch protection or rulesets). It cannot be verified from the repo. Add a comment in the workflow and a ledger line "manual: `Lint` marked required", and re-check it during the quarterly review.

## Deploy-time preflight (repos with no CI, or code that ships from a laptop)

Hooks do not run on `--no-verify` and a repo with no CI has no second line. A preflight script, the SAME file in every repo apart from a config block at the top (dependency dirs, build commands, test commands, base branch), is sourced by every deploy entrypoint before its first call that changes production: `source "$(dirname "${BASH_SOURCE[0]}")/preflight.sh" || exit 1` (PowerShell entrypoints call `bash <path>` and throw on a non-zero exit).

Steps, in order, output printed only on failure: dependencies installed in every listed dir; `verify-vendor`; baseline guard against `git merge-base HEAD <base>` (fail loud when the base ref is missing); lint ratchet; optional builds; tests.

Skip marker bound to tree state: after success export `TRUST_PREFLIGHT_DONE=<sha256(HEAD + git status --porcelain=v1 -uall + git diff HEAD)>`. A child deploy script skips ONLY when the variable equals the hash recomputed now. During the checks `TRUST_PREFLIGHT_RUNNING=1` is exported and a nested call with a non-matching hash fails loud instead of recursing. After the checks recompute the hash and fail if the checks changed the working tree (the result would not describe what is deployed). A bare `=1` marker is a bug: any stale exported value skips the gate.

Scope by what a script DOES, not by its filename: every script that uploads code (`create-*`, `bootstrap-*`, `deploy-*`) sources the preflight; pure infra scripts belong to the IaC tool. The honest limit is written in the script header: it prevents stale or accidental reuse, NOT a deliberate bypass (whoever can run a deploy script can run the cloud commands directly), which is why the CI job and the IaC wrapper exist as separate layers. A ratchet of its own should assert that every script containing a code-upload command sources the preflight (that check is missing in many repos).

Origin: a preflight was first shipped with a `=1` marker and covered only `deploy-*` scripts; a review found both holes, and a prose list of "which scripts call it" drifted from the code within a week. Derive such lists from code.

## Watchdog for slow pre-push

When pre-push exceeds a few minutes, a developer or agent will think it hung and press on. Print a progress line per phase, and give the agent instructions that the hook is slow, not stuck. If the push goes through a wrapper skill, let the wrapper stream the output instead of waiting silently.

## CODEOWNERS

Add the baseline files, snapshots, kit dir, hook files, `.trust-pyramid/` and CI workflow to CODEOWNERS (`templates/CODEOWNERS.snippet`). The snapshot gate only makes loosening explicit; CODEOWNERS makes it a hard review gate.
