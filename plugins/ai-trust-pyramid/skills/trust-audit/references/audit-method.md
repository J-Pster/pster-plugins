# Audit method

**When to read this.** You are about to run or brief an audit and want the full procedure, the exact row schema, the sections every report ends with, and how to split the work across auditors and repositories.

## Principle

A rule is a claim about the future ("agents will not do X"). The audit tests the claim against the machinery that is supposed to make it true. Two failure modes dominate: prose with no machinery behind it, and machinery that exists but is not wired (so it enforces nothing). Auditing only the prose finds the first; auditing only the configs finds neither. Read both, side by side.

Origin: a second audit pass over all remaining prose of a large multi-repo product, run as three parallel read-only auditors, found about 66 rules with no check and 39 with a partial check. Every auditor read the prose sources and the existing checks before judging; that pairing is what made the result trustworthy.

## Measure first

Before any judgment, take counts by probe and write them at the top of the report. Counts turn arguments into facts and size the work.

- Prose: `inventory-prose.mjs --json` gives sources, candidate lines, lines per area.
- Mechanisms: `detect-enforcement.mjs --json` gives lint configs and rule counts, boundary rules, baselines and frozen totals, hooks, CI jobs, agent hooks, orphans, verification tests.
- Violations per candidate rule: for a rule that could be a text check, count the hits with one `git grep -c` so the report can say "frozen 140 hits" rather than "probably many".
- Size and age: instruction file line counts, last commit date of each prose source (stale prose is a candidate for deletion).

## The nine steps in full

1. **Enumerate prose sources**, including the agent memory store and any wiki pages (see `rule-extraction.md` for where prose hides). Record the path of each source in the report appendix so the next audit can diff the list.
2. **Split into atomic rules.** One verifiable claim per row. "Never push, never create branches" is two rows. Keep the source text close to verbatim in a short `Rule` cell; the longer text stays in the source.
3. **Find the existing mechanism by reading it.** Open the lint config and find the enabling line. Open the hook and read what it matches. Open the CI file and confirm the job runs on the events you need (a job that runs only on pull requests does not protect a team that pushes to the default branch). Run the check against a known-bad input when it is cheap.
4. **Classify** with the vocabulary in `classification-rubric.md`: `enforced`, `partial` (exact gap), `none`, `prose-by-design` (reason).
5. **Assign** the best pyramid level (decision table), effort S/M/L and risk H/M/L. Effort is the work to build the check and freeze legacy; risk is the damage if the rule is broken and nothing notices.
6. **Record "confirmed enforced"** with the mechanism name. This list saves the next auditor from rechecking and protects the check from being deleted as "unused".
7. **Record contradictions and dead prose**: two rules that disagree, a rule existing code violates in many places, a reference to a tool that no longer exists, a page allowing what another forbids. These become wave D.
8. **Verify surprising high-risk claims cheaply** before they enter the report. Origin: an auditor reported a committed infrastructure state file as a high-risk finding; one `git ls-files` showed none was tracked. The finding became a "verified false alarm" with the residual gap stated ("nothing would stop one being committed"), which is a smaller, honest row instead of a false emergency.
9. **Group into waves** by leverage and risk, and **list owner decisions separately** (the auditor never decides them).

## Row schema

One table per area, exactly these columns, one atomic rule per row:

| # | Rule | Source (file:line) | Status (none/partial + exact gap) | Best enforcement | Effort | Risk if violated |
|---|---|---|---|---|---|---|
| B1 | Public routes must have an open gateway resource | CLAUDE.md:88 | none | contract test comparing route list with gateway config | M | H |
| B2 | Never commit state files | CLAUDE.md:91 | partial: ignored by .gitignore, nothing fails if forced | pattern check on `git ls-files` plus guard rule | S | M |

- **Status** says `none`, `partial: <exact gap>`, `enforced: <mechanism>` or `prose-by-design: <reason>`. "Partial" without a gap is rejected: the gap is the work item.
- **Best enforcement** names a concrete check at a level ("custom lint rule", "contract test", "boundary rule", "agent-guard rule"), not "add a check".
- **Source** is a real `file:line` the reader can open. A row without a source is rejected.

## Id scheme

