<!--
Pick the portable option OR your harness's glob frontmatter:
- Portable (all harnesses): save as `<subfolder>/AGENTS.md` (no frontmatter needed).
- Antigravity (`.agents/rules/<name>.md`):
    ---
    trigger: glob
    globs: src/billing/**/*.ts
    ---
- Claude Code (`.claude/rules/<name>.md`):
    ---
    paths:
      - "src/billing/**/*.ts"
    ---
- Cursor (`.cursor/rules/<name>.mdc`):
    ---
    description: Billing ledger invariants
    globs: src/billing/**/*.ts
    alwaysApply: false
    ---
- GitHub Copilot (`.github/instructions/<name>.instructions.md`):
    ---
    applyTo: "src/billing/**/*.ts"
    ---
-->

# Domain Invariants: <Domain Name>

## Rules
- Store money in integer minor units (cents), not floats, so rounding drift cannot occur.
- Wrap multi-table ledger writes in a single DB transaction; use the shared `withTransaction` helper instead of ad-hoc queries.

## Verification
- Run `pnpm test src/billing` after any edit in this directory.
