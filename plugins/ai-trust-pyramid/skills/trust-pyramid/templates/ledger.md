# Trust pyramid ledger: {{PROJECT_NAME}}

Plan: `.trust-pyramid/plan.md`. Verify command: `{{VERIFY_COMMAND}}`. Owner for gates: {{OWNER}}.
"Done" means merged to `{{DEFAULT_BRANCH}}`, not "committed, push pending". Another session must be able to resume from this file alone.

| Step | Issue | Repo | Status | Commit | Evidence |
|---|---|---|---|---|---|
| 0 Orient | {{ISSUE_0}} | {{REPO}} | {{todo, doing, blocked, merged}} | {{SHA_OR_DASH}} | `detect-stack.mjs --json` saved at {{PATH}}; `{{VERIFY_COMMAND}}` exit 0 |
| 1 Audit | {{ISSUE_1}} | {{REPO}} | {{STATUS}} | {{SHA_OR_DASH}} | audit report at `.trust-pyramid/audit/`; {{N}} rules, {{N}} owner decisions |
| 2 Plan | {{ISSUE_2}} | {{REPO}} | {{STATUS}} | {{SHA_OR_DASH}} | plan approved by {{OWNER}} on {{DATE}} |
| 3 Gate | {{ISSUE_3}} | {{REPO}} | {{STATUS}} | {{SHA_OR_DASH}} | `prove-gate` table green; CI run {{LINK}}; `debt:` line |

## Known uncovered

Repos or areas with no gate yet, listed on purpose so the gap is visible.

- {{UNCOVERED_REPO_OR_NONE}}: {{REASON_AND_PLAN}}

## Frozen on purpose

Rules left frozen with a reason, for the owner to review.

- {{RULE_ID}} ({{COUNT}} hits): {{REASON}}

## Open owner decisions

- {{DECISION}}: {{WHO_DECIDES}}, asked on {{DATE}}
