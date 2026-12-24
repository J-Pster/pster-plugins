---
name: test-evidence
description: Gather deterministic test-audit evidence via smell scans, flake detection, coverage, StrykerJS mutation, and kill matrices.
disable-model-invocation: true
user-invocable: false
---

# Test evidence

> **Paths:** commands below start from this skill's own folder, written as `${CLAUDE_SKILL_DIR}`. Claude Code fills
> it in. In another agent, replace it with the folder this SKILL.md was loaded from.

This skill measures. It never decides a verdict (that is `test-verdict`) and never edits a test. Every script is
first-party, dependency-free Node (>= 20) that reads the target repo; AST scripts load `typescript` from the target
repo's own `node_modules` (or `--ts <path>`).

## Scripts

| Script | Answers | Exit codes |
|---|---|---|
| `scripts/inventory-reconcile.mjs --repo <r> --listed <runner listing>...` | Which tracked specs does no runner ever execute? | 0 report, 2 no parsable listing |
| `scripts/smell-scan.mjs --repo <r> [--paths <dir>] [--src-dir src] [--tests] --out <f>` | Which tests cannot fail by construction or check little; guard-override ratio; test branches in production code | 0 report, 2 nothing examined, 3 no typescript |
| `scripts/kill-matrix.mjs <mutation.json> [--markdown]` | Per test: covers, kills, unique kills, essential in the subsumption-reduced cover; survivors by line; vacuous files; bail detection | 0 |
| `scripts/mutant-replay-diff.mjs --before a.json --after b.json` | Did a change lose any killed mutant? | 0 ok, 1 regression, 3 reports do not match |
| `scripts/git-cochange.mjs --repo <r> [--paths <dir>] [--since 2.years]` | Churn, same-commit co-change with the subject file, snapshot churn, bug-fix-linked commits | 0 |

Outputs are JSON. Write them to an audit folder outside the repo (or gitignored). Never commit them; no report `.md`
files in the repos.

## Workflow per module

1. **Inventory** (once per repo): runner listings for every config, then `inventory-reconcile.mjs`. Commands per stack:
   `references/commands.md`.
2. **Static scan**: `smell-scan.mjs`. Every hit is a hypothesis with file:line. Report the denominator.
3. **Flake**: 5 runs plus 3 random seeds on the module. Different outcomes on the same SHA = flaky. Classify
   order-dependent (fails only when reordered) vs not.
4. **Coverage per spec**: builds the test-to-code map and shows holes. Never used to rank tests.
5. **Mutation**: smoke, pilot, module run, as in `references/stryker.md`, with `coverageAnalysis: "perTest"` and
   `disableBail: true` (with bail, `killedBy` holds one test and every killer looks unique; `kill-matrix.mjs` warns).
6. **Kill matrix**: `kill-matrix.mjs`. Buckets are candidates, never deletion licences:
   - `unique-killer`: sole killer of at least one mutant. Keep.
   - `essential`: needed in the subsumption-aware minimal cover. Keep.
   - `redundant-killer`: every kill is shared and it is outside the cover. MERGE candidate, needs the replay gate.
   - `covering-no-kill`: runs mutated code and kills nothing. Strengthen candidate (missing or weak assertions, or the
     subject is mocked).
   - `not-covering`: says nothing about quality; first check the `mutate` scope.
7. **History**: `git-cochange.mjs`. High co-change ratio plus churn suggests a change-detector test (confirm with the
   refactor probe in `test-verdict`). Any bug-fix-linked commit puts the test in BUG_REGRESSION_KEEP.

## What zero kills does NOT mean

Mutation cannot reach: DB constraint and migration behavior, DTO and class-validator rules, guard and decorator wiring
(static mutants, dropped by `ignoreStatic: true`), e2e journeys, cross-repo contracts, IAM/WAF/config, anything outside
`mutate`. For those use a hand-written fault (security mutants in `references/stryker.md`) or the probes in
`test-verdict`. Zero kills there is not evidence of a useless test.

## Safety

- Stryker copies the repo into `.stryker-tmp` and runs mutated code: exclude `.env*` in `ignorePatterns`, run with no
  AWS credentials in the environment, against a throwaway local database, and never through integration or e2e configs
  that reach shared services. A mutant run never executes migrations (RULE 0).
- Hand-applied mutants only in the task workspace with a clean tree, restored by a recorded path list
  (`git diff --exit-code` afterwards). Never in a main checkout: other sessions edit the same files.
- Adding Stryker or ESLint plugins needs the owner's yes (exact packages and pinned version). Never upgrade the repo's
  tooling (ESLint, Jest, Node) to make an audit tool run.
- Capture each long run once (`--out`, `tee`) and triage from the copy; never rerun just to read output again.
