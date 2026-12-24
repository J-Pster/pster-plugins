# Burn-down ledger

The orchestrator keeps this file current so another agent can resume after a stop. One row per slice. Update the row
BEFORE starting the next step, not after.

- Repo: `{{REPO}}`
- Workspace: `{{WORKSPACE_PATH}}`
- Kit config: `{{CONFIG}}`
- Started: {{DATE}}
- Baseline total at start (like-for-like rules only): {{TOTAL_START}}

| # | Slice path | Owner (worker) | Status | Before | After | Commit | Next action |
|---|---|---|---|---|---|---|---|
| 1 | {{PATH}} | {{WORKER}} | todo / auto-done / sweeping / verifying / reviewed / done | {{B}} | {{A}} | {{SHA}} | {{NEXT}} |

Status meanings: `todo` not started; `auto-done` the transaction ran and committed to the tree; `sweeping` hand work in
progress; `verifying` the verification chain is running; `reviewed` the separate reviewer has no open finding; `done`
`update` ran and the slice comment is posted.

## Frozen on purpose

| Rule | Hits | Reason | Suggested next step |
|---|---|---|---|

## Notes for the next agent

- Last command run and its exit code:
- Anything that was rolled back and why:
- Open questions for the owner:
