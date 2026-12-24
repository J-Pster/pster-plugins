# Adapters

**When to read this.** You are choosing the adapter for a language or tool, filling in an adapter's config keys, mapping a tool that cannot list its rules, or writing a repo-local adapter.

## Contract (all adapters)

```js
export async function analyze({ cwd, files, roots, whole, scopes, config })
  // -> { enabledRules: string[], diagnostics: { file, rule, message, help?, line?, column? }[] }
export async function describeConfig({ cwd, config })   // optional: -> { values, sets, counts }
export async function fix({ cwd, target, rules, config }) // optional: burn-down, allowlisted rules only
```

- `enabledRules` must be COMPLETE. Otherwise `update` would freeze the first violation of a rule the adapter never reported as enabled.
- A diagnostic without `file` exits 2. A crash, unparsable output, an unknown rule id or a missing manifest exits 2.
- `describeConfig` feeds the config snapshot. Adapters without it are skipped by the snapshot and rely on the config-file-diff rule of `guard-baseline`.
- Unknown keys in the kit config are an error (exit 2): typos fail loud. Keys starting with `_` are notes and are ignored.
- JS-family adapters emit the pseudo-rules `parse-error`, `disable-directive`, `unused-disable-directive`.

Selected by `"adapter"`: `pattern`, `eslint`, `oxlint`, `sarif`, `depcruise`, `stylelint`, or a relative path to a repo-local `.mjs` that honors the contract.

## `pattern` (any language, any text file)

For rules that are "this text must not appear". One regex per rule; one diagnostic per match.

```json
{
  "adapter": "pattern",
  "roots": ["."],
  "rules": [
    { "id": "text/no-em-dash", "pattern": "\\u2014", "flags": "u", "include": ["**/*.md", "**/*.ts"], "stripComments": "none",
      "message": "Em dash found.", "help": "Use a comma, colon, parentheses or a new sentence." }
  ]
}
```

- `stripComments`: `"auto"` removes comments per file extension with a quote-aware stripper, so a documentation comment that mentions a banned call never counts; `"none"` is for text rules that must scan prose (the em-dash example).
- `include` and `exclude` are globs (`**/` crosses folders). `maxTotal` (optional per rule) must equal the baseline sum: a second, independent ceiling.
- `forbiddenChars` is a built-in preset for single-character bans (U+2014 is the worked example); the scan loop lives in one place.
- Never scans `node_modules`, `dist`, `coverage`, lockfiles, minified or generated files, nor the gate's own baseline and snapshot files. An unreadable file exits 2. `"roots": ["."]` means the whole repo through `git ls-files --cached --others --exclude-standard`.
- Typical uses: banned strings, secret-looking literals, literal cloud account ids in IaC, AI attribution words, unfinished-work markers. Anything detectable without an AST. If you need to tell a call from a mention, use an AST linter instead.

## `eslint`

Runs the consumer's own pinned eslint through `process.execPath`.

| Key | Meaning |
|---|---|
| `eslintConfig` | explicit config file (never discovery) |
| `bin` | optional path to the eslint entry script |

`enabledRules` come from `eslint --print-config` of a probe file (rules turned on only inside `overrides` count). A root `.eslintignore` or a nested config exits 2 so the run and the snapshot see the same files. `describeConfig` snapshots rules, plugin lists (compared as SETS, because order can depend on the checkout path) and options.

## `oxlint`

| Key | Meaning |
|---|---|
| `oxlintConfig` | explicit config file |
| `typeAware` | enable type-aware rules (needs the type-check backend) |
| `scopes` (common key) | `[{config, include: [prefix]}]`: lint those paths ONLY with that config (for example run one rule over a legacy folder); the main config must ignore them |
| `bin` | optional |

Quirks: run through `process.execPath` (package `exports` hide the bin); always `--no-ignore` (a stray `.eslintignore` would silently drop files, so a root one exits 2); a nested `.oxlintrc.json` exits 2; `enabledRules` from `--print-config` includes top-level rules AND rules turned on only in `overrides` (a spec-only rule treated as "just enabled" was once refrozen: lock this with a test); `extends` does not carry `plugins` or `env`, keep them in the consumer config; oxlint still honors `.gitignore` during a directory walk. `fix()` derives a temp config with every rule off except the allowlist: plain `--fix` applies other rules' fixes and can mangle code.

## `sarif` (tools that emit machine output; the universal adapter)

| Key | Meaning |
|---|---|
| `command` | argument array that runs the tool and prints the report (run per module dir when `cwdPerModuleDir` is set) |
| `format` | `sarif`, `eslint-json`, `ruff-json`, `golangci-json` |
| `rulesManifest` | committed JSON array of rule ids the tool enforces |
| `cwdPerModuleDir` | run once per directory that holds a marker file |
| `suppressionPatterns` | regexes that count as `disable-directive` for this tool |

**Manifest trick.** Some tools cannot list their rules (tflint, trivy, many SARIF producers). The committed manifest IS `enabledRules`. A diagnostic whose rule is not in the manifest exits 2 (the manifest is stale or the tool upgraded), a missing manifest exits 2. Removing a rule from the manifest is a rule removal, which the history guard rejects.

