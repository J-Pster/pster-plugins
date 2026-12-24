# Ecosystem matrix: what each language offers for the pyramid

When to read this: you are installing the gate or writing a rule in a stack you do not know well, and need to know which linter takes custom rules, how its baseline works, which kit adapter wraps it, and which architecture, property and mutation tools exist. Read the overview first, then the one section for your stack. Anything not verified is labelled `unverified` and must be re-checked against the tool's current documentation before you state it as fact; section 14 lists the specific claims research could not confirm.

## 1. Status labels (read before trusting a row)

| Status | Meaning |
|---|---|
| `verified-docs` | A source document for the claim was fetched and read during research. |
| `verified-in-use` | The claim worked in a production rollout whose code was read (tool behaviour observed, not just documented). |
| `unverified` | Recalled from background knowledge, a search snippet or a secondary source. Re-check before use. |

A row mixing claims takes the weakest status. Install commands are conventional and always `unverified` unless a row says otherwise: run the tool's `--help` first. Never copy a flag or a rule id from this file into a config without checking it against the installed version.

## 2. Overview matrix

Kit adapters: `pattern` (regex rules, any text), `eslint`, `oxlint`, `sarif` (any tool that emits SARIF or a supported JSON), `depcruise`, `stylelint`. A repo-local adapter module is also allowed.

| Ecosystem | Custom-rule linter | Native baseline or ratchet | Types | Architecture | Property tests | Mutation tests | Kit adapter |
|---|---|---|---|---|---|---|---|
| TS/JS | ESLint plugins, oxlint JS plugins, Biome plugins | ESLint bulk suppressions, Betterer, depcruise known violations | `tsc` strict plus flags, schema parsing at edges | dependency-cruiser, eslint-plugin-boundaries, Nx tags, ArchUnitTS | fast-check | StrykerJS | `eslint`, `oxlint`, `depcruise`, `stylelint` |
| Python | flake8 plugins, pylint checkers, Semgrep, `ast` scripts (ruff has no plugin API) | ruff `--add-noqa` plus `RUF100`, basedpyright baseline, import-linter `ignore_imports` | mypy or pyright strict, pydantic | import-linter, tach, pytest-archon | Hypothesis | mutmut, cosmic-ray | `sarif` (ruff JSON), `pattern` |
| Go | `go/analysis` analyzers, ruleguard, `forbidigo`, `revive` | `golangci-lint --new-from-rev` | compiler, `go vet` | go-arch-lint, `depguard`, `internal/` | rapid, gopter, native fuzzing | go-mutesting, gremlins | `sarif` (golangci JSON) |
| Java/Kotlin | Error Prone, Checkstyle, PMD, SpotBugs, detekt, ktlint | ArchUnit `FreezingArchRule`, exclude filters, detekt baseline | `-Werror`, NullAway, Kotlin nullability | ArchUnit, JPMS, Konsist | jqwik, kotest-property | PIT | `sarif`, `pattern` |
| Ruby | RuboCop custom cops, Sorbet, Steep | `.rubocop_todo.yml` | Sorbet, RBS plus Steep | packwerk | rantly, propcheck | mutant | `sarif`, `pattern` |
| Rust | clippy, dylint custom lints, `#![deny]` | `#[expect(lint, reason)]` (no file baseline) | compiler, newtypes | crate visibility, cargo-deny, cargo-modules | proptest, quickcheck | cargo-mutants | `sarif`, `pattern` |
| C# | Roslyn analyzers, `.editorconfig` severities, StyleCop | `GlobalSuppressions.cs`, `.globalconfig` | nullable reference types, records | NetArchTest, ArchUnitNET | FsCheck | Stryker.NET | `sarif`, `pattern` |
| Terraform and IaC | tflint rulesets, Checkov, Trivy, OPA/Conftest | inline skip with a reason, Conftest exceptions | provider schemas, `validate` | module boundaries, terraform-compliance | Terratest (integration), `tofu test` | none common | `sarif`, `pattern` |
| Any language | Semgrep, ast-grep, CodeQL | Semgrep baseline commit, SARIF diffing | not applicable | Structurizr or LikeC4 plus custom checks | not applicable | not applicable | `pattern`, `sarif` |

