---
name: code-comments
description: Deterministic code-comment hygiene and AI-slop cleanup backed by a zero-dependency Node CLI, closed-universe set difference (Gap = UnresolvedRemove \ Allowlist \ Baseline = 0), SHA-256 AST/token semantic-equivalence proof, B1-B10 vs G1-G8 taxonomy, and bounded parallel worker adjudication on sharded AMBIGUOUS_RESIDUAL packets. Strictly bans whole-repo LLM prose reading to hunt bad comments. Use whenever asked to clean up comments, remove AI comment slop, audit or review code comments, delete commented-out code, enforce a comment ratchet gate in CI, or decide whether to keep or delete a comment ("clean up comments", "remove AI slop comments", "comment hygiene", "comment audit", "limpa os comentários", "remove comentários inúteis", "remove código comentado", "revisa os comentários", "auditoria de comentários", "higiene de comentários").
---

# Code Comments Hygiene

**Paths:** `${CLAUDE_SKILL_DIR}` is the directory containing this `SKILL.md` file.

## The Closed-Universe Equation

Every comment in a repository belongs to one closed, reproducible partition computed by script:

```text
AllComments = KEEP_DETERMINISTIC U REMOVE_DETERMINISTIC U AMBIGUOUS_RESIDUAL
Gap         = UnresolvedRemove \ Allowlist(with evidence) \ Baseline = 0
```

