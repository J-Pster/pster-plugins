# Operating cadence

**When to read this.** The rollout is done and you want it to stay true: the weekly and monthly loops, the metrics worth tracking, when to retire a rule, when to tighten a ceiling, and how to run the false-positive review.

## Principle

A gate that is not operated decays: hooks get unwired, repos fall behind, rules accumulate false positives and get suppressed, prose creeps back into the instruction files. The loop is small on purpose, and every step is a script or a short review.

## Weekly loop (about 20 minutes)

1. **Coverage:** `coverage.mjs --root <folder> --kit <source> --max-skew N --json`. Exit 0 expected. Read warnings: skew, `SELF-ATTESTED`, uncovered repos.
2. **Trend:** `baseline-history.mjs --root <repo> --since 7d` per repo (or `coverage.mjs --history --since 7d`). Like-for-like should shrink or stay flat; "widening" entries should match a deliberate rule enablement; any `GROWTH` is a guard failure to investigate the same day.
3. **Known-uncovered review:** read the written list. Did a new repository appear? Did an exception expire?
4. **Prose creep check:** count lines of the instruction files and run the rule-table check (`trust-audit`, `rule-table-check.mjs`). New prose lines are corrections that skipped the loop.
5. **Corrections of the week:** every agent correction goes through `codify-correction`. If any slipped through as prose, convert it now.
6. **Glance at the metrics** below.

## Monthly loop (about 2 hours)

1. **False-positive review** (below).
2. **Rule retirement:** remove rules the mistake can no longer reach.
3. **Ceiling tightening:** lower any inventory ceiling or `maxEntries` that has headroom (a ceiling that does not ratchet is just a number).
4. **Burn-down slice:** one measured slice with `ratchet-burndown`: hot modules first, safe-fix share high.
5. **Mine for new classes:** `correction-miner.mjs --since 30d`. Any class with two or more occurrences that is not yet a check goes to the queue.
6. **Verification share check:** see metrics.
7. **Re-run the audit on one area** (`trust-audit`): rules written since last time, contradictions that appeared.

## Per kit release

Sync repo by repo and run coverage after each (`rollout-and-skew.md`). Re-run each repo's proof manifest (`codify-correction`, `rule-proof.mjs`) so a rule that silently stopped matching shows up as a failed proof, not a green build.

## Metrics

| Metric | How to read it | Why it matters |
|---|---|---|
| Covered repos / total | coverage report | the fleet is as strong as its uncovered tail |
| Like-for-like frozen total and trend | baseline history | proof the debt shrinks; raw totals mislead when rules widen |
| Enabled rule count per repo | coverage report | rules shipped versus reached |
| Version skew | coverage report | new rules and bypass fixes reaching everyone |
| Revert rate | revert commits over total commits, from `correction-miner.mjs` | falling means agent output is landing right the first time |
| Corrections per week going to prose versus checks | prose-growth class versus new rules | the loop is being used |
| Suppression comment count | ratchet's `disable-directive` frozen count | rising means people fight a rule |
| Verification token share | share of agent work (tokens or time) spent verifying versus generating | verification dominates the budget in a healthy setup; if it is small the agents are trusting themselves |
| Time to green on a typical change | local hook plus CI duration | slow gates get skipped; keep hooks fast and put slow checks in CI |

Origin: a thin rollout measured only "rules enabled" and missed that raw baseline totals jumped when rules widened; like-for-like tracking replaced the raw number. The verification-share idea comes from the observation that most of an agent's budget should go to checking its own work, since the generated code is cheap and the proof is not.

## False-positive review

1. Pull the rules with the most suppression attempts (the `disable-directive` entries by rule), the most reviewer complaints, or the largest sudden hit growth after an enablement.
2. For each, read ten hits. Count how many are correct code.
3. More than two of ten false: narrow the rule. Add each false positive as a `valid` test (it must fail on the current rule), fix the rule, patch-release, sync consumers (`../../codify-correction/references/false-positive-policy.md`).
4. If the rule is right and the legacy is large, leave it frozen and queue burn-down; never weaken a correct rule because it is old debt.
5. If a hit is a legitimate third-party-required pattern, put it on the allowlist with a reason or freeze it with a note.

## When to retire a rule

Retire when the mistake cannot occur any more or the rule no longer matches anything:

- The type or API now forbids it (the L1 change landed and the probe spec holds the line).
- The dependency, tool or folder it guarded is gone.
- The baseline entries for it are at zero and the rule has not fired for two cycles AND a type or boundary now covers it. (A rule at zero is the goal state, not retirement: keep it as zero-tolerance unless a stronger mechanism replaced it.)

Retirement removes together: the rule, its tests and README block, its baseline entries, its prose pointer and its rule-table row, in one commit. Record why in the CHANGELOG.

## When to tighten a ceiling

An inventory ceiling or a `maxEntries` cap must equal the current count after every cleanup. When a cleanup lowers the count, lower the ceiling in the same commit. A ceiling above the count leaves headroom for new debt, which is exactly what the cap exists to prevent.

## When the loop finds a hole

- A repo lost its hooks: re-run the installer, then explain why (a fresh clone without the prepare step? a changed hooks path?).
- A repo was edited in the vendored kit: restore with sync, find the change the editor wanted, land it in the source.
- A rule gets suppressed constantly: read it as a false-positive signal first and an agent-discipline problem second.
- A new category of mistake appears that no rule covers: the mined class goes through `codify-correction`.
- A CI check was made non-required: that is a repository setting no script sees; the weekly review should ask for it.

## Handing the loop to automation

Only automate a loop that already works by hand. Rule for NEW code first, then clean old code, then automate: automation on top of a slop-producing loop multiplies the slop. A scheduled job (`../templates/ci-coverage-job.yml`) running coverage and posting `../templates/coverage-report.md` is a reasonable first automation; auto-fixing is not.
