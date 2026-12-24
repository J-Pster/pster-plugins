# Trust pyramid plan: {{PROJECT_NAME}}

Status: {{DRAFT_OR_APPROVED}} by {{OWNER}} on {{DATE}}. Ledger: `.trust-pyramid/ledger.md`. Verify command: `{{VERIFY_COMMAND}}`.
Repos in scope: {{REPO_LIST}}. Known uncovered (on purpose): {{UNCOVERED_LIST_OR_NONE}}.
Rules: measure before you write a step; one step is one reviewable unit; "done" means merged to `{{DEFAULT_BRANCH}}`; heavy suites run serially and alone; a failing verification is a blocker, not a note; headless agents return proposals for owner gates.

## Parent: make {{PROJECT_NAME}} trustworthy for AI agents

One sub-step per phase below. A step "N.x" extends step N to another repo or closes a hole the review of step N found. Continuous steps say "stays open by design". Optional steps carry an explicit trigger.

### Phase 0 Orient
- Entry: repo access, clean tree or isolated workspace.
- Steps: run `detect-stack.mjs --json`; agree one verify command; name the owner for gates; start the known-uncovered list.
- Exit: JSON saved; `{{VERIFY_COMMAND}}` exits 0.
- Evidence: JSON path, verify exit code. Owner gate: confirm scope (repos, languages).

### Phase 1 Audit
- Entry: phase 0 done. Steps: `trust-audit` over every prose source; waves A to D; owner decisions listed apart.
- Exit: a status for every rule, every row has a source line, high-risk claims spot-verified.
- Evidence: report path and counts. Owner gate: owner reviews the decision list.

### Phase 2 Plan
- Entry: audit done. Steps: write this file from the audit, one step per phase, Context measured, Done-when falsifiable; create the ledger.
- Exit: owner approves order and scope. Evidence: plan path, step count.

### Phase 3 Gate (one lane per repo; start with {{FIRST_REPO}})
- Entry: plan approved, adapter chosen ({{ADAPTER}}), linter version pinned.
- Steps: install the kit (`ratchet-gate`), freeze enabled rules, wire hooks and check `git config core.hooksPath`, add CI job `{{CI_JOB_NAME}}` (full history, also on push to `{{DEFAULT_BRANCH}}`), run `prove-gate`.
- Exit: every proof green. Evidence: proof table, CI run link, `debt:` line. Owner gate: who owns baseline protection (CODEOWNERS).

### Phase 4 Guard the agent
- Entry: gate in place, never-rules listed.
- Steps: `agent-guard` rules with deny, near-miss and grant tests; protect hooks, settings, rules file, baseline, snapshot and vendored kit in three layers; document residual holes.
- Exit: guard suite and spawn test green. Evidence: test output, protected paths. Owner gate: hook protection and grant phrases.

### Phase 5 Share and cover
- Entry: gate proven once. Steps: vendor the same kit version into each repo ({{OTHER_REPOS}}); run `trust-coverage`; write the skew policy.
- Exit: coverage exits 0, uncovered list explicit. Evidence: coverage JSON. Owner gate: skew SLA.

### Phase 6 Convert (one sub-step per wave)
- Waves: A guardrails, B security and data, C UI and product, D contradictions.
- Steps: `codify-correction` per rule with proof, legacy frozen, prose replaced by a pointer.
- Exit: per wave, rule-proof output and commit. Owner gate: schema, security and visual conflicts.

### Phase 7 Close holes
- Steps: suppression pseudo-rules on, config snapshot committed, guard-baseline in CI, vendored hash verified, one test per hole.
- Exit: extra proofs green. Owner gate: none.

### Phase 8 Verify
- Steps: contract or inventory for the riskiest boundary; property tests for money or state math (run counts scaled for CI); seed matrix for order-dependent suites; runtime verification or a feature map; formal methods deferred with a trigger ({{FORMAL_TRIGGER_OR_NONE}}).
- Exit: runs with seeds and counts, one negative-control failure shown. Owner gate: owner picks the risk areas.

### Phase 9 Shrink prose
- Steps: replace rules with pointers, resolve contradictions, delete duplicates, add `## Rule table`.
- Exit: instruction files under about 200 lines, `rule-table-check` passes. Owner gate: owner-owned rule files get before and after shown first.

### Phase 10 Burn down and operate (stays open by design)
- Steps: `ratchet-burndown` slices by churn times safe-fix share; weekly `trust-coverage`; `codify-correction` on every correction; monthly false-positive review.
- Evidence: per-slice comment with rules and counts before and after. Owner gate: rules left frozen on purpose are listed for the owner.

## Per-repo lanes

| Repo | Adapter | Hook mechanism | Phase 3 | Phase 5 | Notes |
|---|---|---|---|---|---|
| {{REPO}} | {{ADAPTER}} | {{MECHANISM}} | {{STATUS}} | {{STATUS}} | {{NOTES}} |