Done means:
1. **`Gap = 0`** verified by `comment-hygiene.mjs check --fail-on-gap`.
2. **Zero semantic change** verified by SHA-256 structural AST/token equivalence (`fix --write` and `verify-diff --git-diff`).
3. **Zero blind deletion of load-bearing comments** (Chesterton's Fence warnings, invariants, tool directives, legal headers, and external references stay intact).

## Hard Rule: Never Prose-Read Whole Repos to Hunt Bad Comments

**PROHIBITED:** Never scan a codebase for bad comments by reading source files with an LLM (or spawning exploration agents to "look through the repo for noisy comments").

Why this is banned:
1. **Stochastic blind spots:** Prose reading misses subtle commented-out code, stale comments, and redundant JSDoc across large trees.
2. **Wastes context and money:** A deterministic lexer extracts and classifies 100% of comments in milliseconds.
3. **Chesterton's Fence hazard:** Ad-hoc LLM cleanups routinely delete load-bearing "why" or ordering-invariant comments while leaving subtle contradictions intact.
4. **Non-reproducible:** Five prose passes yield five different diffs instead of one auditable inventory.

**The rule:** Always extract and classify deterministically first. Dispatch bounded worker agents ONLY on `shard`ed `AMBIGUOUS_RESIDUAL` JSON packets, and apply edits ONLY through `fix --write` with SHA-256 equivalence proof.

## Why Comment Hygiene Matters in the AI Era

Bad comments are not merely aesthetic clutter; empirical benchmarks show they actively degrade AI coding agents:
- **Reasoning collapse (*CodeCrash*, Lam et al., NeurIPS 2025, `arXiv:2504.14119`):** Misleading or contradictory comments trigger double-digit accuracy drops in LLMs and reasoning models.
- **Reviewer bias (*Don't Judge Code by Its Cover*, `arXiv:2505.16222`):** Stale comments cause Misleading Task Bias in AI code reviewers.
- **Context dilution (*Lost in the Middle*, `arXiv:2307.03172`; Chroma *Context Rot*):** Verbose narration and step-by-step slop dilute attention across multi-step planning.
- **Prompt/context injection (*Hidden in the Comments*, `arXiv:2610.05139`):** Unaudited comments act as an untrusted steering surface for code LLMs.
- **Chesterton's Fence Paradox (the inverse risk):** Deleting valid "why" or invariant comments causes future autonomous agents to "simplify" away load-bearing guards, lock orders, or external workarounds.

Full research synthesis, classic foundations (Ousterhout, Antirez, Google TS Style Guide, Fowler, Spertus, Steidl et al.), and gray-zone rules live in `${CLAUDE_SKILL_DIR}/references/taxonomy.md`.

## Quick Reference: BAD (B1-B10) vs GOOD (G1-G8)

### BAD Comments (Delete or Fix)

| Code | Category | Typical Pattern | Action |
|---|---|---|---|
| **B1** | Line/Block Narration ("what") | `// increment counter` above `counter++` | Remove |
| **B2** | Numbered Step Narration | `// Step 1: validate input` ... `// Step 2: save` | Remove |
| **B3** | Type/Signature Restatement | `@param {string} id - the id` on typed TS signature | Remove |
| **B4** | Edit-Turn / Changelog Meta | `// Added per PR review`, `// Updated for BID-123` | Remove |
| **B5** | Hallucinated / Defensive AI Meta | `// Ensure we cleanly handle edge cases properly` | Remove |
| **B6** | Commented-Out / Dead Code | Disabled statements, old imports, dead JSX/SQL blocks | Remove |
| **B7** | Decorative Banners & Obvious Headers | `// ====== Helpers ======`, `} // end if` | Remove |
| **B8** | Empty / Placeholder / Boilerplate Docs | `//`, `/** */`, empty JSDoc stubs | Remove |
| **B9** | Stale / Contradictory Comments | Comment claims behavior code no longer performs (**highest AI severity**) | Fix or Remove (escalate if intent unclear) |
| **B10** | Untracked / Contextless Debt Markers | `// TODO: fix later`, `// HACK` with no ticket or condition | Remove or convert to G8 with owner |

### GOOD Comments (Preserve)

| Code | Category | What It Carries |
|---|---|---|
| **G1** | WHY / Rationale & Trade-offs | Design choice and rejected alternatives not visible in code |
| **G2** | Chesterton's Fence / Warnings & Footguns | Non-obvious failure modes, race conditions, "do not simplify" guards |
| **G3** | Invariants & Sync Contracts | Pre/post-conditions, ordering constraints, "keep in sync with X" |
| **G4** | Workarounds & External Constraints | Upstream bug URLs, RFCs, CVEs, browser/vendor/OS quirks |
| **G5** | Opaque Logic & Domain Formulas | Regex breakdowns, bitwise masks, units, financial/domain math |
| **G6** | High-Signal Public API Contracts | TSDoc for behavior, throws, idempotency, side effects (no type restatement) |
| **G7** | Machine-Actionable Directives & Legal | Lint/compiler/coverage pragmas, SPDX/copyright headers, shebangs, SQL hints |
| **G8** | Structured Actionable Debt | `TODO(TICKET-123): remove after migration X finishes` |

### The 4 Decision Tests (for `AMBIGUOUS_RESIDUAL`)

Run these four tests in order on every ambiguous comment before deciding `KEEP`, `REMOVE`, or `ESCALATE`:
1. **Delete & Re-Read Test:** If you delete the comment and read the code fresh, do you lose any fact that cannot be inferred from the code and types? If no, remove.
2. **Chesterton's Fence Test:** Could an autonomous AI agent refactor or "simplify" this code in a dangerous way without this comment? If yes, keep.
3. **Code-Substitution Test (Fowler deodorant check):** Is the comment compensating for a bad name or unextracted helper? Note it as a refactor opportunity; do not delete a real invariant until the code expresses it.
4. **Drift-Liability Test:** Verify every factual claim against live code. A false or outdated claim is **B9** (highest priority to fix or delete).

## Deterministic CLI Contract

The zero-dependency Node 22+ CLI lives at `${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs`. It is symlink-safe, supports TS/TSX/JS/JSX/CSS/SCSS/HTML/Python/Bash/HCL/SQL, and automatically loads the target repo's `typescript` compiler when available.

```bash
# 1. Extract and classify all comments into KEEP_DETERMINISTIC / REMOVE_DETERMINISTIC / AMBIGUOUS_RESIDUAL
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" scan \
  --root <dir> [--include <glob>] [--exclude <glob>] [--ts <path>] \
  [--out <file>] [--min-count <n>] [--canary <id>] [--json]

# 2. Enforce closed-universe gate (Gap = UnresolvedRemove \ Allowlist \ Baseline = 0)
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" check \
  --root <dir> [--allowlist <file>] [--baseline <file>] [--ts <path>] \
  [--min-count <n>] [--canary <id>] [--fail-on-gap] [--json]

# 3. Apply deterministic removals + adjudicated worker decisions (defaults to --dry-run;
#    runs SHA-256 AST/token semantic-equivalence proof before writing any file)
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" fix \
  --root <dir> [--decisions <file>] [--allowlist <file>] [--ts <path>] \
  [--dry-run | --write] [--json]

# 4. Prove zero semantic change across a git diff or before/after file pair
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" verify-diff \
  --root <dir> --git-diff [--ts <path>] [--json]
# or:
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" verify-diff \
  --before <path> --after <path> [--ts <path>] [--json]

# 5. Shard AMBIGUOUS_RESIDUAL items into bounded JSON packets for parallel workers
node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" shard \
  --input <scan.json> --out-dir <dir> [--chunk-size <n>]
```

Full Tier 1 KEEP patterns, Tier 2 `R1`-`R8` rules, lexer traps, token-merging guards, and SHA-256 proof internals live in `${CLAUDE_SKILL_DIR}/references/deterministic-rules.md`.

## End-to-End Cleanup Workflow

Follow this exact sequence for any comment cleanup or audit:

1. **Deterministic scan first (read-only):**
   Run `scan --root <dir> --out <scratch/scan.json> --json`. Inspect the counts for `KEEP_DETERMINISTIC`, `REMOVE_DETERMINISTIC`, and `AMBIGUOUS_RESIDUAL`.
   - Use `--include` / `--exclude` when scoping to a single module, package, or changed directory.
   - Use `--min-count <n>` to sanity-check that the scanner actually parsed the expected files (guards against broken globs).

2. **Preview deterministic removals (`--dry-run`):**
   Run `fix --root <dir> --allowlist <allowlist.json> --dry-run --json` to review Tier 2 (`R1`-`R8`) removals before touching any file.

3. **Shard the `AMBIGUOUS_RESIDUAL` set:**
   If `AMBIGUOUS_RESIDUAL` is non-empty, run:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" shard \
     --input <scratch/scan.json> --out-dir <scratch/shards> --chunk-size 40
   ```

4. **Adjudicate shards with bounded parallel workers:**
   Dispatch one fast worker agent per shard (e.g., Sonnet or Hydrogen) using the exact brief in `${CLAUDE_SKILL_DIR}/references/worker-brief.md`.
   - Workers read ONLY their assigned shard JSON (plus narrow local context if needed) and output a strict JSON decisions file matching `${CLAUDE_SKILL_DIR}/templates/decisions.example.json`.
   - Workers **NEVER** edit source files directly.
   - Verify closed-set completeness: every comment ID in every shard must have a verdict (`KEEP`, `REMOVE`, or `ESCALATE`).

5. **Resolve escalations with the owner:**
   Any `ESCALATE` decision (typically **B9** contradictions where code and comment disagree on business intent, or **B10** debt markers that may need a ticket) must be presented to the user in plain text for a decision before mutating those lines.

6. **Apply deterministic + adjudicated removals with SHA-256 proof:**
   Merge worker decisions into one file (or pass per-batch) and dry-run first:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" fix \
     --root <dir> --decisions <scratch/decisions.json> --allowlist <allowlist.json> --dry-run --json
   ```
   Then write:
   ```bash
   node "${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs" fix \
     --root <dir> --decisions <scratch/decisions.json> --allowlist <allowlist.json> --write --json
   ```
   If any file fails the pre/post SHA-256 AST/token equivalence proof, `fix --write` refuses to write that file and flags the exact reason (for example, an ASI multiline comment hazard or token-merge edge case).

7. **Prove zero semantic change and run repo gates:**
   - Run `verify-diff --root <dir> --git-diff --json` and confirm every modified file passes semantic equivalence.
   - Run `check --root <dir> --allowlist <allowlist.json> --fail-on-gap --json` and confirm `Gap = 0`.
   - Run the target repository's own linter, typechecker, and tests.

## CI Ratchet Gate (Preventing Regression)

To stop new comment slop without blocking existing repositories on legacy debt:

1. **Freeze legacy hits into a shrink-only baseline:**
   Capture current deterministic hits into a versioned baseline file (e.g., `.comment-hygiene.baseline.json`) and record intentional exceptions with `reason` and `evidence` in `.comment-hygiene.allowlist.json` (see `${CLAUDE_SKILL_DIR}/templates/allowlist.example.json`).
2. **Wire `check` into pre-push / CI:**
   ```bash
   node <path-to>/comment-hygiene.mjs check \
     --root . \
     --allowlist .comment-hygiene.allowlist.json \
     --baseline .comment-hygiene.baseline.json \
     --fail-on-gap
   ```
   Any new deterministic violation (`R1`-`R8`) not in the allowlist or baseline fails CI immediately.
3. **Wire `verify-diff` on comment-cleanup PRs:**
   ```bash
   node <path-to>/comment-hygiene.mjs verify-diff --root . --git-diff
   ```
   Gives reviewers cryptographic proof that a comment-cleanup PR changed zero executable semantics.

## References and Templates

- **Taxonomy, AI-era research, 4 Decision Tests, and gray zones:** `${CLAUDE_SKILL_DIR}/references/taxonomy.md`
- **Deterministic Tier 1/Tier 2 rules, lexer traps, token-merging hazards, and SHA-256 proof:** `${CLAUDE_SKILL_DIR}/references/deterministic-rules.md`
- **Parallel worker adjudication prompt template:** `${CLAUDE_SKILL_DIR}/references/worker-brief.md`
- **Allowlist JSON template:** `${CLAUDE_SKILL_DIR}/templates/allowlist.example.json`
- **Worker decisions JSON template:** `${CLAUDE_SKILL_DIR}/templates/decisions.example.json`