Each auditor owns a prefix (`B#` backend, `C#` client, `P#` process) and numbers rows from 1. The synthesis keeps the ids so every line traces back to its report. Never renumber in the synthesis; add a column if you reorder.

## The three trailing sections of every auditor report

1. **Hooks and checks that exist today, and what each enforces.** One line per mechanism: path, what it matches, what it does not. This is the map the plan builds on and it exposes orphans.
2. **Rules confirmed enforced (do not recheck).** Rule, mechanism name, where it is wired.
3. **Notes for the orchestrator.** Stale or dead pieces, contradictory prose, out-of-scope observations, anything surprising that the schema had no column for.

## Disclaimer line

Every report and the synthesis carries: "Not verified by the orchestrator except where noted." Where the orchestrator did verify, the row says how ("verified: `git ls-files` shows none tracked").

## Multi-repo audits

- One auditor per area or per repo group, not per file. Shared row ids across auditors, so cross-repo rules (a copy that must stay equal in two repos, a contract between two services) appear once, with both sources in the `Source` cell.
- A rule that spans repos gets `Best enforcement` at the level that can see both (a contract test, a CI job that checks both, a copies manifest), and the report names which repo owns the check.
- List the repos the audit could not see (not cloned, not git, mirrors) in the appendix: coverage gaps are the most dangerous gaps.

## Synthesis

The orchestrator merges the reports into `REPORT.md` (template `audit-synthesis.md`): keep ids, put the disclaimer first, list the verified false alarms, group rows into waves A to D, add the suggested order and the owner decisions. It does not rewrite the auditors' rows; it adds its own verification notes beside them.

Outcome measure for a good audit: after the waves ran, every row has moved to `enforced` or `prose-by-design` with a reason, and the owner-decision list contains only real decisions.

## How to verify a claim cheaply

Spend one command per surprising claim, not an investigation. The commands below cover the usual high-risk claims.

| Claim | Cheap verification | What a result means |
|---|---|---|
| "A secret or state file is committed" | `git ls-files` filtered by the pattern (for example `git ls-files '*.tfstate'`) and `git log --all --oneline -- <path>` | nothing tracked and no history: false alarm; record the residual gap (nothing would stop one being added) |
| "No check covers X" | search the lint, hook and CI configs for the rule name or the path; run the check against a scratch bad file | the check exists: change the row to `partial` or `enforced` with the mechanism |
| "The hook protects Y" | read the hook body; feed it the deny case by hand (pipe a sample tool-call JSON on stdin) | it does not deny: the row is `none` and the hook is an orphan or too narrow |
| "CI runs the tests" | read the workflow triggers (`on:`), job conditions and the required-check setting if known | pull-request-only trigger or an `if:` that skips the default branch: `partial` with that gap |
| "The rule is violated in N files" | one `git grep -c` or a count from the existing baseline | a number replaces the adjective; a zero turns a `none` row into a cheap enforce-now row |
| "Two sources contradict" | quote both with `file:line` | a real contradiction goes to wave D with an owner decision |
| "Code X is dead" | `git grep` for references, check registration in the settings or config that would load it | unreferenced and unregistered: orphan; referenced: not dead |

A claim that survives goes into the report with `verified: <command>`. A claim that fails goes into "Verified false alarms". A claim you cannot check cheaply goes into "Unverified" with the reason, and is not ranked in a wave.

## Worked rows

Ten rows from a typical service repository, written the way the report should read:

