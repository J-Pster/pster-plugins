# Trust coverage report: {{DATE}}

Run from: {{WHERE_THE_REPORT_RAN}} (outside the governed repositories) | Command: `coverage.mjs --root {{ROOT}} --kit {{KIT_SOURCE}} --max-skew {{N}}` | Exit: {{EXIT_CODE}}

Integrity: {{ANCHORED_TO_SOURCE_OR_SELF_ATTESTED}} | Newest kit seen: {{NEWEST_VERSION}} | Skew SLA: {{SLA_TEXT}}

## Per repository

| Repo | Kit | Integrity | pre-commit | pre-push | commit-msg | CI Lint | Enabled rules | Frozen | Skew |
|---|---|---|---|---|---|---|---|---|---|
| {{REPO}} | {{VERSION}} | {{OK_TAMPERED_SELF_ATTESTED}} | {{WIRED}} | {{WIRED}} | {{WIRED}} | {{PRESENT_MISSING}} | {{COUNT}} | {{FROZEN_TOTAL}} | {{SKEW}} |

## Failures (exit 1)

{{COVERAGE_FAIL_LINES_FROM_STDERR_OR_NONE}}

## Trend (like for like, since {{SINCE}})

| Repo | Like-for-like start | End | Delta | Widening (new rules, frozen) | Unexplained growth |
|---|---|---|---|---|---|
| {{REPO}} | {{START}} | {{END}} | {{DELTA}} | {{NEW_RULES_AND_COUNTS_OR_NONE}} | {{NONE_OR_COMMIT}} |

Largest frozen buckets: {{TOP_RULES_WITH_COUNTS}}

## Known uncovered

| Repo or folder | Why not covered | Compensating control | Revisit on |
|---|---|---|---|
| {{NAME}} | {{NO_KIT_NOT_GIT_MIRROR_OTHER_HOST}} | {{CONTROL_OR_NONE}} | {{DATE}} |

Coverage only reports what it can see. This list is the part it cannot.

## Warnings

{{SKEW_UNCOVERED_AND_SELF_ATTESTED_WARNINGS_OR_NONE}}

## Actions

| Action | Owner | Due |
|---|---|---|
| {{ACTION}} | {{OWNER}} | {{DATE}} |
