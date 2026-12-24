# Classification rubric

**When to read this.** You are deciding a rule's status, level, effort and risk, or you need to know what counts as an orphan, a partial, or an owner decision.

## Status vocabulary

| Status | Meaning | What the cell must contain |
|---|---|---|
| `enforced` | A deterministic check fails when the rule is broken, and it runs where the break would happen (local hook and CI, or a type error, or a guard) | the mechanism name and where it is wired |
| `partial` | A check covers part of the rule | the EXACT gap: "catches direct calls, not wrappers", "runs on pull requests only", "backend only, web has none" |
| `none` | Nothing checks it | the best enforcement, effort and risk |
| `prose-by-design` | Only judgment can apply it | why no check can exist, and the cheap partial if there is one |

Rules for the vocabulary:
- A check that exists but never runs is `none`, plus an orphan note. Enforced means "runs and can fail", not "exists".
- `enforced` needs evidence you saw: the config line, the hook body, a failing run. A name in a README is not evidence.
- `partial` without a gap is invalid. The gap is the work item; it also keeps "partial" from becoming a comfortable word for "nobody looked".
- `prose-by-design` is rare. Agents over-rotate on small corrections and write markdown that justifies not doing the right thing; every prose-by-design row must survive the question "what would a check look like, and why does it produce false positives?"

## Level selection

Use the ten questions in `../../trust-pyramid/references/decision-table.md`. The first YES that survives the false-positive test decides the level; add the defense-in-depth partner when the risk is high. In the report write the level as `L1`, `L2`, `L3` or `L4` plus the concrete mechanism.

Quick map (details in the decision table):
- The wrong state can be made impossible: L1 (type, API shape, module boundary, visibility).
- Visible in one file's syntax or one import: L2 (lint rule, boundary rule).
- Needs conversation or session context (owner approval, "only when the user asks"): L2 agent guard reading the transcript.
- Behavior, not syntax (amounts, idempotency, ordering, privacy, parity between two copies): L3 (contract, property, inventory, snapshot test).
- Needs CI context beyond a diff (replay all migrations on an empty database): L3 CI job.
- Judgment only: L4, shortened, with the reason.

## Effort scale

| Effort | Meaning | Example |
|---|---|---|
| S | under half a day, one file, no legacy to freeze | a guard rule for `git push`; a pattern rule banning a character |
| M | one to three days, new test or custom rule, legacy to freeze | a contract test of public routes against gateway config; a tenant-filter lint rule |
| L | a week or more, design change or cross-repo work | making a payment rail a closed union across web, mobile and backend |

## Risk scale

| Risk | Meaning | Example |
|---|---|---|
| H | data loss, money, security, privacy, production outage, irreversible action | encryption keys with a local fallback; destructive migration without review |
| M | wrong behavior users see, expensive rework, broken parity | a public route silently blocked; a copy of a validator drifting |
| L | consistency, taste, maintainability | spacing token not used; naming convention |

Order inside a wave by risk first, effort second (cheap high-risk items go first).

## Orphan detection

An orphan is a piece of enforcement that enforces nothing. Look for:

- A hook script in the agent hooks folder that no agent settings file registers (`detect-enforcement.mjs` flags these).
- A committed git hook directory with `core.hooksPath` unset or pointing elsewhere (nobody activated it).
- A hook that runs no lint, test or ratchet command.
- A CI job that exists but is not a required check, or runs only on pull requests for a team that pushes to the default branch.
- A lint rule enabled in a config that no script, hook or job runs.
- An allowlist or baseline entry that matches nothing (stale: delete it).
- A documented gate that does not exist in the checkout (a service CLI the docs mention that is not installed).

Record each orphan as a row with status `none` and a note "exists but not wired": the fix is wiring, which is cheap and high value.

## Owner-decision classes

The auditor lists these and decides none of them (headless agents return a proposal, never a decision):

| Class | Examples |
|---|---|
| Schema | any new table or column, enum change, constraint, index |
| Security trade-off | an unauthenticated route, a shared key kept for a legacy client, a hook protection level |
| Visual or product choice | a design token value, a behavior two rules disagree on |
| Destructive or irreversible | deleting data, removing a production resource, force operations |
| Secret handling | rotation of a leaked or plaintext secret, moving a secret store |
| Contradiction resolution | which of two conflicting rules wins, and which side (doc or code) changes |
| Legacy acceptance | a rule left frozen on purpose (a third-party-required pattern, a rule whose fix changes output) |

Each entry in `owner-decisions.md` carries the question, the options, the auditor's recommendation, the default if the owner does not answer, and the rows it unblocks.

## Confidence and verification

Mark each row `verified` (you saw it fail or read the config line), `read` (config read, not run) or `reported` (an auditor's claim). High-risk `none` rows must be at least `read`; surprising ones must be `verified` before they appear in the synthesis. Anything else goes under "Unverified" with the reason.

## Worked classifications

| Rule as written | Evidence read | Status and why |
|---|---|---|
| "Never commit directly to main" | branch protection setting unknown; no hook; CI runs on pull requests only | `none`: nothing the repo contains stops it; best enforcement is a hosting setting plus a guard rule; record that the setting could not be read |
| "Use the logger, not console.log" | lint config enables `no-console` as error for `src/**` | `partial: specs and scripts are not covered`; widen the scope or freeze with a reason |
| "Imports go through a module's public API" | dependency-cruiser rule `no-deep-imports` named, severity error, wired in pre-push and CI | `enforced` |
| "Keep PRs small" | no signature | `prose-by-design`: taste and context; cheap partial: a CI size warning is not baselineable, so leave it prose |
| "Add a migration for every schema change" | a CI job replays migrations on an empty database and fails on drift | `enforced`, evidence: workflow job name and its trigger |
| "Do not use deprecated APIs" | `no-deprecated` rule enabled but only as a warning | `none` in practice: warn-level is not enforced (nothing fails) |
| "Don't touch generated files" | a header comment in the files; nothing else | `none`: a pattern check on changed paths is effort S |
| "Prefer composition over inheritance" | no signature | `prose-by-design`; partial: `no-table-inheritance`-style rule for the one concrete case the team hit |

## The false-positive test for a proposed enforcement

Before writing `Best enforcement`, imagine three ordinary, correct pieces of code in the repository and ask whether the proposed check would flag them. If yes, the best enforcement is a narrower check or a lower level of the pyramid. This keeps the audit from proposing rules that will be suppressed on day two.

## Confidence for "enforced"

Three grades of evidence, strongest first:

1. **Seen failing:** you ran the check on a bad input and it failed with a useful message.
2. **Read and wired:** you read the config line that enables it and the hook or job that runs it.
3. **Reported:** a person or document says it exists. This is not enough for `enforced`; mark `none` plus "reported, not verified" until read.

A report where every `enforced` row is grade 1 or 2 is trustworthy. Prefer a few verified rows over many reported ones.

## Dealing with partial enforcement at scale

Partial rows are the bulk of a mature repository. Triage them by what the gap is:

- **Scope gap** (covers production, not specs; covers one repo, not its siblings): cheap, mostly config. Do these first.
- **Syntax gap** (catches direct calls, not wrappers): needs a rule widening and adversarial tests.
- **Trigger gap** (runs on pull requests only; runs only in CI, not locally): wiring change, cheap.
- **Semantic gap** (catches the name, not the behavior): needs a level change to a test or a type.
- **Owner gap** (the check exists but an exemption list nobody reviews): add reasons and a staleness check.