All of the table above is `unverified` except where a section below says otherwise: it summarizes the per-ecosystem sections.

## 3. TypeScript and JavaScript

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Custom lint rule | ESLint plugin: a package or folder exporting `rules`, one file per rule, tests with ESLint's `RuleTester` (valid and invalid cases) | `eslint` | unverified |
| Custom lint rule, fast linter | oxlint JS plugins loaded by the config's `jsPlugins` list; rule files are ESLint-style; each rule has a `*.test.mjs` with a rule tester | `oxlint` | verified-in-use |
| Built-in restrictions | `no-restricted-syntax`, `no-restricted-imports` (with a message per pattern), `no-restricted-properties` | `eslint`, `oxlint` | unverified |
| Baseline, native | ESLint bulk suppressions: `--suppress-all`, `--suppress-rule <name>`, `eslint-suppressions.json`, `--prune-suppressions`, `--suppressions-location`, `--pass-on-unpruned-suppressions`; only error-level rules are suppressed; per file and rule counts, so the swap hole exists | kit ratchet is the stricter, shared choice | verified-docs (flags); schema and minimum version unverified |
| Baseline, native | Betterer: records current results, a worse result fails, a better result rewrites the results file; `betterer ci` semantics beyond the overview page; results-file merge conflicts across branches | not wrapped | unverified |
| Baseline, native | dependency-cruiser known violations (`depcruise-baseline`, `--ignore-known`) | `depcruise` adapter never passes `--ignore-known`; its baseline is the only allowance | unverified |
| Warn-level rules | Not baselined by ESLint suppressions; make every enforced rule an error | kit requires error severity | verified-docs |
| oxlint baseline | `-D/-W/-A` severity by rule or category and `--max-warnings=N` (a crude count ratchet) are documented; a suppressions or baseline file is NOT documented on the CLI page | `oxlint` adapter plus the kit baseline | verified-docs (flags); baseline support unverified |
| Type strictness | `tsc` with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; parse with zod or valibot at the edge | `typecheckCommands` in the kit config | unverified |
| Type-aware lint | oxlint with a type-aware backend; whole-repo run went from over 32 minutes under ESLint to about 12 seconds, staged about 2 seconds | `oxlint` (`typeAware`) | verified-in-use |
| Boundaries | dependency-cruiser (`forbidden`, `allowed`, `required`; `reachable`, `moreUnstable`; `--cache`), eslint-plugin-boundaries (elements, categories, `boundaries/dependencies` with `default: allow|disallow`), Nx `@nx/enforce-module-boundaries` with tags and `depConstraints`, ArchUnitTS (rules as Jest, Vitest or Jasmine tests; fails when a pattern matches zero files) | `depcruise` | dependency-cruiser verified-in-use; eslint-plugin-boundaries and Nx verified-docs; ArchUnitTS verified via search, API names unverified |
| Diff-scoped mode | Run the linter on staged files (ratchet `pre-commit`), or on the diff against the merge base in CI | `ratchet.mjs --mode=pre-commit` | verified-in-use |
| Property tests | fast-check: `fc.assert(fc.property(...))`, model-based `fc.commands`, `numRuns`, seed and path replay on failure | `pyramid-verify` templates | verified-docs (overview); replay API unverified |
| Mutation tests | StrykerJS: mutants killed or survived; run incrementally on changed files with a `break` threshold on critical modules | `pyramid-verify` guide | verified-docs |
| Hook idiom | husky `prepare` script; on Windows never spawn the `.bin/husky` shim, import it through node and assert `core.hooksPath` | `install.mjs` | verified-in-use |
| CI idiom | A `Lint` job with `fetch-depth: 0` running vendored-kit verify, baseline guard in `ci` mode, rule tests, ratchet check | `templates/github-actions-lint.yml` | verified-in-use |
| Install | `npm install --save-dev eslint` or `oxlint`, `dependency-cruiser`, `fast-check`, `@stryker-mutator/core`, `stylelint`; `npx` runs them | n/a | unverified |

