# Rule writing guide

**When to read this.** You are about to write a custom check (a lint rule, a structural rule, a boundary rule) and want the anatomy, the AST helpers worth copying, the traps that bite in shared configs, the message and README conventions, and the release flow for a rule that ships in a shared kit.

## Anatomy of a good rule

1. **One mistake class per rule**, one id, named by the mistake (`no-raw-cents-conversion`), not by the tool.
2. **A selector narrow enough to be right**: syntax shape plus the minimum context. Scope by path in config, not inside the rule, when the same rule is wanted in some folders only.
3. **An options map for exemptions**, where every entry carries a reason string. Exemptions without reasons are how rules rot. A map entry that matches nothing fails ("stale: delete it").
4. **A message that says what to write instead.** The reader is an agent that copies the fix literally. Template: `<What is wrong> in <where>. Write <replacement> instead. <Why in one clause.> Do not add a disable comment.` Never end on a bare prohibition.
5. **Tests**: `invalid` with the real bad example from the correction, `invalid` with each syntax variant you detect, `valid` with the good example, `valid` with near misses (the code that looks similar and is fine).
6. **A README entry** with a mandatory "NOT detected" list.
7. **A proof** that the check fails on the real mistake (`rule-proof.md`).

The working starting point is `../templates/eslint-plugin-skeleton.mjs` and its test.

## AST helpers worth copying

Most bypasses of a syntax rule are a different spelling of the same thing. Write the helper once and reuse it in every rule:

- **Unwrap wrappers.** Peel `as`, non-null `!`, `satisfies`, `<T>x`, parentheses, optional-chain wrappers, and take the last operand of a sequence `(0, fn)(...)` before inspecting a node. Skipping this lets `(setTimeout as any)(...)` through.
- **Member and computed access.** Treat `obj.x`, `obj['x']` and `` obj[`x`] `` as the same name. Return `undefined` for a dynamic key and say so in "NOT detected".
- **Global aliases.** `window.`, `globalThis.`, `self.` and `global.` reach the same functions as the bare name. Resolve them in one helper.
- **Resolvers by role.** A helper like `timingFunctionOf(node)` that answers "which timing function does this call mean?" keeps each rule to a few lines and puts the variants in one tested place.
- **Decorator and class depth.** For rules that apply only inside a class with a given decorator, track a depth counter on enter and exit instead of walking parents; it also handles nested classes.
- **Direct property assignment.** `localStorage.token = x` is a write the same as `setItem`; handle assignment targets as well as calls.
- **Raw source scans for text.** For a character or phrase, scan the raw source text once per file instead of visiting node kinds, so no node type can be missed (this is how a dash rule covers comments, strings and templates uniformly).
- **Whole-string versus substring matching.** Decide on purpose. A color rule that tests substrings flags `'#feedback'`; a whole-string test with a closed shape does not.

Origin: security rules written against the obvious form were later found, in adversarial review, to miss computed members, `self.` aliases, `as` wrappers and direct property assignment; the fix was one patch release and the helpers above. Do that review before the first release.

## Overrides: the trap and the sanctioned owner

- A **sanctioned owner** is the single module allowed to do the forbidden thing (a strict money parser, the one wrapper around a dangerous API, the config module that reads secrets). Exempt it by an override naming that file, with a reason. One owner, one file.
- **An override replaces the whole rule config in some tools** (a rule's options in an override entry do not merge with the base). Repeated lists drift: build shared lists in code, import them in both places, and mind override order (later wins).
- **A shared config extends, but does not carry plugins and environments** in some tools: defaults silently turn on extra rules or drop globals. Keep `plugins`, `env` and `globals` in the consumer config, and test the effective config (the config snapshot does).
- **Enabling a plugin can turn on its whole correctness category.** Turn off every rule you did not choose, explicitly.
- A rule enabled only inside an override entry is still an enforced rule: the adapter must list it in the complete `enabledRules` or `update` will freeze its first violation as if it were new.

## Scoping by path

- Put the scope in config (an override with `files`, a separate config per adapter), not in the rule. One rule, many scopes.
- Typical scopes: production code only (not specs), entities only, templates only, styles only, one folder per module, one platform. Say which in the proposal.
- A rule enabled in only one of several repositories is still prose in the others. Enable it in EVERY consumer the correction's scope names, or record the gap as a `partial` row.
- Text rules that must cover non-code files (markdown, shell, YAML, templates) use the kit's `pattern` adapter, whose roots can be the whole repository (`git ls-files` plus untracked, minus ignored).

## Message templates

Good:
- `Do not call setTimeout(): use the injected scheduler (scheduler.after) so tests control time. Replace the call; do not add a disable comment.`
- `Entity "invoices" declares no organization_id column. Add organization_id uuid NOT NULL with an FK and an index that starts with it, or list the table in globalEntities with a reason.`
- `Hard-coded color "#1a2b3c". Use a design token (var(--color-surface) on web, colors.surface on mobile).`

Bad:
- `Disallowed.` (no replacement)
- `Avoid using this API.` (vague, an agent will rephrase the code and trip again)
- A message that names a fix which itself trips the rule.

For boundary rules the comment field is the message: write it as the instruction to follow (`Call a service in src/services/ instead; it owns data access`).

## README entry (mandatory)

Each rule gets a block in the plugin README:

```
### no-raw-cents-conversion
What it flags: BigInt/Number/parseInt/parseFloat/unary + applied to an identifier or member named *Cents or amount*.
Why: money is integer cents parsed once at the boundary; ad hoc conversion loses precision silently.
Write instead: parseCents(value) from src/money/parse-cents.ts.
Options: exempt: { "<file>": "<reason>" }
NOT detected: the name held in a variable, destructuring, values passed through a helper with a neutral name.
```

The "NOT detected" list is part of the rule. It tells reviewers where to look and tells the next author what to widen.

## Version and release flow for a shared kit

When the rule lives in a plugin that several repositories vendor:

1. Add the rule, its tests and the README block. Run the kit's own test suite.
2. Bump the kit version (`kit.json` and the plugin version), add a CHANGELOG entry that names the rule and the correction it came from.
3. Commit and tag the release.
4. Sync every consumer with the sync script (it replaces the vendored directory from the tag; stale files disappear). Never hand-edit a vendored copy: the vendor verification fails in the pre-push hook and in CI, and `trust-coverage` reports TAMPERED.
5. In each consumer: enable the rule, run the update mode to freeze legacy, commit the sync and the baseline together.
6. Run `trust-coverage` from outside the repo it governs to confirm hooks, CI job and integrity.

A false positive found after release follows the patch flow in `false-positive-policy.md`.

## Generic text rules

For text fragments (a banned character or phrase, a hard-coded identifier) skip the AST: the kit's `pattern` adapter takes `{ id, pattern, flags, include, exclude, stripComments, message, help }` per rule, with legacy hits frozen like any other. For one rule in a repo without the kit, `../templates/regex-ratchet-check.mjs` is a 100-line standalone per-file count ratchet with a `--write` that only lowers counts.

## Other carriers

Pick the carrier that matches the language; each template is valid after placeholder substitution.

| Carrier | Template | Notes |
|---|---|---|
| ESLint or oxlint custom rule | `eslint-plugin-skeleton.mjs` | RuleTester in a project with ESLint; the template test runs without it |
| Semgrep | `semgrep-rule.yml` | structural patterns across many languages; use `--error` in CI; wire through the `sarif` adapter to baseline |
| ast-grep | `ast-grep-rule.yml` | structural rules, `ast-grep scan --error` |
| dependency-cruiser | `depcruise-rule.cjs` | named `forbidden` rules; `comment` is the fix; escape literal dots; exclude type-only imports from cycles; give orphan rules an explicit `pathNot` for runtime-loaded files |
| import-linter | `import-linter.toml` | `forbidden`, `layers`, `independence` contracts; `ignore_imports` is the baseline and must only shrink |
| ArchUnit | `archunit-rule.java` | layered rule wrapped in `FreezingArchRule`; `allowStoreCreation=false` in CI so a missing store cannot freeze everything |
| go-arch-lint | `go-arch-lint.yml` | component and dependency map for Go packages |
| Python custom rules | `ruff-flake8-plugin-note.md` | ruff has no custom rules: flake8 plugins, pylint checkers, semgrep, or an `ast` script |
| Type-level proof | `type-probe-spec.ts.md` | `@ts-expect-error` probes and equivalents |

Several of these options and API names come from vendor documentation that changes between versions. The templates mark the ones to verify (the `reachable` semantics in dependency-cruiser, ArchUnit store keys, the go-arch-lint schema version). Check them against the installed version before relying on them.

## Checklist before opening the change

1. The correction is stated in one sentence and the bad example is in the tests.
2. The selector sees through wrappers, aliases and computed access, or the README says it does not.
3. The message says what to write instead.
4. Exemptions are an options map with a reason per entry.
5. `valid` cases include near misses.
6. The README has a "NOT detected" list.
7. The rule is enabled everywhere the scope names it, legacy is fixed or frozen, and the proof passes.

## Worked walk-through: a rule from a correction to a release

Correction: "Do not read secrets from the environment with a literal fallback; fail fast instead."

**1. Selector.** Two shapes: `process.env.NAME ?? 'literal'` (and `||`), and `config.get('NAME', 'literal')`. Only names that look like secrets matter, so the rule needs a name test (`/(secret|password|token|key)/i`) and an options map for owner exemptions.

**2. Skeleton of the visitor** (see the full file in `../templates/eslint-plugin-skeleton.mjs`):

```js
create(context) {
  const exempt = context.options?.[0]?.exempt ?? {};
  return {
    LogicalExpression(node) {
      if (node.operator !== '??' && node.operator !== '||') return;
      const envName = envVariableOf(unwrap(node.left));          // process.env.X, process.env['X'], destructured alias not handled
      const fallback = unwrap(node.right);
      if (envName && SECRETISH.test(envName) && isLiteral(fallback) && !Object.hasOwn(exempt, envName)) {
        context.report({ node, messageId: 'literalFallback', data: { name: envName } });
      }
    },
  };
}
```

**3. Message:** `Environment variable {{name}} has a literal fallback. Read it without a default and fail at startup when it is missing (throw in the config loader); a hard-coded fallback ships a known secret.`

**4. Tests.** `invalid`: `process.env.DB_PASSWORD ?? 'dev'`, `process.env['API_TOKEN'] || 'x'`, `(process.env.SECRET_KEY as string) ?? 'k'`. `valid`: `process.env.PORT ?? '3000'` (not secret-ish), `process.env.DB_PASSWORD` alone, `process.env.DB_PASSWORD ?? fail('missing')` (a call, not a literal), an exempt name with a reason. Add one more `valid` per false positive you meet later.

**5. README block.** What it flags, why, what to write instead, options, and `NOT detected: the name in a variable, destructuring from process.env, fallbacks hidden behind a helper`.

**6. Enable and freeze.** Enable in each consumer, run the update mode (legacy hits are frozen in the same diff that edits the lint config), or fix them when there are about 20 or fewer. Real bugs surface during cleanup (a password default that became fail-closed); each one gets a regression test.

**7. Proof and release.** Add the manifest entry, run `rule-proof.mjs`, bump the kit, tag, sync consumers, run coverage.

## Test conventions for rules

- Name each case by the mistake or variant it covers; the failing test name should tell a reader which syntax slipped through.
- Keep `invalid` cases to one error each unless the rule intentionally reports several; assert the `messageId` and, for data-bearing messages, the `data`.
- For rules with options, test the default options, a custom map, and an invalid options object (the schema rejects it).
- Include a case with comments and strings around the pattern to show the rule reads code, not text (unless it is a text rule, in which case show that it does read comments).
- Run the rule's tests in the kit's suite and in the proof manifest's mutation step; a rule file whose tests are not in the suite is not tested.

## Performance and placement

- Keep visitors selective (`LogicalExpression`, not `*`). A rule that visits every node slows the whole lint run.
- Type-aware rules are slow: scope them to the folders that need them, and put them in pre-push and CI rather than in the staged-files hook.
- Boundary rules that need a whole-graph view (cycles, reachability) cost seconds per run: pre-push and CI only; path-only rules can run on staged files.
- Slow checks in the wrong layer get skipped. Pick the cheapest layer that runs before the change matters; CI is the layer that cannot be skipped.

## Maintaining a rule after release

- Every suppression request is a signal: read it before granting it.
- A false positive is a bug in the rule: test first, patch release, sync.
- A new syntax variant that slips through is also a bug: add it to `invalid`, or to "NOT detected" if you decide to accept it. Never leave it silent.
- When the underlying mistake class disappears (the type now forbids it), retire the rule and its baseline entries in one commit.
- Re-read the README block whenever the rule changes: a stale "NOT detected" list is worse than none.
