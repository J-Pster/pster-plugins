# {{STEP_ID}} {{STEP_TITLE}}

Parent: {{PARENT_ISSUE}}   Phase: {{PHASE_NUMBER}} {{PHASE_NAME}}   Repo: {{REPO}}   Owner gate: {{OWNER_GATE_OR_NONE}}

## Context

Measured facts only, each with its probe. Run the probe before writing the task.

- {{FACT_1}} (probe: `{{PROBE_COMMAND_1}}`, result: {{COUNT_1}}, at `{{FILE_OR_DIR}}`)
- {{FACT_2}} (probe: `{{PROBE_COMMAND_2}}`, result: {{COUNT_2}})
- What already exists and was checked: {{EXISTING_MECHANISM_OR_NONE}} (read at `{{CONFIG_PATH}}:{{LINE}}`)

## Task

- {{TASK_BULLET_1}}
- {{TASK_BULLET_2}}
- Out of scope: {{OUT_OF_SCOPE}}

## Done when

Every line is falsifiable: someone else can run it and see pass or fail.

- A deliberate violation in a scratch file fails `{{GATE_COMMAND}}` with rule `{{RULE_ID}}` and the message "{{FIX_MESSAGE}}"; the scratch file is deleted afterwards.
- The baseline equals the measured count ({{COUNT}}) and a hand edit that raises it fails `{{GUARD_COMMAND}}`.
- `{{VERIFY_COMMAND}}` exits 0 on a clean checkout.
- Evidence (command, result, commit hash) is pasted into `.trust-pyramid/ledger.md`.
- Not run, and why: {{NOT_RUN_OR_NONE}}