CSS and templates: Stylelint (`stylelint` adapter) with `customSyntax: postcss-scss` and `postcss-html` for `.html` files (so `style` attributes and `<style>` blocks are linted), `ignoreDisables: true`, and an explicit root config passed on every run because cosmiconfig discovery per call cost about 10 seconds versus 1.2 seconds. Status: verified-in-use.

## 4. Python

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Custom lint rule | ruff has no plugin API for custom rules; write a flake8 plugin (entry point, `ast` visitor, `pytest` tests), a pylint checker, a Semgrep rule or a small `ast`-based script with the kit's baseline format | `pattern`, `sarif` | unverified |
| Built-in security and quality rules | ruff `S105`, `S106`, `S107` (hardcoded passwords), `S110` (try-except-pass), `E722`, `BLE001`, `TID251` (banned API), `RUF100` (unused noqa) | `sarif` (ruff JSON) | `RUF100` and `--add-noqa` verified-docs; other ids unverified |
| Baseline | ruff `--add-noqa` or `--add-ignore` bulk-insert suppression comments (a migration aid, not a baseline), `per-file-ignores`; no native baseline file documented | kit ratchet | verified-docs |
| Baseline, types | basedpyright ships a baseline (`--writebaseline`, `.basedpyright/baseline.json`); mypy has none (use `mypy-baseline` third party or per-module `ignore_errors`); pyright has per-file strictness comments | `sarif` for the JSON output where available | unverified |
| Type strictness | mypy `--strict` or pyright strict; pydantic parse at the edge | `typecheckCommands` | unverified |
| Boundaries | import-linter contracts in `.importlinter` or `pyproject.toml` (`forbidden`, `layers`, `independence`, `protected`; `ignore_imports` is the baseline mechanism); tach; pytest-archon | `sarif` or a repo-local adapter | unverified (the import-linter docs fetch failed) |
| Diff-scoped mode | Run on files from `git diff --name-only <base>`; Semgrep baseline commit | `ratchet.mjs --mode=pre-commit` | unverified |
| Property tests | Hypothesis: strategies, stateful `RuleBasedStateMachine`, example database | `pyramid-verify` templates (`hypothesis.py`) | unverified |
| Mutation tests | mutmut, cosmic-ray | `pyramid-verify` guide | unverified |
| Order checks | `pytest-randomly` for random order and a printed seed | CI matrix | unverified |
| Hook and CI idiom | `pre-commit` framework (`.pre-commit-config.yaml`) or `core.hooksPath` githooks; CI job with `fetch-depth: 0` | templates | unverified |
| Install | `pip install ruff import-linter hypothesis mutmut` (use a virtual environment) | n/a | unverified |

## 5. Go

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Custom lint rule | A `go/analysis` analyzer (package with an `Analyzer` value, tests with `analysistest` and `testdata` folders), a `ruleguard` rule through gocritic, or golangci-lint built-ins `forbidigo`, `depguard`, `revive` | `sarif` (golangci JSON) | unverified |
| Security and errors | `gosec` G101 (hardcoded credentials), `errcheck`, `errorlint` | `sarif` | unverified |
| Baseline, diff-scoped | `golangci-lint --new-from-rev=HEAD~` or `--new-from-patch`: only issues in the diff | kit ratchet for whole-repo counts | unverified |
| Type strictness | The compiler, `go vet`, generics | n/a | unverified |
| Boundaries | go-arch-lint (`.go-arch-lint.yml` with `components`, `deps`, `commonComponents`, `depOnAnyVendor`; `check` exits 1; no baseline found, only a `--max-warnings` cap), `depguard` and `gomodguard` inside golangci-lint, `internal/` package visibility | `sarif` | go-arch-lint verified via search; the rest unverified |
| Property tests | rapid, gopter, native `go test -fuzz` | `pyramid-verify` templates (`rapid.go`) | unverified |
| Mutation tests | go-mutesting, gremlins | `pyramid-verify` guide | unverified |
| Order checks | `go test -shuffle=on` | CI | unverified |
| Hook and CI idiom | githooks with `core.hooksPath` (no npm needed), CI job running golangci-lint | templates | unverified |
| Install | `go install` for tools or release binaries per each tool's README | n/a | unverified |

