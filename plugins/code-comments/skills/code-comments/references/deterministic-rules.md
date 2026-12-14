# Deterministic Classification Rules, Lexer Traps, and Semantic-Equivalence Proof

This document specifies how `${CLAUDE_SKILL_DIR}/scripts/comment-hygiene.mjs` partitions comments deterministically and proves zero semantic change before modifying any source file.

---

## 1. Closed-Universe Evaluation Order

Every extracted comment is evaluated through three strictly ordered tiers:

1. **Tier 1: `KEEP_DETERMINISTIC` (evaluated FIRST)**
   Machine-actionable directives, legal headers, external links/tickets/CVEs/RFCs, explicit invariant/warning markers, substantive rationale notes, and opaque-logic context are locked as `KEEP` before any removal rule runs. Tier 1 always wins over Tier 2.
2. **Tier 2: `REMOVE_DETERMINISTIC` (evaluated SECOND)**
   High-precision, zero-ambiguity rules (`R1_EMPTY` through `R8_STEP_NARRATION`). Only comments that did NOT match Tier 1 are tested against Tier 2.
3. **Tier 3: `AMBIGUOUS_RESIDUAL` (everything else)**
   Any comment matching neither Tier 1 nor Tier 2 lands in `AMBIGUOUS_RESIDUAL` and is exported for `shard`ed adjudication by bounded worker agents.

Closed-universe invariant:
```text
AllComments = KEEP_DETERMINISTIC U REMOVE_DETERMINISTIC U AMBIGUOUS_RESIDUAL
Gap         = UnresolvedRemove \ Allowlist(with evidence) \ Baseline = 0
```

---

## 2. Tier 1: `KEEP_DETERMINISTIC` Catalog

A comment matches Tier 1 if ANY of the following categories applies:

### 2.1 Tool, Compiler, Linter, Coverage, and Runtime Directives
- **TypeScript / JS / Bundlers:**
  - `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`, `@ts-check`, `/// <reference ...>`
  - `eslint-disable`, `eslint-disable-next-line`, `eslint-disable-line`, `eslint-enable`, `eslint `, `global `, `exported `
  - `biome-ignore`, `oxlint-disable`, `oxlint-disable-next-line`, `prettier-ignore`, `stylelint-disable`, `stylelint-enable`
  - `istanbul ignore`, `c8 ignore`, `v8 ignore`, `node:coverage`
  - `webpackChunkName`, `webpackIgnore`, `webpackMode`, `webpackPrefetch`, `webpackPreload`, `vite-ignore`
  - `@__PURE__`, `@__NO_SIDE_EFFECTS__`, `/*#__PURE__*/`, `@jsx`, `@jsxImportSource`, `@jest-environment`, `@vitest-environment`
- **Python:**
  - Shebang at byte 0 (`#!`)
  - Encoding cookie (`# -*- coding: ... -*-`)
  - `# noqa`, `# type: ignore`, `# pragma: no cover`, `# pylint:`, `# ruff:`, `# mypy:`, `# pyright:`, `# fmt: off`, `# fmt: on`, `# isort:`, `# nosec`, `# bandit:`
- **Bash / Shell:**
  - Shebang at byte 0 (`#!`)
  - `# shellcheck disable=`, `# shellcheck source=`, `# shellcheck shell=`
- **HCL / Terraform / OpenTofu:**
  - `# checkov:skip=`, `# tfsec:ignore:`, `# trivy:ignore:`, `# tflint-ignore:`
- **SQL:**
  - Optimizer hints (`/*+ ... */`)
  - Linter pragmas (`-- sqlfluff:`, `-- squawk-ignore`)
- **HTML / CSS:**
  - `stylelint-disable*`, `prettier-ignore`, `html-validate-disable*`, `/* rtl:ignore */`, `/*! ... */` (bang comments preserved by minifiers)

