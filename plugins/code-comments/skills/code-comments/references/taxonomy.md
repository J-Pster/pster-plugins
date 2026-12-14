# Comment Hygiene Taxonomy, Evidence, and Decision Tests

This reference defines the empirical basis, classic software engineering foundations, BAD (`B1`-`B10`) and GOOD (`G1`-`G8`) categories, the 4 Decision Tests, and gray-zone resolution rules used when adjudicating `AMBIGUOUS_RESIDUAL` comments.

---

## 1. Why Comment Hygiene Matters in the AI Era (Empirical Evidence)

In human-only teams, noisy comments were often dismissed as harmless clutter. In repositories read and modified by AI coding agents, bad comments cause measurable execution failures:

1. **Misleading comments cause reasoning collapse (*CodeCrash*, Lam et al., NeurIPS 2025, `arXiv:2504.14119`):**
   Evaluating LLMs and Large Reasoning Models under semantic-preserving code perturbations, CodeCrash found that misleading or contradictory comments produce double-digit accuracy drops and reasoning collapse, far more severely than identifier renames.
2. **Stale comments hijack AI code reviewers (*Don't Judge Code by Its Cover*, `arXiv:2505.16222`):**
   Outdated or inaccurate comments induce **Misleading Task Bias**: AI reviewers trust the comment's stated intent over the actual code and approve bugs or flag correct code as defective.
3. **Comment slop dilutes attention (*Lost in the Middle*, Liu et al., `arXiv:2307.03172`; Chroma *Context Rot*):**
   Verbose step-by-step narration, duplicated JSDoc signatures, and decorative banners consume context window budget and degrade multi-step retrieval and planning accuracy as effective context lengthens.
4. **Comments are a context-injection surface (*Hidden in the Comments*, `arXiv:2610.05139`):**
   Comments steer code-generation and repair models even when they do not execute; unaudited meta-comments or adversarial instructions inside comments can bias model outputs.
5. **The Chesterton's Fence Paradox (why blind deletion is equally dangerous):**
   Deleting valid **why**, **invariant**, or **warning** comments creates the opposite failure mode: a future autonomous agent sees a strange guard, retry delay, or ordering constraint with no explanation, assumes it is unnecessary complexity, and "simplifies" it away, reintroducing production bugs or security vulnerabilities.

**Design takeaway:** Comment hygiene must be surgical: ruthlessly eliminate low-signal, redundant, dead, and contradictory comments while deterministically protecting high-signal invariants and rationale.

---

## 2. Classic Software Engineering Foundations

The `B1`-`B10` and `G1`-`G8` taxonomy synthesizes decades of empirical and practitioner guidance:

- **John Ousterhout (*A Philosophy of Software Design*):** Distinguishes *interface* comments (what a caller needs to know without reading the body) from *implementation* comments (why the body is structured this way), and *precision* (exact units, bounds, nullability) from *intuition* (mental model of a non-obvious mechanism). Comments should describe things that are **not obvious from the code**.
- **Salvatore Sanfilippo / Antirez (Redis 9-Type Taxonomy):** Classifies comments into 6 high-value types (**Function**, **Design**, **Why**, **Teacher**, **Checklist**, **Guide**) and 3 harmful types (**Trivial**, **Debt**, **Backup**). Notably, Antirez's *Checklist* comment ("if you change X, also update Y") maps directly to `G3`, while *Backup* (commented-out old code) maps to `B6`.
- **Google TypeScript Style Guide:** Explicitly bans repeating TypeScript types in JSDoc (`@param {string}`, `@return {boolean}`) and discourages boilerplate JSDoc that merely rephrases the function name.
- **Martin Fowler (*Refactoring*):** Treats explanatory comments on messy code as "deodorant": before keeping a comment that explains *what* a block does, check whether extracting a well-named function or constant makes the comment unnecessary.
- **Ellen Spertus (9 Rules for Writing Good Comments):** Do not duplicate code; clear code does not excuse omitting *why*; dispel confusion rather than causing it; explain unidiomatic code; provide links to external references and bug fixes; use comments to mark incomplete work with context.
- **Steidl, Hummel, and Juergens (ICPC 2013):** Introduced the **Coherence Coefficient ($c_{coeff}$)** measuring lexical overlap between a comment's tokens and the adjacent code's identifiers. Very high overlap on a short comment ("get user name" above `getUserName()`) signals trivial narration (`B1`/`R6`).
- **Pascarella & Bacchelli (MSR 2017) and Rani et al. (JSS 2023):** Established fine-grained taxonomies for comment intent, information density, and comment-code consistency as primary axes of comment quality.

---

## 3. BAD Comment Taxonomy (`B1`-`B10`)

Every removed comment maps to one of these ten failure modes:

### B1: Line / Block Narration ("What")
Restates the immediate statement or control flow in English.
- *Bad:* `// Loop through users and filter active ones` directly above `const active = users.filter((u) => u.active)`.
- *Why harmful:* Doubles reading surface and context tokens with zero information gain; drifts when code changes.

### B2: Numbered Step-by-Step Narration
AI-generated sequential outlines (`// Step 1: Parse request`, `// Step 2: Validate payload`, `// Step 3: Save to DB`).
- *Bad:* Numbered step comments narrating straightforward top-to-bottom calls.
- *Why harmful:* Adds token bloat and breaks numbering as soon as one step is inserted or removed. Note: if a comment explains *why* step 2 **must** happen before step 1 (e.g., lock order or transaction boundary), that is **G3**, not B2.

### B3: Type-System / Signature Restatement (JSDoc Slop)
JSDoc/TSDoc blocks that repeat parameter names, TypeScript types, or return types without adding behavioral semantics.
- *Bad:*
  ```ts
  /**
   * Gets a user by ID.
   * @param id The user ID.
   * @returns The user.
   */
  function getUserById(id: string): Promise<User>
  ```
- *Why harmful:* TypeScript already enforces the signature; redundant JSDoc bloats files and drifts from refactored types.

### B4: Edit-Turn / Changelog / Conversational Meta-Comments
Comments narrating the git diff, PR review turn, or author history instead of the code's enduring design.
- *Bad:* `// Added new field for BID-420`, `// Fixed bug reported by QA`, `// Changed from map to reduce`, `// Removed old check`.
- *Why harmful:* Belongs in git commit messages and PR descriptions. Rapidly becomes meaningless context pollution.

### B5: Hallucinated / Defensive / Apologetic Meta-Comments
LLM self-talk, filler assurances, or vague justifications that assert quality without stating a concrete technical constraint.
- *Bad:* `// Safely handle edge cases cleanly`, `// Ensure proper validation for robustness`, `// Keep this clean and maintainable`.
- *Why harmful:* Zero technical information; lulls reviewers and AI agents into assuming edge cases are actually handled.

### B6: Commented-Out / Dead Code
Disabled code left behind "just in case" (Antirez's *Backup* anti-pattern).
- *Bad:* Old imports, commented-out `if` branches, old JSX blocks, disabled SQL clauses, old config keys.
- *Why harmful:* Git holds history. Commented-out code confuses search, triggers false hits in audits, and misleads AI agents into thinking the commented approach is an active option or intended fallback.

### B7: Decorative Banners & Obvious Structural Headers
ASCII art dividers, horizontal rules, closing-brace echoes, and low-entropy section headers.
- *Bad:* `// ==========================`, `// --- Helpers ---`, `} // end if`, `// Imports`, `// Constructor`.
- *Why harmful:* Pure visual noise and wasted tokens. If a file truly needs section banners to stay navigable, the file likely needs to be split.

### B8: Empty / Placeholder / Boilerplate Docs
Empty comment delimiters, stub docblocks, or IDE-generated placeholders.
- *Bad:* `//`, `/* */`, `/** */`, `// TODO`, `/** @description */`.
- *Why harmful:* Dead noise with zero content.

### B9: Stale / Contradictory Comments (Highest AI-Agent Severity)
Comments whose factual claims disagree with the live code (wrong units, wrong default, wrong error behavior, references to deleted functions/flags).
- *Bad:* `// Retry up to 3 times with exponential backoff` above code that calls `fetch()` once with no retry loop.
- *Why harmful:* Directly triggers CodeCrash reasoning collapse and Misleading Task Bias.
- *Required action:* **Never leave a B9 comment untouched.** If the live code is clearly the intended behavior, delete (or update if a genuine G1-G5 invariant is needed). If it is unclear whether the code or the comment is wrong, mark **`ESCALATE`** so the owner resolves the bug.

### B10: Untracked / Contextless Debt & Noise Markers
Bare `TODO`, `FIXME`, `HACK`, `XXX`, or `TEMP` comments with no ticket ID, owner, or concrete removal/trigger condition.
- *Bad:* `// TODO: refactor this later`, `// HACK: temporary fix`.
- *Why harmful:* Unactionable permanent clutter; nobody knows whether the condition still holds. Convert to `G8` (`TODO(TICKET-123): ...`) with owner input, or delete if obsolete.

---

## 4. GOOD Comment Taxonomy (`G1`-`G8`)

Comments in these eight categories earn their context tokens and must be preserved:

### G1: WHY / Rationale & Trade-offs
Explains *why* a design choice was made and what simpler alternative was rejected.
- *Good:* `// Use a deterministic sort before hashing so key insertion order from JSON.parse never invalidates the cache.`

### G2: Chesterton's Fence / Warnings & Footguns
Protects non-obvious guards, edge-case handling, or counterintuitive code from being "cleaned up" later.
- *Good:* `// Do not replace with Promise.all: Stripe rate-limits burst transfers per connected account and drops connections above 4 concurrent requests.`

### G3: Invariants, Pre/Post-Conditions & Sync Contracts
States assumptions the type system cannot enforce, ordering requirements, lock hierarchy, or cross-file sync obligations (Antirez's *Checklist*).
- *Good:* `// Keep this enum order in sync with mobile/src/constants/rails.ts and the PostgreSQL check constraint.`
- *Good:* `// INVARIANT: caller holds the org mutex and has already verified tenant ownership.`

### G4: Workarounds, External Constraints & Links
Documents upstream bugs, RFC requirements, CVE mitigations, browser/OS/SDK quirks, or external spec links.
- *Good:* `// Workaround for Safari 17 flexbox min-height bug (https://bugs.webkit.org/show_bug.cgi?id=261234).`

### G5: Opaque Logic, Regex, Bitwise & Domain Formulas
Translates dense, non-self-documenting expressions (regexes, bitmasks, units, financial rounding, state machines) into clear intuition and precision.
- *Good:* `// Banker's rounding (half-to-even) in integer cents per NACHA batch total spec.`
- *Good:* `// Matches ISO-8601 UTC timestamps with optional millisecond precision.`

### G6: High-Signal Public API / Interface Contracts
TSDoc/JSDoc on exported APIs that documents behavioral contracts not visible in the TypeScript signature: idempotency, side effects, throw conditions, rate limits, units, caller responsibilities, or non-obvious return semantics.
- *Good:*
  ```ts
  /**
   * Idempotent: safe to call on SQS redelivery. Throws ConflictException if
   * the invoice is already settled; returns null when the tenant has no active Stripe Connect account.
   */
  ```

### G7: Machine-Actionable Tool Directives & Legal Headers
Comments consumed by compilers, linters, bundlers, coverage tools, shells, databases, or legal scanners.
- *Good:* `// @ts-expect-error -- upstream SDK types omit signal option`, `// eslint-disable-next-line ...`, `// SPDX-License-Identifier: MIT`, `#!/usr/bin/env bash`, `/*+ INDEX(orders idx_org_created) */`.

### G8: Structured Actionable Debt Markers
Debt markers with a traceable ticket/issue ID and an explicit removal or trigger condition.
- *Good:* `// TODO(BID-1402): Remove legacy fallback once all mobile clients are >= 3.4.0.`

---

## 5. The 4 Decision Tests (for `AMBIGUOUS_RESIDUAL`)

When adjudicating any comment in `AMBIGUOUS_RESIDUAL`, run all four tests in order:

| # | Test | Question to Ask | Outcome |
|---|---|---|---|
| **1** | **Delete & Re-Read Test** | If this comment vanished and a competent engineer (or AI agent) read the surrounding code fresh, would they miss any non-obvious fact? | No info lost -> `REMOVE` (`B1`-`B8`). Info lost -> continue to Tests 2-4. |
| **2** | **Chesterton's Fence Test** | Without this comment, would an autonomous agent be tempted to "simplify", reorder, or delete this code and break an invisible constraint? | Yes -> **`KEEP`** (`G1`-`G5`). |
| **3** | **Code-Substitution Test** | Is the comment merely "deodorant" (Fowler) for an unclear variable/helper name, rather than an external constraint or invariant? | If pure narration of messy code -> `REMOVE` (or note refactor). If it holds a real invariant -> `KEEP` until code expresses it. |
| **4** | **Drift-Liability Test** | Check every factual claim in the comment against the live code right next to it. Is any claim false, outdated, or contradictory? | Contradicts live code -> **`B9`**: `REMOVE` if clearly stale narration, or **`ESCALATE`** if it reveals a possible bug in the code. |

**Default tie-breaker:** When genuinely uncertain between deleting and preserving a potential invariant or warning, choose **`KEEP`** (for G1-G5) or **`ESCALATE`** (for suspected B9). Never gamble away a Chesterton's Fence.

---

## 6. Gray-Zone Resolution Table

| Borderline Case | Classification | Resolution |
|---|---|---|
| `// NOTE: ...` explaining a race condition or vendor quirk | **G2 / G4** | `KEEP`. |
| `// NOTE: we map the array here` | **B1 / B5** | `REMOVE` (`NOTE:` prefix alone does not make narration valuable). |
| JSDoc with 3 redundant `@param` type lines AND 1 real `@throws` or idempotency note | **Mixed (B3 + G6)** | `KEEP` in automated pass (do not blindly strip the whole block and lose the G6 line), or surgically prune only the redundant lines manually. |
| `// Step 1: Acquire org lock before ledger lock to prevent deadlock` | **G3** | `KEEP` (it encodes a lock-ordering invariant, not mere step narration). |
| `// Step 1: Validate input` / `// Step 2: Query DB` | **B2** | `REMOVE`. |
| `// TODO(BID-882): remove after v2 cutover` | **G8** | `KEEP`. |
| `// TODO: clean this up` (no ticket, no condition) | **B10** | `REMOVE` if obviously obsolete, or `ESCALATE` if it flags an unfinished bug/security gap. |
| Commented-out code with `// Kept temporarily for BID-901 rollback` | **B6 / B10** | `ESCALATE` or allowlist with expiry; git already stores rollback history. |
| Section dividers in a 150-line service file | **B7** | `REMOVE`. |
| Section dividers in a 1,500-line declarative schema/config or grammar table | **Gray zone** | Allowlist explicitly in `.comment-hygiene.allowlist.json` with `reason` + `evidence`, or `KEEP`. |
| Python module/class/function docstring (`"""..."""`) | **Runtime string literal** | Not a `#` comment; never stripped by comment-removal tooling because `__doc__`, `help()`, FastAPI, or Click may read it at runtime. |
| Comment claiming `// Returns null if not found` when code throws `NotFoundException` | **B9** | `ESCALATE` (or `REMOVE` if test suite clearly proves throwing is the intended contract). |

---

## 7. Citations

- Lam et al. (2025). *CodeCrash: Stress Testing LLM Reasoning under Structural and Semantic Perturbations*. NeurIPS 2025. `arXiv:2504.14119`.
- *Don't Judge Code by Its Cover: Investigating Misleading Task Bias in LLM Code Review* (2025). `arXiv:2505.16222`.
- Liu et al. (2023). *Lost in the Middle: How Language Models Use Long Contexts*. `arXiv:2307.03172`.
- Chroma Research (2025). *Context Rot: How Increasing Input Tokens Impacts LLM Performance*.
- *Hidden in the Comments: Prompt Injection and Steering in Code LLMs* (2026). `arXiv:2610.05139`.
- Ousterhout, J. (2018). *A Philosophy of Software Design*. Yaknyam Press.
- Sanfilippo, S. / Antirez (2018). *Writing System Software: Code Comments*.
- Fowler, M. (2018). *Refactoring: Improving the Design of Existing Code* (2nd ed.).
- Google TypeScript Style Guide: Comments and Documentation.
- Spertus, E. (2021). *Best Practices for Writing Code Comments* (Stack Overflow Blog).
- Steidl, D., Hummel, B., & Juergens, E. (2013). *Quality Analysis of Source Code Comments*. ICPC 2013.
- Pascarella, L., & Bacchelli, A. (2017). *Classifying Code Comments in Java Open-Source Software Systems*. MSR 2017.
- Rani, P., Blasi, A., Stulova, N., Panichella, S., Gorla, A., & Nierstrasz, O. (2023). *A Decade of Code Comment Quality Assessment: A Systematic Literature Review*. Journal of Systems and Software (JSS).