Suppression regexes (as `disable-directive`): `# noqa`, `//nolint`, `#trivy:ignore`, `#tfsec:ignore`, `# tflint-ignore`, `# rubocop:disable`, `#pragma warning disable`, `@SuppressWarnings`.

## `depcruise` (import-graph and architecture rules)

| Key | Meaning |
|---|---|
| `depcruiseConfig` | the `.dependency-cruiser` config file |
| `roots` (common) | folders to cruise |

Rule id is the `name` of a `forbidden` rule: unnamed or duplicate names exit 2, rules with severity `ignore` are not enabled. The diagnostic sits on the importing file. The rule `comment` becomes the `help` text: write it as an instruction to the agent. Never pass `--ignore-known`: the baseline is the only allowance. Whole mode cruises the roots with a warm cache; partial mode (`--max-depth 1 --no-cache`) is exact for path rules only and INEXACT for cycle and orphan rules, so run depcruise in pre-push and CI, not in pre-commit. Above 200 files the adapter cruises the roots and filters (Windows command-line limit).

## `stylelint`

| Key | Meaning |
|---|---|
| `stylelintConfig` | explicit root config file |
| `extensions` (common) | style file types |

Never configuration discovery (it costs seconds per file). A second config source (nested config file, a `stylelint` key in `package.json`) exits 2. Pseudo-rules `parse-error` and `disable-directive` (`stylelint-disable*`). The snapshot groups effective config per extension; the largest group is the base, files outside it are exemption entries. Consider `ignoreDisables` in the tool config so inline disables cannot hide hits.

## Writing a repo-local adapter

1. Create `tools/<name>-adapter.mjs` exporting `analyze` (and optionally `describeConfig`, `fix`, `configKeys: ['myKey']`).
2. Set `"adapter": "tools/<name>-adapter.mjs"` in a new `trust-kit.<name>.config.json`.
3. Return the complete rule list; throw (exit 2) on any tool error. Never catch a failure and return an empty list.
4. Add a test with a recorded tool output and a crashing case; run `prove-gate.mjs` with a `proof` block: `{"file": "src/probe.x", "content": "<violating text>", "rule": "<rule id>"}`.
5. Repo-local adapters are gate code: put them in CODEOWNERS next to the kit.

## Writing the sarif manifest

The installer does not guess the manifest: it is the committed list of rule ids the tool enforces, so a diagnostic whose rule is missing from it exits 2 (stale manifest or tool upgrade). Write it by hand from the tool's own config and commit it. `ruff check --show-settings` prints text, not JSON, so it is only a reading aid.

Ruff (`.trust-rules.sarif.json`): expand every selected prefix (`E`, `F`) to the full ids the tool can report, for example

```json
["E401", "E501", "F401", "F841"]
```

then rerun the installer (it auto-configures ruff only). `ratchet --mode=check --config=trust-kit.sarif.config.json` lists every hit without writing anything, which is how you count before freezing.

golangci-lint: copy `templates/trust-kit.sarif.config.json` to `trust-kit.sarif.config.json` and set the tool fields; the manifest lists the linter names (`FromLinter`) you enable, for example `["errcheck", "govet"]`:

```json
{
  "adapter": "sarif",
  "roots": ["."],
  "extensions": [".go"],
  "baseline": "trust-baseline.sarif.json",
  "baseRef": "origin/main",
  "command": ["golangci-lint", "run", "--out-format=json"],
  "format": "golangci-json",
  "rulesManifest": ".trust-rules.sarif.json",
  "suppressionPatterns": ["//\\s*nolint\\b"],
  "updateCommand": "node tools/trust-kit/ratchet.mjs --mode=update --config=trust-kit.sarif.config.json"
}
```

Install the tool on the CI runner too (the CI templates set up node only).

## Mapping per ecosystem

| Ecosystem | Tool | Adapter | Notes |
|---|---|---|---|
| TS/JS | eslint | `eslint` | explicit config; snapshot plugin sets |
| TS/JS | oxlint | `oxlint` | fast; type-aware optional |
| TS/JS | dependency-cruiser | `depcruise` | pre-push and CI placement |
| CSS/SCSS | stylelint | `stylelint` | explicit root config |
| Python | ruff | `sarif` (`format: ruff-json`) | manifest is a literal rule-id list, see "Writing the sarif manifest" below; `# noqa` as suppression |
| Go | golangci-lint | `sarif` (`format: golangci-json`) | `//nolint` as suppression |
| Ruby | rubocop | `sarif` | JSON formatter or SARIF; `# rubocop:disable` |
| C# | Roslyn analyzers | `sarif` | compiler SARIF output; `#pragma warning disable` |
| Rust | clippy | `sarif` | `cargo clippy --message-format=json` through a converter; `#[allow(...)]` |
| IaC | tflint, trivy | `sarif` + manifest per module dir | neither can list rules; trivy runs offline; narrowing keys in its config exit 2 |
| Java/Kotlin | detekt, checkstyle | `sarif` | both emit SARIF or XML convertible to it |
| any | text rules | `pattern` | banned strings, literals, attribution |

Rows for tools not run in this repo are UNVERIFIED in practice; check the tool's current output format before relying on the mapping.
