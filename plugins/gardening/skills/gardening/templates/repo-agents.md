# AGENTS.md

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Dev | `pnpm dev` |
| Test | `pnpm test` |
| Typecheck | `pnpm typecheck` |
| Lint | `pnpm lint` |

## Boundaries

- **Always:** Run `pnpm typecheck` and targeted tests before claiming done; read existing patterns before adding new abstractions.
- **Ask first:** Schema migrations, auth/permission changes, new third-party dependencies, or infrastructure edits.
- **Never:** Commit secrets or weaken failing tests; use `.env.example` for placeholders and fix root causes instead.

## Non-Discoverable Invariants

- Replace this bullet with 3–8 concrete landmines an agent would guess wrong (exact quirks, ordering invariants, non-standard runners, or post-cutoff APIs).

## Scoped Documentation (Read on Trigger)

- Before editing database migrations or schema files, read `docs/database.md`.
- Before modifying authentication or authorization guards, read `docs/auth.md`.

## Verification & Escape Hatch

- **Verify before handoff:** Run the exact test and typecheck commands above for every touched package and report real output.
- **Escape hatch:** If blocked by missing env vars, failing external services, or contradictory requirements, stop immediately - do not fabricate mocks or bypass checks - and output `### Blockers`.
