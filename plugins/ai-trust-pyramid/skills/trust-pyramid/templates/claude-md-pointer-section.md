## Enforcement

Rules in this repo are enforced by checks, not by this file. This section is the short map; the full table is in `## Rule table`.

- **Gate:** `{{GATE_COMMAND}}` (lint ratchet, baseline in `{{BASELINE_FILE}}`). It runs in the pre-commit and pre-push hooks and in CI job `{{CI_JOB_NAME}}`. The baseline only shrinks: fix the root cause each error names. Never add a disable comment, an ignore entry or an excluded folder, and never edit the baseline or its snapshot by hand.
- **Agent guard:** `.trust-pyramid/agent-guard.rules.json` denies the "never" commands (its `message` fields say what to do instead). A grant comes only from the human's own typed message.
- **Verification:** `{{VERIFY_COMMAND}}` must exit 0 before you say a task is done. Contract, inventory and property tests live in `{{TEST_DIRS}}`.
- **Owner gates (you never decide these):** {{OWNER_GATE_LIST}}. Ask through the structured question flow; headless runs return the proposal and report "blocked: needs owner {{GATE_NAME}}".
- **When the human corrects you:** do not add a prose line. Turn the correction into a check at the highest level that works (type or architecture, then lint or boundary rule, then test), freeze legacy hits in the baseline, show the check failing on the real mistake, then add one row to `## Rule table`. Use the `codify-correction` skill.
- **Prose that remains** is judgment only: {{LIST_OF_JUDGMENT_AREAS}}. Each such rule says why no check can exist.
