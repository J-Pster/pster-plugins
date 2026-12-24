---
name: {{PROJECT_SLUG}}-verify
description: Verify a change in the real {{PROJECT_NAME}} app by driving it with the same tools a human uses (browser DevTools protocol or an emulator), reading the feature map to know what to exercise, and returning artifacts to review (screenshots, a recording, a state chart) instead of a diff. Use after changing a screen, a flow or an API that a screen calls, e.g. "verifica isso no app", "prove it works end to end", "test this flow in the browser".
---

# Verify a change in {{PROJECT_NAME}}

This is a per-project skeleton for runtime verification. Fill the `{{...}}` parts once, commit it under
`.claude/skills/{{PROJECT_SLUG}}-verify/`, and keep the driver and the feature map current (the feature-map check
fails when they drift).

## 0. Preconditions

- Services needed: {{SERVICES_NEEDED}} (start them through {{SERVICE_START_COMMAND}}; never start them by hand twice).
- Account to sign in as: {{SIGN_IN_METHOD}} (a test account or a local sign-in shortcut; never real credentials).
- The feature map lives at `{{FEATURE_MAP_PATH}}` and lists every screen with `userTypes`, `routes` and `coveredBy`.

## 1. Pick what to exercise

1. `{{FEATURE_MAP_FIND_COMMAND}} <name>` resolves a feature name to its routes (use it instead of guessing URLs).
2. Exercise every feature whose `routes` the diff touches, for every user type in its `userTypes`.
3. Exercise the failure path too: a rejected input, an expired session, an empty list.

## 2. Drive the app

Use the driver CLI so every run is the same:

```
{{DRIVER_COMMAND}} open <route> --as <userType>
{{DRIVER_COMMAND}} click "<accessible name>"
{{DRIVER_COMMAND}} fill "<label>" "<value>"
{{DRIVER_COMMAND}} expect text "<text>"
{{DRIVER_COMMAND}} shot <name>
```

Rules: select by accessible name or role, never by CSS class; wait on a condition, never on a fixed sleep; one
scenario per run; start every scenario from a known seed ({{SEED_COMMAND}}).

## 3. Read the runtime, not only the screen

Collect the console errors, failed network requests and server log lines for the run
({{CONSOLE_COMMAND}}, {{NETWORK_COMMAND}}, {{SERVER_LOG_COMMAND}}). A green screen with a console error is a failure.

## 4. Return artifacts to review

Return, per scenario: a screenshot of the feature itself (not the sign-in), a short recording or state chart when
the flow has more than three steps, the console and network summary, and a pass or fail line per `userType`. State what
was NOT exercised and why.

## 5. Check the computed values the design depends on

For UI changes, read the computed styles in the browser (for example the border radius and the design tokens in use)
and compare them with `{{DESIGN_DOC_PATH}}`; a screenshot alone does not prove the tokens.

## Honest limits

- This checks the flows listed above, not every state of the app.
- {{KNOWN_UNCOVERED_AREAS}}