## 6. Java and Kotlin

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Custom lint rule | Error Prone `BugChecker` (tests with `CompilationTestHelper`), Checkstyle custom checks or the built-in `RegexpSingleline`, `IllegalToken`, `IllegalImport`, `EmptyCatchBlock`; PMD XPath rules; detekt `ForbiddenImport`, `ForbiddenMethodCall`, `EmptyCatchBlock` | `sarif`, `pattern` | unverified |
| Security | SpotBugs with the find-sec-bugs plugin (hard-coded credential bug ids: verify) | `sarif` | unverified |
| Baseline | ArchUnit `FreezingArchRule`: a `ViolationStore` text file (`freeze.store.default.path`); later runs fail only on new violations; fixed ones leave the store; line numbers ignored; `allowStoreCreation` defaults false (keep it off in CI so a missing store does not silently re-baseline); `freeze.refreeze` overwrites the store; also Checkstyle and SpotBugs exclude filters and `detekt-baseline.xml` | kit ratchet or the tool's own store | ArchUnit verified-docs; others unverified |
| Type strictness | `javac -Werror`, NullAway, Kotlin null safety | n/a | unverified |
| Boundaries | ArchUnit (`layeredArchitecture`, `slices().should().beFreeOfCycles()`), JPMS modules and package-private visibility, Konsist for Kotlin | tests run in the normal test job | ArchUnit verified-docs; JPMS and Konsist unverified |
| Property tests | jqwik, kotest-property | `pyramid-verify` templates (`jqwik.java`) | unverified |
| Mutation tests | PIT (pitest) | `pyramid-verify` guide | unverified |
| Hook and CI idiom | `pre-commit` framework or githooks calling the Gradle or Maven task; CI job | templates | unverified |
| Install | Gradle or Maven plugin coordinates per tool; check each project's documentation | n/a | unverified |

## 7. Ruby, Rust and C#

| Ecosystem | Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|---|
| Ruby | Custom lint rule | RuboCop custom cops (a cop class, specs with the RuboCop RSpec helpers); Sorbet or Steep for types | `sarif`, `pattern` | unverified |
| Ruby | Baseline | `.rubocop_todo.yml` generated by `--auto-gen-config` and regenerated to shrink | kit ratchet | unverified |
| Ruby | Boundaries | packwerk (Shopify) | `sarif` | unverified |
| Ruby | Property and mutation | rantly or propcheck; mutant | `pyramid-verify` guide | unverified |
| Ruby | Migrations | `strong_migrations` for risky DDL | `sarif` | unverified |
| Rust | Custom lint rule | clippy configuration (`clippy.toml` `disallowed-methods`, `disallowed-types`, `disallowed-macros`), dylint for custom lints, `#![deny(...)]` | `sarif`, `pattern` | unverified |
| Rust | Baseline | No native file baseline; `#[expect(lint, reason = "...")]` fails when the suppression is no longer needed (a built-in stale-suppression check) | kit ratchet | unverified |
| Rust | Boundaries and types | crate and `pub(crate)` visibility, cargo-deny, cargo-modules; newtypes for units | `sarif` | unverified |
| Rust | Property and mutation | proptest or quickcheck; cargo-mutants | `pyramid-verify` templates (`proptest.rs`) | unverified |
| C# | Custom lint rule | Roslyn analyzers (analyzer project with `DiagnosticAnalyzer`, tests with the analyzer testing packages), `.editorconfig` severities, StyleCop, BannedApiAnalyzers (`BannedSymbols.txt`) | `sarif` | unverified |
| C# | Baseline | `GlobalSuppressions.cs` or `.globalconfig`; `dotnet format --verify-no-changes`; `TreatWarningsAsErrors` | kit ratchet | unverified |
| C# | Boundaries and types | NetArchTest or ArchUnitNET, `internal`, nullable reference types, records | tests | unverified |
| C# | Property and mutation | FsCheck; Stryker.NET | `pyramid-verify` guide | Stryker.NET verified-docs (project family); FsCheck unverified |

