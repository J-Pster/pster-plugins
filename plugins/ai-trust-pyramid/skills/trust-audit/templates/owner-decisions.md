# Owner decisions: {{PROJECT_NAME}}

Only the owner decides these. Auditors and headless agents list them with a recommendation and never act on them. Mark each entry decided in place (answer, date) so the plan can cite it.

| Id | Class | Question | Options | Recommendation | Default if no answer | Unblocks |
|---|---|---|---|---|---|---|
| D1 | {{SCHEMA_SECURITY_PRODUCT_DESTRUCTIVE_SECRET_CONTRADICTION_LEGACY}} | {{ONE_QUESTION}} | {{A_B_C}} | {{RECOMMENDED_OPTION_AND_WHY}} | {{SAFE_DEFAULT_OR_BLOCKED}} | {{ROW_IDS_AND_WAVES}} |

## Entry detail (one block per decision that needs more than a row)

### D1: {{TITLE}}

- **Context:** {{WHAT_THE_AUDIT_FOUND_WITH_FILE_LINE}}
- **Options:** {{OPTION_A_WITH_COST}}; {{OPTION_B_WITH_COST}}
- **Recommendation:** {{OPTION_AND_REASON}}
- **Risk of waiting:** {{WHAT_STAYS_UNPROTECTED}}
- **Answer:** {{PENDING_OR_ANSWER_AND_DATE}}

## Classes

- **schema:** any new table or column, enum value, constraint or index. Proposal only; the exact design is approved by the owner before anything is created.
- **security trade-off:** unauthenticated routes, kept shared keys, how strongly hooks and settings are protected.
- **visual or product choice:** token values, behavior two rules disagree on.
- **destructive or irreversible:** deleting data or a production resource, force operations.
- **secret handling:** rotating a leaked or plaintext secret, moving a secret store.
- **contradiction:** which of two conflicting rules wins, and whether the doc or the code changes.
- **legacy acceptance:** a rule left frozen on purpose, with the reason.
