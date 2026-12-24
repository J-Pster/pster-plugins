# Custom Python rules: ruff has none, so pick another carrier

Ruff does not support user-written rules, so a mistake class that no built-in rule covers needs a different carrier. Pick the
first one that fits, in this order.

1. **A built-in ruff rule exists?** Search the ruff rule list for the mistake first (banned imports `TID251`, banned API
   `flake8-tidy-imports`, `S` security rules, `PTH`, `DTZ` timezone rules). Enable it as an error. Do not write a new rule
   for something ruff already covers. Mark the exact rule ids in the config and let the ratchet freeze the legacy hits.
2. **A text pattern?** Use the kit's `pattern` adapter, or `regex-ratchet-check.mjs` from this folder.
3. **A structural pattern?** Use semgrep (`semgrep-rule.yml` here) or ast-grep. Both understand Python syntax and run in CI.
4. **An import boundary?** Use import-linter (`import-linter.toml` here) or tach.
5. **A rule that needs the AST and runs as a linter plugin?** Write a flake8 plugin (a small package exposing an `ast`
   visitor, entry point `flake8.extension`) or a pylint checker. Wire it through the kit's `sarif` adapter with
   `format: "ruff-json"` or flake8 JSON output so existing violations are frozen in the baseline.
6. **A standalone `ast` script?** A 60-line Python or Node script that walks the tree and prints `path:line rule-id message`
   is acceptable when the adapter contract is satisfied: complete rule list in a committed manifest, a crash exits 2,
   output parsed by the adapter, and a proof (`rule-proof.mjs`) that a bad fixture fails.

Whichever carrier you pick:

- The message says what to write instead.
- The rule ships enabled with legacy frozen (fix instead when there are about 20 hits or fewer).
- Suppression comments (`# noqa`, `# type: ignore`) are counted as violations by the ratchet; ruff's `RUF100` reports unused
  `noqa` directives, which is the "stale suppression" check.
- `ruff --add-noqa` bulk-inserts suppressions: it is a migration aid that hides debt in comments. Prefer the baseline.
- List the "NOT detected" cases in the rule's README entry.