## 8. Terraform, OpenTofu and other IaC

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Rule engines | tflint with rulesets, Checkov, Trivy (including the former tfsec checks), OPA, Conftest, Sentinel | `sarif` with a committed rule manifest | tflint and Trivy verified-in-use |
| Rule manifest trick | tflint and Trivy cannot list their own rules, but the ratchet needs a complete `enabledRules`: commit a manifest of rule ids (`.tflint-rules.json`, `.trivy-checks.json`), regenerate it after a version change, and exit 2 on a diagnostic whose rule is not in it; a disabled plugin drops its rules; narrowing keys exit 2 | `sarif` adapter, `rulesManifest` key | verified-in-use |
| Per-module runs | The tools evaluate whole modules, so run per directory that contains `.tf` files; pre-commit covers directories of staged files and keeps only diagnostics of those files | `sarif` (`cwdPerModuleDir`) | verified-in-use |
| Pinning | Pin tool and ruleset versions identically in CI and the local config (for example tflint, Trivy and the cloud ruleset) | n/a | verified-in-use |
| Suppressions | `tflint-ignore` and `trivy:ignore` comments and `.trivyignore` count as findings; inline skip in Checkov is `#checkov:skip=ID:reason` | kit pseudo-rule | tflint and Trivy verified-in-use; Checkov unverified |
| Literal ratchet | A pure text check on `.tf` (account id literals, literal Lambda code hash): per-file baseline, `maxTotal` equals the sum, `--strict` fails on stale | `pattern` | verified-in-use |
| Types and tests | Provider schemas, `terraform validate` (needs init and credentials, so not a pre-commit step), `tofu test`, Terratest | CI | unverified |
| Change gate | A wrapper that resolves the account from credentials, allowlists commands and flags, prints a plan hash and applies only an approved hash (see `decision-table.md` example 8) | agent-guard plus wrapper | verified-in-use |
| Hook idiom | No npm: set `core.hooksPath` to a committed hooks folder; coverage must check `core.hooksPath`, not just file presence | `install.mjs` | verified-in-use |
| Install | Release binaries or the package manager of the platform | n/a | unverified |

## 9. Any language: Semgrep, ast-grep, CodeQL

| Capability | Tool and how | Kit adapter or script | Status |
|---|---|---|---|
| Custom rule in any language | Semgrep YAML rules (patterns, metavariables, autofix, `--baseline-commit`); ast-grep YAML rules over a tree-sitter AST; CodeQL queries | `sarif` (SARIF output) | unverified |
| Regex over any text | The kit `pattern` adapter: per-rule include and exclude globs, comment stripping, a per-file baseline, `maxTotal` | `pattern` | verified-in-use (the text adapter it generalizes) |
| Recommendation | When the stack has no custom-rule linter, ship an ast-grep or Semgrep rule template plus a tiny `check-*.mjs`, `.py` or `.sh` script that reuses the same baseline format | `templates` in `codify-correction` | unverified |
| Diff-scoped mode | Semgrep `--baseline-commit`, SARIF diffing, SonarQube new-code gating (applies to the diff; new-code period settings change what counts) | n/a | SonarQube verified-docs; Semgrep unverified |
| PR-level process checks | Danger (a Dangerfile): comment or fail on diff properties such as a changed lockfile without the manifest; CI only, a policy script rather than an analyzer | n/a | unverified |

