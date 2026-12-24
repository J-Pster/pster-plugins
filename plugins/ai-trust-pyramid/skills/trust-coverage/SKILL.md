---
name: trust-coverage
description: Run the trust-pyramid coverage report across repos to check kit version, vendored integrity, hooks, CI lint, and debt trends.
disable-model-invocation: true
allowed-tools: Read Grep Glob Bash(node ${CLAUDE_SKILL_DIR}/scripts/*)
user-invocable: false
---

# Trust coverage

> **Paths:** commands below start from this skill's own folder, written as the variable `CLAUDE_SKILL_DIR` with the shell dollar sign and braces. Claude Code fills it in. In any other agent, replace it with the folder this SKILL.md was loaded from (for example `~/.agents/skills/<skill-name>`).

A gate that is installed but not wired protects nothing, and a gate a developer can edit is not a gate. This skill answers "is every repository actually protected?" from outside the repositories it governs, and keeps the answer true over time. It is read-only: it reports; it never repairs.

## When to use

- After every kit install or sync (the rollout check).
- Weekly, as the operating loop.
- Before a release, and after any change to hooks, CI or the kit.
- When someone asks "is repo X covered", "did the baseline really shrink", "which repos are behind".

## Run

```
node ${CLAUDE_SKILL_DIR}/scripts/coverage.mjs --root <folder holding the repos> --kit <kit source> [--json] [--max-skew N] [--history [--since 30d]]
```

- `--root` is the folder whose child directories are git repositories (or one repository itself).
- `--kit` is the SOURCE of the kit: a plugin checkout, a kit directory, or a git repository with release tags. It is what anchors the integrity check. Without it the report falls back to the kit bundled with this plugin (`skills/ratchet-gate/scripts/kit`) and says "bundled default kit"; that anchors against the plugin's own version, so pass `--kit` when the fleet follows a different source. Only if no bundled kit exists is the hash self-attested, and the report says so.
- `--max-skew N` warns when a repo is more than N minor versions behind the newest kit seen (a major behind counts as 100).
- `--history` adds the like-for-like baseline trend per repo; `--since 30d` limits it.
- `--json` is the machine form for CI.

Run it from outside the repo it governs (a separate checkout, a scheduled job, the plugin folder). A script that lives inside the repo it judges can be edited by the agent it judges.

## Reading the output

Per repository the report shows:

| Field | Meaning |
|---|---|
| layout | `trust-kit` (this plugin's gate) or `lint-kit` (the vendored lint-kit), detected by `ratchet-gate/scripts/layout.mjs`; files of both is reported as a problem |
| kit version | from `tools/trust-kit/VERSION.json` (or the folder named by `kitDir` in `.trust-pyramid/config.json`), or the tag in `tools/lint-kit/VERSION.json`; skew is only compared inside one layout |
| integrity | `OK` (vendored files, `VERSION.json` and the source all hash the same), `TAMPERED`, `SELF-ATTESTED` (no source given), `not covered` (no `VERSION.json`), or `NOT CHECKED HERE` (lint-kit copy: run the lint-kit repo's own `coverage.mjs --root <dir>` to anchor it) |
| rules doc | status of `docs/trust-rules.md` from the repo's vendored `rules-doc.mjs --check`: `current`, `needs regeneration` (warning), `error` (problem), `not available` (older kit, not an error) |
| hooks | `pre-commit` and `pre-push` wired: git will actually run a hook that reaches the kit |
| commit-msg | wired to the commit-message guard |
| CI Lint | a job named `Lint` exists (GitHub Actions, GitLab CI, CircleCI) |
| rules | enabled rule count and frozen violations in total and per rule |
| agent-guard, ceilings | whether a guard rules file exists and how many inventory ceilings are defined (information) |
| skew | minor versions behind the newest kit seen |

What "wired" means, the integrity algorithm and the self-attested versus anchored distinction: `references/coverage-model.md`.

## Exit codes

| Exit | Condition |
|---|---|
| 0 | every covered repo passes; warnings are allowed |
| 1 | any covered repo is `TAMPERED`, has `CI Lint job MISSING`, `commit-msg NOT wired`, `hooks NOT wired`, or an invalid baseline; each is named on stderr as `COVERAGE FAIL <repo>: <reason>` |
| 2 | setup error: bad root, no repositories found, unknown flag. Never read as a clean result |

A repo with no CI that relies on a deploy preflight instead exits 1 on `CI Lint job MISSING` by design: the report has no waiver, so state that accepted exit in the plan and list the repo under known uncovered. Skew, uncovered repositories and non-git folders are warnings, not failures. Turn a skew SLA into a failure in CI by reading the `--json` output (`repos[].skew`).

## Known uncovered list

Coverage reports only what it can see. Keep a written list, in the plan or ledger, of everything it cannot:

- Repositories with no vendored kit (listed by the report as `not covered`).
- Folders that are not git repositories (the report lists them as not scannable) and mirrors that are not present on this machine.
- Repositories that live elsewhere (another host, another team).
- The kit's own source repository, which governs others but may not govern itself.

An unlisted gap is the most dangerous kind: nobody knows to close it. Review the list at every weekly run.

## Version skew

Rules shipped in a newer kit do not reach repositories on an older one. Decide an SLA once, for example "every repo within two minor versions, rolled out within a week of a release", and run with `--max-skew 2`. A repo on an older kit also runs older bypass fixes: skew is a security metric, not just a freshness one. Rollout and ordering: `references/rollout-and-skew.md`.

## Trend

`node ${CLAUDE_SKILL_DIR}/scripts/baseline-history.mjs --root <repo> [--since 30d] [--json]` reads the git history of the baseline files and compares consecutive commits LIKE FOR LIKE, over the rules enabled in both versions. Newly enabled rules and added frozen scopes are shown as "widening" with their frozen counts, never as regression: a raw total that jumped from 15,000 to 23,000 in a day was a rule widening, not a decline. Real growth over existing rules exits 1 and means a guard let something through. No trend file is committed; git is the history.

## Cadence

The operating loop (details and metrics in `references/operating-cadence.md`):

- **Weekly:** coverage report (with `--kit` and `--max-skew`), trend, known-uncovered review, revert rate and verification share glance.
- **On every correction:** `codify-correction`, so the gate grows from real mistakes, not guesses.
- **Monthly:** false-positive review (the noisiest rules), retire rules the mistake can no longer reach, tighten ceilings that have headroom, burn-down slice with `ratchet-burndown`.
- **Per release of the kit:** sync repo by repo, run coverage after each.

## Files

| Path | Read when |
|---|---|
| `references/coverage-model.md` | what "wired" means, how integrity is anchored, what the report cannot see |
| `references/rollout-and-skew.md` | rolling out a new kit version and enforcing a skew SLA |
| `references/operating-cadence.md` | the weekly and monthly loops, metrics, when to retire a rule or tighten a ceiling |
| `templates/coverage-report.md` | a human summary to post after a run |
| `templates/ci-coverage-job.yml` | a scheduled CI job that runs the report outside the governed repos |
| `scripts/coverage.mjs`, `scripts/baseline-history.mjs` | the tools; self-contained Node 20, no dependencies (`coverage.mjs` imports its sibling `baseline-history.mjs`, so copy both) |

## Done when

- `coverage.mjs --kit <source>` exits 0 for every repo that should be covered, with integrity `OK` (not `SELF-ATTESTED`).
- The known-uncovered list is written down and reviewed.
- The trend shows no unexplained like-for-like growth.
- The skew is inside the SLA, or the lagging repos have a dated sync step in the plan.
