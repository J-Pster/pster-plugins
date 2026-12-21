# dev-test-and-screenshot

Turn "I implemented X" into visual proof for any web or mobile project: exercise every distinct path introduced by a change in the running local app, capture real step screenshots, lint them before upload, and post or deliver a concise proof comment with images embedded.

## Included skill

- [`dev-test-and-screenshot`](skills/dev-test-and-screenshot/SKILL.md): Project-agnostic workflow for web (browser automation) and mobile (iOS Simulator / Android emulator), with deterministic screenshot linting (`check-shots.sh`), Linear signed-URL upload helper (`upload-attachment.sh`), and concise feature/bugfix comment templates.

## Scripts

- `skills/dev-test-and-screenshot/scripts/check-shots.sh <dir> [--max-mb N]`: Validates `<scope>-NN-slug.png` naming, rejects auth/login/account-switch filenames, verifies PNG magic bytes, checks size limits, and enforces gapless `01..N` numbering per scope.
- `skills/dev-test-and-screenshot/scripts/upload-attachment.sh size <file> | put <file> <prepare.json> [--apply]`: Prints exact byte size and uploads raw PNG bytes to a signed Linear upload URL with returned headers verbatim.

## Tests

```bash
node --test plugins/dev-test-and-screenshot/tests/scripts.test.mjs
```