## 10. Native baseline mechanisms compared

| Tool | Baseline file and flags | Ratchets down by itself | Pitfall | Status |
|---|---|---|---|---|
| ESLint bulk suppressions | `eslint-suppressions.json`, `--suppress-all`, `--suppress-rule`, `--prune-suppressions` | Yes: unused suppressions fail unless `--pass-on-unpruned-suppressions` | Counts not lines, so the swap hole; a rename loses entries; warn-level rules never suppressed | flags verified-docs; version unverified |
| Betterer | `.betterer.results`, `betterer ci` | A better result rewrites the file | Merge conflicts in the results file | unverified beyond the overview |
| PHPStan | `phpstan-baseline.neon`, `--generate-baseline` | Stale entries reported; `--fix` lowers counts | Regenerating hides new errors; fine for tens to hundreds, not thousands | verified-docs |
| Psalm | `--set-baseline`, `--use-baseline`, `--update-baseline` | `--update-baseline` removes fixed issues but does NOT add new ones: a one-way ratchet | Do not serve the file publicly | verified-docs |
| ArchUnit freeze | `ViolationStore` text file | Fixed violations leave the store | Keep `allowStoreCreation` false in CI | verified-docs |
| SonarQube | New-code period: previous version, N days (default 30, max 90), reference branch | Gates the diff, not a file | Unaddressed issues age into overall code | verified-docs |
| Ruff | `--add-noqa` inserts comments; `RUF100` flags unused | No native baseline | A migration aid only | verified-docs |
| basedpyright | `--writebaseline` | Yes | Third-party fork of pyright | unverified |
| golangci-lint | `--new-from-rev`, `--new-from-patch` | Diff-scoped | Does not count whole-repo debt | unverified |
| RuboCop | `.rubocop_todo.yml` | Regenerate to shrink | Regenerating can also hide | unverified |
| Kit ratchet | `trust-baseline*.json`, shrink-only, guard-baseline, config snapshot | Yes (check fails on an unwritten improvement) | The swap hole remains (see pitfall P7) | verified-in-use |

## 11. Language-level architecture (the strongest layer: L1)

Prefer making the wrong import impossible to resolve over a linter that forbids it.

| Ecosystem | Mechanism | Status |
|---|---|---|
| Java | JPMS modules, package-private visibility | unverified |
| Kotlin | `internal` visibility | unverified |
| Rust | crate boundaries and `pub(crate)` | unverified |
| C# | `internal` and assembly boundaries | unverified |
| Go | `internal/` directories | unverified |
| TypeScript | project references, `exports` maps in `package.json`, `no-restricted-imports` | unverified |
| Python | `__all__` and underscore-prefixed names plus import-linter | unverified |
| Terraform | module boundaries plus tflint rulesets | unverified |

## 12. Hook and CI idioms by mechanism

| Mechanism | How the kit uses it | Pitfall | Status |
|---|---|---|---|
| husky | `.husky/pre-commit`, `pre-push`, `commit-msg`, a few lines each; `prepare` script sets `core.hooksPath` | On Windows spawning `node_modules/.bin/husky` does nothing (hooks silently not installed): import it through node inline in `package.json`, inline because container builds run `npm ci` before copying tools; only a missing husky module is a silent exit | verified-in-use |
| `core.hooksPath` githooks | A committed `.githooks/` folder plus `git config core.hooksPath .githooks`; works without npm | A committed hook nobody activated protects nothing: check the config, not file presence | verified-in-use |
| `pre-commit` framework | `.pre-commit-config.yaml` local hooks calling the kit scripts | Not exercised in the origin rollout | unverified |
| lefthook | `lefthook.yml` | Not exercised in the origin rollout | unverified |
| GitHub Actions | A job named `Lint` as a required status; `fetch-depth: 0`; `GITHUB_BASE_SHA` for the baseline guard; a push-to-default-branch trigger as well as pull requests | A PR-only job does not protect a team that pushes to the default branch | verified-in-use |
| GitLab CI | `CI_MERGE_REQUEST_DIFF_BASE_SHA` as the base sha | Shallow clones: an unknown base sha must exit 2 | the variable is in the base-sha resolution order of the kit; GitLab pipeline behaviour unverified |
| Claude Code hooks | `hooks/hooks.json` with the top-level `hooks` key, exec form `node` plus `args` relative to the plugin root variable; exit 2 or a deny JSON blocks, any other exit code or a crash does NOT block | A guard must fail closed for critical rules | verified-docs |

