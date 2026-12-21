---
name: dev-test-and-screenshot
description: Test a local web or mobile feature, capture real step screenshots, and show visual proof inline in chat or on Linear/GitHub/Jira.
---

# Test and screenshot

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md`. On harnesses that do not expand `${CLAUDE_SKILL_DIR}`, resolve paths relative to this `SKILL.md` directory (`scripts/`, `assets/`).

Turns "I implemented X" into visual proof for any web, desktop-web, or mobile project: every distinct state and path exercised in the running local app, a real screenshot per state, and either an inline visual walkthrough right in chat or a concise proof comment posted to Linear, GitHub, or Jira.

## Delivery modes

Pick the mode that matches the request:

- **Chat walkthrough (default when no ticket/PR is named, or the user asks "test and show me"):** Reply directly in chat (matching the user's language) with a 1-line run summary (command/port or device, console check), numbered sections per real state, 1-2 concise lines naming real UI labels, and each screenshot embedded inline as `![<title>](/absolute/path/to/<scope>-01-<slug>.png)`.
- **Tracker comment (when a Linear, GitHub, or Jira issue/PR is named, or the user asks to post proof):** Draft a concise English comment from `assets/proof-comment.md` (or `assets/proof-comment-bugfix.md`), upload each PNG, replace every `SCREENSHOT:<file>` placeholder with the uploaded URL, and post or update the comment.

## Optional integrations

Use project-specific tools when present; otherwise use standard local equivalents:

- **Service startup:** Use the project's service manager (such as `local-service-platform` / `svc.mjs` or `dev-services` with `--wait`) when available; otherwise run the repo's documented dev command (e.g. `pnpm dev`, `vp run dev`, `npm run dev`) and wait until healthy.
- **Local auth:** Use the project's dev-login helper (such as `dev-login-as`) or seeded local test accounts.
- **Web driver:** Use the active browser automation tool (shared preview browser, Chrome DevTools MCP, or Playwright) to act, screenshot to disk, inspect network requests, and check console errors.
- **Mobile driver:** Use the active simulator/emulator driver (`device_open` / `agent-device`, `mdev.mjs`, or platform CLI) and correlate with app/backend logs.
- **Prose & tracker helpers:** When `write-like-human`, `writing-rules`, or `linear-comment-task` are installed, apply their comment-quality rules and lint script before posting to a tracker.

## When to use

After implementing and locally verifying a visual feature, UI change, or bug fix, when the user wants to see it working or attach visual proof. **Not for** pure backend/CLI changes with no UI surface. **Not a substitute for staging or production QA**: it proves local behavior only, and the output must state the local environment.

## Workflow

1. **Resolve scope and build a path inventory.** Identify the target scope (`<scope>`, e.g. `eng123`, `pr42`, `collab`). If posting to a tracker, fetch the issue/PR and existing comments first. List every distinct state, branch, modal, and validation/error path introduced by the change. That inventory is the shot list: one or more screenshots per distinct state, not per click.
2. **Bring the local environment up.** Start the app and any required backend/worker/DB services through the project's service manager or dev scripts, and confirm they are healthy and targeting local services (never production).
3. **Authenticate for each needed role.** Identify every role, permission, or tenant/workspace state required by the inventory.
   - Prefer realistic seeded or existing local test accounts over fabricated state when permissions or data matter.
   - If a workspace/tenant is locked or paywalled, switch to another test workspace instead of mutating billing/plan rows.
   - Multi-role flows (creator plus viewer/approver) can switch accounts between paths, following the no-auth-screenshot rule below.
4. **Drive every path and capture real screenshots.** For each state and path, including error/validation states and confirmation dialogs:
   1. Perform the real user actions in the running app (navigate, click/tap, fill forms, submit).
   2. After each meaningful state change, save a PNG to an explicit `filePath` in a session scratch directory named `<scope>-<NN>-<short-slug>.png` (e.g. `collab-01-connected-server.png`, `eng123-02-validation-error.png`). **A screenshot without a saved file path cannot be validated, embedded, or uploaded.**
   3. **Never screenshot login pages, dev-login forms, SSO redirects, or account/org switchers.** Sign in silently and start capturing from the actual screen under test. Delete any auth screen or accidental PII capture before showing or uploading.
   4. Inspect network requests where the API result matters (2xx mutation, expected 4xx validation) and check console/app logs after each path: a silent runtime exception invalidates a "works" claim even when the UI looks fine.
   5. **Never stage or fake a screenshot** (no DOM edits or script injection to simulate a state). Every shot must come from a real action.
5. **Mobile lane** (iOS Simulator or Android emulator): all rules above apply, plus:
   - Wait for navigation animations and loaders to settle before capturing; retake any dimmed or mid-transition shot.
   - State the exact device and runtime (e.g. `iOS Simulator (iPhone 16), local backend` or `Android emulator (Expo Go), local backend`). Note any native/third-party capability (push notifications, OAuth, biometrics, custom native modules) that cannot run locally instead of skipping quietly.
   - On physical devices or shared sandboxes, never trigger real emails/SMS, avoid browsing personal galleries/files, and delete any screenshot containing personal data immediately.
6. **Lint the screenshot folder.** Run:
   ```bash
   "${CLAUDE_SKILL_DIR}/scripts/check-shots.sh" <screenshots-dir>
   ```
   Fix every reported problem (naming, auth-screen names, invalid PNG, size limit, numbering gaps) until it exits `0`. Visually inspect each PNG for accidental auth screens or PII.
7. **Deliver the visual proof.**
   - **Chat walkthrough:** Write a 1-line summary of the local run (`command`, port or device, console/network status), then one numbered section per state:
     ```markdown
     ### 1. Connected to remote server
     Focused view on the connected server: no offline banner or mode tabs, only **Connected Server**, **Identity** (`Backup Key`), and **Team & Invites**.

     ![Connected server settings](/absolute/path/to/collab-01-connected-server.png)
     ```
     Match the user's conversation language. Keep each section to 1-2 concrete sentences naming real UI labels and let the screenshots carry the proof.
   - **Linear comment:** Draft from `${CLAUDE_SKILL_DIR}/assets/proof-comment.md` (or `assets/proof-comment-bugfix.md`), keep English prose concise (`<= 160` words features, `<= 140` words bugs), run available prose/comment linters, and upload **one file at a time** (signed URLs expire in 60 seconds; never batch):
     1. Exact byte size: `"${CLAUDE_SKILL_DIR}/scripts/upload-attachment.sh" size <file>`
     2. Call Linear `prepare_attachment_upload` with `{issue, filename, contentType: "image/png", size}` and save its JSON response to a temp file.
     3. PUT raw bytes immediately: `"${CLAUDE_SKILL_DIR}/scripts/upload-attachment.sh" put <file> <prepare.json> --apply` (on HTTP 403, request a fresh signed URL rather than retrying).
     4. Call Linear `create_attachment_from_upload` with `{issue, assetUrl, title}`.
     5. Replace `SCREENSHOT:<filename>` with `![<title>](<assetUrl>)`, then call `save_comment` (updating an earlier proof comment by `id` if one exists).
   - **GitHub / Jira / other tracker:** Draft from the same templates, upload/attach each PNG via the tracker's attachment workflow, replace every `SCREENSHOT:<filename>` with the uploaded URL, and post or update the comment. If the tracker API has no programmatic image upload, deliver the inline chat walkthrough plus the verified PNG folder path so the user can drag-and-drop them directly.

## Resources

- `scripts/check-shots.sh <dir> [--max-mb N]`: Read-only pre-upload linter for `<scope>-NN-slug.png` names, auth-screen exclusions, PNG magic bytes, size, and gapless `01..N` numbering. Exit `0` = clean, `3` = fix first.
- `scripts/upload-attachment.sh size <file> | put <file> <prepare.json> [--apply]`: Byte-size helper and Linear signed-URL PUT uploader (dry-run by default; `--apply` sends).
- `assets/proof-comment.md`: Feature proof comment template with `SCREENSHOT:<file>` placeholders.
- `assets/proof-comment-bugfix.md`: Bug-fix template with before/after proof slots.
- `assets/shots-checklist.md`: Pre-flight, per-shot, delivery, and mobile verification checklist.

## Rules

- No login, SSO, dev-login, or account/org-switcher screenshots, ever.
- Never fabricate or DOM-stage a screenshot; every shot must result from a real local action.
- Every referenced screenshot must exist on disk (chat mode, absolute path) or resolve to a real uploaded URL (tracker mode, zero leftover `SCREENSHOT:` placeholders).
- State the exact local environment/device and console check result, and note any locally untestable paths explicitly.
- Keep prose short and concrete: real UI labels, no filler, let the screenshots carry the proof.