### 2.2 Legal and License Headers
Matches:
- `SPDX-License-Identifier`
- `Copyright (c)`, `Copyright 20`, `All rights reserved`
- `Licensed under`, `MIT License`, `Apache License`, `BSD`, `GNU General Public License`
- `@license`, `@preserve`

### 2.3 External References, Issues, Specs, and Security Identifiers
Matches:
- URLs (`https://...`, `http://...`)
- Issue / ticket identifiers (`[A-Z]{2,10}-\d+`, `GH-\d+`, `#\d{2,}`)
- Security / standards identifiers (`CVE-\d{4}-\d+`, `CWE-\d+`, `RFC\s*\d+`, `ISO[- ]?\d+`, `OWASP`)
- Structured actionable debt (`TODO(TICKET)`, `FIXME(TICKET)`, `HACK(TICKET)` with parenthesized ticket/owner plus non-empty description)

### 2.4 Invariant, Warning, and Sync-Contract Markers
Matches explicit load-bearing signals (case-insensitive word/prefix match):
- `SAFETY:`, `INVARIANT:`, `WARNING:`, `CAUTION:`, `DANGER:`, `IMPORTANT:`, `CRITICAL:`, `SECURITY:`
- `DO NOT REMOVE`, `DO NOT DELETE`, `DO NOT CHANGE`, `DO NOT REORDER`, `DO NOT SIMPLIFY`
- `KEEP IN SYNC`, `MUST MATCH`, `MUST STAY`, `MUST BE CALLED BEFORE`, `ORDER MATTERS`, `LOAD-BEARING`, `CHESTERTON`
- `WORKAROUND:` / `WORKAROUND FOR`

### 2.5 Substantive Rationale (`NOTE:` and Causal Explanations)
A `NOTE:` (or multi-clause comment) that contains concrete rationale indicators rather than pure narration:
- Causal / constraint terms: `because`, `prevents`, `otherwise`, `avoid`, `workaround`, `required by`, `cannot use`, `instead of`, `trade-off`, `tradeoff`
- Concurrency / systems hazards: `race condition`, `deadlock`, `mutex`, `lock order`, `idempotent`, `reentrant`, `atomic`, `stale`, `backwards compat`, `backward compat`, `timezone`, `DST`, `overflow`, `precision`, `rounding`, `rate limit`, `MTU`, `memory leak`, `O(n`, `O(1`

### 2.6 Opaque-Logic Context
Comments immediately preceding or inline with:
- Non-trivial regular expression literals (e.g., complex character classes, lookarounds, quantifiers)
- Bitwise expressions (`<<`, `>>`, `>>>`, `&`, `|`, `^`, `~`) or hex masks (`0x[0-9a-fA-F]+`)
- Dense numeric/domain formulas or protocol byte-offset layouts

---

## 3. Tier 2: `REMOVE_DETERMINISTIC` Rules (`R1`-`R8`)

Applied only to comments that did NOT match Tier 1:

| Rule ID | Maps To | Detection Logic | Example |
|---|---|---|---|
| **`R1_EMPTY`** | B8 | Comment body after stripping delimiters and whitespace contains zero alphanumeric characters. | `//`, `/*   */`, `/** */`, `#`, `--` |
| **`R2_BANNER`** | B7 | Decorative separator lines (`===`, `---`, `***`, `###`, `~~~`, box-drawing chars) or banner-wrapped short headers with no technical detail. | `// ====================`, `/* ---- Helpers ---- */` |
| **`R3_CLOSING_BRACE`** | B7 | Trailing or standalone closing-block echo referencing syntax (`end if`, `end for`, `end while`, `end function`, `end class`, `end switch`, `end try`, `<!-- /div -->`). | `} // end if`, `} // end of map` |
| **`R4_OBVIOUS_HEADER`** | B7 | Short standalone structural label matching common boilerplate section names (`Imports`, `Exports`, `Types`, `Interfaces`, `Constants`, `Constructor`, `Properties`, `Fields`, `Methods`, `Helpers`, `Getters`, `Setters`, `Lifecycle`, `State`, `Props`, `Styles`, `Routes`, `Handlers`, `Main`). | `// Imports`, `// Helper functions` |
| **`R5_COMMENTED_CODE`** | B6 | High-confidence commented-out source code (imports, variable declarations, assignments, function/method calls ending in `;`, braced blocks, JSX/HTML tags, SQL `SELECT`/`INSERT`/`UPDATE`/`DELETE`, CSS property-value pairs) with no surrounding rationale prose or ticket link. | `// const oldVal = compute(x);`, `// import { foo } from './bar';` |
| **`R6_REDUNDANT_NARRATION`** | B1 | Short comment immediately preceding a statement whose normalized content tokens have very high overlap (Steidl $c_{coeff}$) with the identifiers/keywords of the next line and zero causal/rationale terms. | `// increment retry count` above `retryCount++` |
| **`R7_REDUNDANT_JSDOC`** | B3 / B8 | JSDoc/TSDoc block where the summary merely restates the split identifier name and every `@param` / `@returns` tag only repeats the parameter name or type with no behavioral tags (`@throws`, `@example`, `@deprecated`, `@see`, `@remarks`) and no non-obvious contract prose. | `/** Gets user. @param id user id @returns user */` |
| **`R8_STEP_NARRATION`** | B2 | Numbered step prefix (`// Step 1:`, `// 1.`, `// 2)`) narrating sequential execution without any Tier 1 invariant/ordering/rationale signal. | `// Step 1: Fetch the user` |

---

## 4. Lexer Traps Across Supported Languages

Naive regex comment stripping corrupts code. The CLI uses language-aware lexing to handle these traps safely:

| Language | Critical Lexer Traps |
|---|---|
| **TS / TSX / JS / JSX** | `//` inside URL strings (`"https://example.com"`), `/*` inside regex literals (`/\/\*.*?\*\//`), division vs regex disambiguation (`a / b / c`), nested template literals (`` `a ${`b // c`} d` ``), JSX text nodes vs JSX expression comments (`{/* comment */}`), multiline block comments inside JSX attributes. When the repo's `typescript` package is present, the TypeScript scanner/AST handles all of these natively. |
| **CSS / SCSS** | `//` is a single-line comment in SCSS/Sass, NOT in standard CSS (where `url(https://...)` uses `//`). `/* ... */` inside `content: "/* literal */"` is a string, not a comment. `/*! ... */` bang comments must be preserved. |
| **HTML / Angular** | `<!-- ... -->` inside attribute strings is not a comment; `<script>` and `<style>` blocks use JS/CSS lexing rules; Angular template control flow (`@if`, `@for`) and directives must remain untouched. |
| **Python** | `#` inside `'...'`, `"..."`, `'''...'''`, `"""..."""`, raw strings `r"..."`, and f-strings is string data, not a comment. **Docstrings (`"""..."""`) are runtime string expressions (`__doc__`), NOT comments**, and are never deleted as comments. Shebang (`#!`) and encoding cookies must stay on lines 1-2. |
| **Bash / Shell** | `#` is NOT a comment inside quotes, parameter expansion (`${var#prefix}`, `${var##prefix}`, `${#arr[@]}`), `$#`, arithmetic `$((...))`, or quoted/unquoted heredocs (`<<'EOF'`), or when not preceded by whitespace/delimiter (`foo#bar`). |
| **HCL / Terraform** | Supports `#`, `//`, and `/* ... */`; must skip strings, interpolations `${...}`, and heredocs (`<<EOF`, `<<-EOF`). |
| **SQL** | `--` and `/* ... */` inside single-quoted literals (`'foo -- bar'`) or dollar-quoted PostgreSQL bodies (`$$ ... $$`, `$tag$ ... $tag$`) are string data. PostgreSQL supports nested `/* /* ... */ */` block comments. Optimizer hints `/*+ ... */` are Tier 1 `KEEP`. |

---

## 5. Token-Merging and Syntax Hazard Table

Even when a comment is correctly lexed, deleting its raw byte span can break syntax or change runtime semantics. `comment-hygiene.mjs fix` applies safe replacement rules for every hazard below, and the SHA-256 equivalence check independently verifies the result:

| Hazard | Example Before | Broken Naive Deletion | Safe Replacement |
|---|---|---|---|
| **ASI multiline block comment (JS/TS)** | `return /*\ncomment\n*/ value;` | `return  value;` (changes `return; value;` into `return value;`!) | Preserve a single `\n` whenever a deleted block comment contained a line terminator in JS/TS. |
| **Adjacent identifier/keyword merge** | `return/*c*/value` or `a/*c*/b` | `returnvalue` / `ab` | Insert a single space when adjacent characters could merge into one identifier, number, or keyword. |
| **Adjacent operator merge** | `a-/*c*/-b` or `a+/*c*/+b` or `/a//*c*//` | `a--b` / `a++b` / `//` (turns division into a comment!) | Insert a single space between adjacent operator punctuation characters. |
| **JSX expression comment container** | `{/* redundant */}` | `{}` (invalid JSX expression!) | Remove the entire `{/* ... */}` expression container (and its line if standalone). |
| **Standalone comment line blank-line pileup** | `\n  // noise\n\n` | `\n\n\n` (extra blank lines) | Remove the whole line (including trailing newline) and collapse duplicate blank lines introduced by the edit. |
| **Trailing inline comment whitespace** | `const x = 1;  // noise\n` | `const x = 1;  \n` (trailing spaces fail linters) | Trim horizontal spaces immediately preceding the removed trailing comment. |
| **Shebang / directive prologue displacement** | Line 1 `#!/usr/bin/env node` | Removed or shifted to line 2 | Shebangs are Tier 1 `KEEP` and pinned to byte 0. |
| **Python empty indented suite** | `if cond:\n    # only comment\n` | Syntax/IndentationError | Never delete a comment if doing so leaves a syntactic error; caught by post-edit validation. |

---

## 6. Zero-Semantic-Change Proof (SHA-256 Equivalence)

Before `fix --write` writes any file (and whenever `verify-diff` checks a diff), the CLI proves that executable semantics did not change:

1. **JS / JSX / TS / TSX (AST Structural Hash):**
   - When the target repo's `typescript` compiler is available (auto-detected or passed via `--ts <path>`), both `before` and `after` sources are parsed into full TypeScript ASTs with strict syntax diagnostics.
   - Any new parse error in `after` immediately fails the proof.
   - A deterministic walker serializes the comment-free, trivia-free AST (every node `SyntaxKind`, identifier text, literal value, operator token, and statement boundary, which naturally captures ASI changes and JSX expression structure) and computes `SHA-256`.
   - When `typescript` is not installed, the CLI falls back to its JS/TS language-aware non-comment token stream with ASI newline preservation.
2. **CSS / SCSS / HTML / Python / Bash / HCL / SQL (Normalized Token Hash):**
   - Both `before` and `after` are tokenized with the language lexer, stripping ONLY comment tokens and non-significant whitespace while preserving every code token (type + exact lexeme) and language-significant newlines/indentation (e.g., Python indentation/line breaks, Bash command separators).
   - Both token streams are hashed with `SHA-256`.
3. **Hard Gate Invariant:**
   ```text
   sha256(before) === sha256(after)
   ```
   - If the hashes do **not** match, `fix --write` refuses to modify that file, leaves disk untouched, and emits an explicit equivalence failure in its JSON output.
   - `verify-diff --root <dir> --git-diff` runs the exact same proof across every modified file in the working tree/commit diff and exits non-zero on any mismatch.