## 13. Verification tools (L3)

| Tool | Use | Caveat | Status |
|---|---|---|---|
| fast-check, Hypothesis, rapid, jqwik, proptest | Properties: conservation, bounds, monotonicity, order independence, idempotence under duplicate delivery, reference-model equality; 200 runs locally and 2000 in CI | A stateful model must honor only the constraints production really has | fast-check verified-docs (overview); others unverified |
| Bombadil | Property-based testing of web and terminal UIs with temporal operators, from Antithesis | Announced January 2026; check its docs | verified via search |
| Contract testing | Pact, OpenAPI or JSON Schema, `buf breaking` for protobuf, api-extractor snapshots, golden files for hand-copied formats | A contract test that loads both sides is cheaper than process | unverified |
| TLA+ with agents | Counterexample generator for narrow flows (retries, idempotency, ordering, multi-device state); keep spec files in the repo with a runner and a CI job | A passing model says nothing about the code: require conformance or an injected-bug proof | research verified via search; some paper ids unverified |
| Lean, Alloy, Quint, P, Apalache | Proofs of pure algorithms; alternative specification tools | Not exercised | unverified |
| Mutation testing | Check of the checks: mutate source, run tests, survivors show weak tests; run incrementally with a `break` score on critical modules | Full runs are slow | StrykerJS and the family verified-docs |
| Runtime verification | A feature map plus a reusable driver CLI plus the browser debugging protocol; review artifacts (video, screenshots), not diffs | A per-project "verify skill" is needed | the talk, verified-docs |

## 14. UNVERIFIED: re-check before stating as fact

Research could not confirm these claims. Do not present them to a user as fact until you have re-checked them against current documentation:

1. The exact schema of `eslint-suppressions.json` and the minimum ESLint version for bulk suppressions (a background claim says ESLint 9.24 or later; not confirmed).
2. Betterer `ci` and results-file semantics beyond the overview page.
3. dependency-cruiser baseline flags (`depcruise-baseline`, `--ignore-known`, the known-violations file name).
4. The import-linter contract list (the documentation fetch failed; `forbidden`, `layers`, `independence`, `protected` are from memory, `acyclic_siblings` is a background claim).
5. Whether oxlint supports a baseline or suppressions file (the CLI page does not document one).
6. fast-check commands and the seed replay API details.
7. ArchUnitTS exact API names (a search did not confirm `checkCycles`).
8. The arXiv identifiers of the TLA+ research papers (two came from search snippets; confirm the papers exist before citing them in user-facing text).
9. Every tool or rule id marked "verify" in `rule-pattern-catalog.md` (ruff `ASYNC251`, find-sec-bugs ids, `gosec` G203, PMD `JUnitTestsShouldIncludeAssert`, clippy `let_underscore_must_use`, RuboCop RSpec cops, Jest `--randomize`).
10. Every install command in this file and every row of the overview matrix not repeated in a per-ecosystem section.
11. Third-party and community tools named without a fetched source: `mypy-baseline`, `basedpyright`, `tach`, `pytest-archon`, `go-mutesting`, `gremlins`, `cosmic-ray`, `django-migration-linter`, `terraform-compliance`.
12. Items documented in the origin project but not found in the checkout that was read: a local service-platform CLI and a repo-root mirror used by the text-adapter documentation. Treat them as described, not as built.