| # | Rule | Source | Status | Best enforcement | Effort | Risk |
|---|---|---|---|---|---|---|
| B1 | Never push unless the user asks | CLAUDE.md:12 | none | L2 agent-guard rule on the push verb with a typed grant from the last user message | S | M |
| B2 | Money is integer cents, parsed once at the boundary | CLAUDE.md:30 | partial: lint rule bans `parseFloat` on `*Cents` names, not other conversions | L1 closed parse function plus extend the lint rule to the other conversions | M | H |
| B3 | Public routes must be open at the gateway | docs/api.md:8 | none | L3 contract test comparing the route list with the gateway config, with an allowlist that only shrinks | M | H |
| B4 | Encryption keys come from the secret store only, no fallback | CLAUDE.md:51 | enforced: lint rule `no-secret-literal-fallback` (config line 40 of the lint config) | none needed | - | H |
| B5 | Every table has a tenant column with an index | rules/database.md:4 | partial: lint rule covers entities, not hand-written migrations | extend the rule scope or add a replay-and-diff CI job | M | H |
| B6 | Keep functions small and named by domain | CLAUDE.md:44 | prose-by-design: taste, no observable signature | L4 review lens; cheap partial: complexity lint threshold, frozen | - | L |
| B7 | Run the full suite before every commit | CONTRIBUTING.md:5 | none: a hook file exists but runs no command (orphan) | L2 wire the pre-commit hook to the ratchet and the related tests | S | M |
| C1 | Use design tokens for color and spacing | DESIGN.md:20 | partial: color enforced by stylelint, spacing not | extend the style rule to spacing, freeze legacy | M | L |
| C2 | Never store tokens in web storage | CLAUDE.md:77 | enforced: `no-token-in-web-storage`; NOT detected: key in a variable | add a probe test for the aliasing cases | S | H |
| P1 | Commit messages follow the conventional format | CONTRIBUTING.md:9 vs CLAUDE.md:3 | none: two sources disagree on the format | owner decision which wins, then a commit-message guard | S | L |

Note what each row does: names the mechanism or the gap, picks a level, and keeps risk and effort apart. B6 shows an honest `prose-by-design` with its cheap partial; P1 shows a contradiction that needs the owner before any check exists.

## Quality bar for a report

A reviewer should be able to answer these from the report alone:

1. How many rules exist, and how many fall into each status?
2. For any row, where do I open the source, and where do I open the mechanism?
3. Which three gaps are the most dangerous and cheapest to close?
4. What exists but does nothing (orphans)?
5. Which claims were verified, which were not?
6. Which decisions are waiting for the owner?
7. What could the audit not see?

If any of these needs a conversation to answer, the report is not finished.

## Re-auditing

Re-run the audit on one area per month (`trust-coverage` operating cadence). Diff against the previous report by row id: rows that moved to `enforced` are the proof of progress; new rows are corrections that arrived as prose; rows that stayed `none` for two cycles need a decision (do it, or declare `prose-by-design` with a reason, or retire the rule). Keep the previous report in the folder; do not overwrite history.

## Auditing the enforcement itself

The mechanisms deserve the same suspicion as the prose. For every mechanism you list, answer four questions and record them in the "exist today" section:

1. **Is it registered?** A hook script is enforcement only if a settings file or the git hooks path registers it. A lint rule is enforcement only if the config enables it at error level for the files in question. A CI job is enforcement only if it runs on the events that matter.
2. **Can it fail?** Feed it a known-bad input if that costs one command. A check that has never failed may match nothing.
3. **Can the agent edit it?** Hooks, settings, the rules file, the baseline, the config snapshot and the vendored kit must be unreachable for the agent they govern (a deny permission, a guard rule, a code-owner rule). If the agent can lift the check from inside a session, the row for every rule that depends on it is `partial` with that gap.
4. **What does it NOT match?** Write the blind spots. Guards that read shell text cannot see `eval`, `bash -c "..."`, variable indirection or a script that runs the tool inside; a name-pattern contract catches the common regression, not a field named differently.

Origin: in one repository every shell command and every edit was allowed, so every "never" was prose; and the hooks that did exist could be edited by the agent they governed, which meant the first thing to audit was whether the guard protected itself.

## Working with several auditors

- Hand every auditor the same id scheme, the same row schema and the same measuring output, so the synthesis can merge without translating.
- Tell auditors to stop after about 20 tool calls on one hypothesis and report what they know; an auditor that cannot find a mechanism after twenty calls has probably found a `none`.
- Ask for one file per auditor and a short reply. The orchestrator reads the files; chat summaries lose the `file:line` evidence.
- Cap concurrency at three or four. More auditors read the same sources again and multiply cost without adding rows.
- Run the synthesis step yourself, not in a worker: it is where contradictions between auditors surface and where verification happens.
- The author of a fix never audits it. The audit that approves a rollout is a separate pass from the work that built it.

## Output hygiene

- Reports are English, rows are short, sources are exact.
- Keep personal data and secret values out of reports: describe a plaintext secret by location and kind, never paste it.
- A report is committed with the plan so the next session starts from evidence, not from memory.
