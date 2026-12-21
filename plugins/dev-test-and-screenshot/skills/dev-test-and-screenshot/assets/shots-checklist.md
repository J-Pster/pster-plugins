# Screenshot checklist (dev-test-and-screenshot)

Contents: before, per shot, upload and delivery, mobile extras. Tick every line before posting or delivering the proof.

## Before the first shot
- [ ] Path inventory written: one row per distinct path (happy path, each branch, each validation or error path), each with its required role and workspace state.
- [ ] Local services are running and healthy, confirmed targeting local endpoints (never production).
- [ ] Signed in as the required test account. If a workspace/tenant is locked or paywalled, switched workspaces instead of mutating billing rows.
- [ ] First screenshot will be the starting state of the screen under test, never a login or switcher screen.

## Per shot
- [ ] Taken after a real action produced the state (no DOM edits or script injection to fake it).
- [ ] Saved with an explicit file path in the session scratch directory: `<scope>-<NN>-<short-slug>.png` (for example `eng123-02-form-error.png` or `checkout-01-cart.png`).
- [ ] Console and app logs checked after the path (no silent runtime exceptions) and, where the API result matters, network status noted (2xx mutation, expected 4xx).
- [ ] Contains no login page, SSO redirect, dev-login form, account/workspace switcher, or personal data that should not be shared. Delete immediately if it does.

## Upload and delivery
- [ ] `scripts/check-shots.sh <dir>` exits `0` (names, no auth screens in names, real PNGs, size, gapless numbering).
- [ ] Chat mode: included 1-line run summary (command/port or device + console check), numbered state headings, 1-2 concrete sentences per state with real UI labels, and inline `![title](/abs/path/to/shot.png)` images.
- [ ] Tracker mode (Linear): uploaded one file at a time (exact byte size, `prepare_attachment_upload`, immediate PUT with returned headers verbatim, `create_attachment_from_upload`; never batch).
- [ ] Tracker mode: every `SCREENSHOT:<file>` placeholder replaced by a resolved URL; comment is concise English (`<= 160` words features, `<= 140` words bugs), no code/file names, passes available prose/comment linters, and updates any earlier proof comment by `id`.
- [ ] Device and local environment stated clearly.

## Mobile extras
- [ ] Waited for navigation transitions and loaders to settle before each shot (retake any dimmed or mid-animation shot).
- [ ] Never triggered real emails/SMS or browsed personal galleries/files on a physical device.
- [ ] Paths requiring native/third-party modules unavailable in the local runtime (OAuth, push, biometrics) listed under `**Not tested locally:**`.
