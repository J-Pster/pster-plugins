# Decision table: from a prose rule to a pyramid level

When to read this: you hold one rule (a line in an instructions file, a correction you just gave an agent, a review comment that keeps coming back) and must decide where it is enforced and how. Read "How to use", ask the ten questions in order, then find the closest of the forty worked examples and copy its shape. The anti-examples and the false-positive budget tell you when NOT to enforce.

## 1. How to use

1. Write the rule as the owner meant it, in one sentence, with one real bad example (`file:line` from the mistake) and one good example. If two readings exist, ask the owner which one before anything else.
2. Check prior art: grep the existing lint configs, boundary rules, hooks and CI for a check that already covers a neighbouring case. If a check exists and missed this case, widen it; do not add a second one.
3. Ask the ten questions of section 2 in order. The first YES that survives the false-positive test (section 2, last paragraph) decides the primary level. If the risk is high (production data, money, security, irreversible actions), add the defense-in-depth partner from the same row of the examples.
4. Pick the nearest example of section 4 and reuse its shape: mechanism, detection sketch, message, legacy handling, the bypass you must close.
5. Write the message first. Every failure must say what to write instead, because the reader is an agent and copies the fix literally.
6. Decide the legacy disposition before you enable the rule: enforce at zero (no legacy exists), fix first (about 20 hits or fewer), freeze in the baseline (more than that), or stays prose (no check can see it). Never leave a contradiction between prose and code: decide first, then fix the doc or freeze the code.
7. Prove the check can fail: run it against the real past mistake, then against a deliberate scratch violation, and show the exit code. A check that matches nothing passes forever.
8. Replace the prose with one line that names the check (see `prose-shrink.md`), and add a row to the rule table.

Dispositions used below: ENFORCE (zero legacy), FIX-FIRST (small legacy, clean it in the same change), FREEZE (legacy goes in the shrink-only baseline), CEILING (a countable known-gap list that may not grow), OWNER GATE (a human decision a check can never make), PROSE (judgment only), DEFER (wait for a trigger).

## 2. The ten questions

Ask in order. The first YES that survives the false-positive test decides; then add the partner if the risk is high.

| # | Question | If YES | Level and mechanism |
|---|---|---|---|
| Q1 | Can the wrong state be made unrepresentable (type, API shape, visibility, module boundary, default-deny)? | Do it; add a probe that proves the wrong form does not compile | L1: types, branded values, one parser, private constructors, language visibility, default-deny with a boot assertion |
| Q2 | Is the violation visible in one file's syntax or AST? | Custom or built-in lint rule; message says what to write instead | L2: lint rule plus rule-tester cases, legacy frozen |
| Q3 | Is it an import or dependency relation (layering, owned code, forbidden package)? | Boundary rule; prefer an allowlist shape ("only these modules may import X") | L1/L2: depcruise, import-linter, ArchUnit, go-arch-lint, Nx tags, `internal/` |
| Q4 | Is it a countable text or regex pattern in any file type (md, sh, tf, scss, yml)? | Pattern adapter with a per-file baseline and a `maxTotal` | L2: regex ratchet |
| Q5 | Is it a property of the diff, the commit or the baseline itself (growth, message, partial staging)? | History guard or git hook | L2: guard-baseline, commit-msg guard, ratchet pre-commit |
| Q6 | Is it about behavior (values, ordering, duplicate delivery, parity between two sources)? | Test that fails when it breaks | L3: property, stateful, contract, inventory, snapshot, copies manifest, fixture parity |
| Q7 | Does it need CI context beyond a diff (replay all migrations on an empty DB, generate must be empty)? | CI workflow, triggered also on push to the default branch | L3: CI replay |
| Q8 | Is it about an agent's tool call (command text, path, tool name, parameters) with a clear grant? | Guard rule | L2: agent-guard |
| Q9 | Does it need conversation context (owner approval)? | Guard that reads the transcript for a structured answer, plus a proposal template | L2: guard plus owner-gate protocol |
| Q10 | None of the above: only judgment (taste, product choice, tone, reasoning order)? | Prose, shortened, with the reason it cannot be a check; add a cheap partial if one exists | L4 |

The false-positive test, applied to the first YES: write five legitimate snippets the rule must not flag and five near-miss violations it must flag. If you cannot write the legitimate five, the question was answered too eagerly; fall through to the next question or narrow the scope. A check that cannot pass this test costs more trust than it earns (section 8).

## 3. Tie-breakers

- Highest level that works without false positives. A type beats a lint rule; a lint rule beats a test; a test beats prose.
- Allow-list over deny-list. "Only these modules may import X" and "border-radius may only be a token" stay correct when new syntax appears; a deny-list needs a new entry for every new spelling.
- Both layers for high risk. A guard on the agent's command is a speed bump; pair it with a lower layer the agent cannot talk to (read-only database role, IAM, an approval-hash wrapper).
- One rule per correction. Do not bundle three corrections into one check; each needs its own message, test and baseline line.
- Scope each rule and enable it in EVERY consumer the scope names. A rule enabled in one repo is still prose in the others.
- A check never designs a schema. Schema design is an owner gate; checks only enforce conventions the owner already chose.
- If the existing code violates a prose rule, decide first: fix the doc or freeze the code. Never ship a rule and a contradicting codebase side by side.
- Fix instead of freeze when a rule has about 20 hits or fewer; freezing is for rules whose legacy would otherwise block the rollout.
- Count debt honestly: record the real number, set the ceiling to it, lower the ceiling on every fix.

## 4. Forty worked examples

Each entry: the rule as the owner meant it, level and mechanism, detection sketch, the message, legacy handling, the bypass to close, origin. Examples marked "(project policy)" illustrate a mechanism with one team's policy; the policy itself is not advice.

### 1. Never use `useEffect` in product code

- Rule: components never call the effect hook directly; the problem class (effects used as glue) is removed, not reviewed.
- Level: L1 + L2. Ban the hook in product code and allow it only inside the framework's own wrapper APIs (for example one `useMountEffect` style wrapper in a shared folder).
- Detect: `no-restricted-syntax` or `no-restricted-imports` on the hook name for TS/JS, with an override that exempts the wrapper files. Match the import specifier too, so `import { useEffect as run }` and `React.useEffect` are both caught. Any other framework with a similar escape hatch: Semgrep or ast-grep on the call.
- Message: "Do not call useEffect in product code. Derive the value during render, handle it in an event handler, or use the shared wrapper <name> for mount-only work."
- Legacy: FREEZE per file and rule; new code starts at zero.
- Bypass to close: an alias on import, bracket access, a disable comment (counted as a violation by the ratchet), or exempting a whole folder (visible in the config snapshot).

Origin: the conference talk "All Code Is Slop (Except Mine)" bans the hook in product code and allows it only inside framework APIs; agents copy whatever looks established, so removing the category beats catching it in review.

### 2. Renderer code must not import main-thread code

- Rule: two execution contexts never import each other's source.
- Level: L1 + L2. Make the directory name carry the context (`main/`, `renderer/`, `shared/`), then forbid imports between the two with a dependency analyzer; shared contracts live in `shared/`.
- Detect: depcruise `forbidden` rules in both directions (`from.path ^src/renderer` to `^src/main`, and the reverse), plus `reachable: true` so an import chain counts; Python import-linter `forbidden` contract; Java ArchUnit `noClasses().that().resideInAPackage(..)`; Go `internal/` and go-arch-lint `deps`. Type-only imports may be allowed because they erase at runtime; decide once and write it in the rule comment.
- Message (the depcruise `comment` field): "Renderer code cannot import main-process code. Move the shared type or function to src/shared and import it from there."
- Legacy: FREEZE through the depcruise adapter baseline.
- Bypass to close: dynamic `import()` with a computed string (not seen by static analysis), path aliases that hide the folder (resolve aliases in the analyzer config), and a rule with a typo that matches no files (fail on zero matches).

Origin: the talk's directory-as-architecture example, where agents kept importing main-thread code into the renderer and caused jank; the fix was folder names plus a graph rule.

### 3. No `setTimeout` or `requestAnimationFrame` quick fixes

- Rule: imperative timers are not allowed as patches for ordering problems; use the framework's lifecycle, signals or debounce operators.
- Level: L2.
- Detect: a custom lint rule on calls whose callee resolves to the timer functions, including `window.`, `globalThis.`, `self.` and computed string access (`globalThis['setTimeout']`). Resolve member and computed access in one helper so aliasing through `window` does not escape. Off in spec files (a separate rule handles real sleeps in tests, example 26). Python: Semgrep on `time.sleep` in async code; Go: `forbidigo` on `time.Sleep` outside tests; JVM: Error Prone or Checkstyle on `Thread.sleep`.
- Message: "Do not use timers to wait for rendering. Use a lifecycle hook, afterNextRender, signals or computed values, or an RxJS debounceTime/delay/timer with takeUntilDestroyed."
- Legacy: FREEZE (423 calls in the origin repo).
- Bypass to close: `const t = setTimeout; t(...)` (an alias; listed as NOT detected), microtask hops (`queueMicrotask`, `Promise.resolve().then`) which need their own rule scoped to component classes by decorator depth.

Origin: agents patched architecture clashes with timers and wrote long comments justifying them; timers spread and performance degraded, so the talk banned them and the message names the real mechanism.

### 4. Do not write justification comments for hacks

- Rule: comments are not an escape hatch; a workaround is fixed at the root or removed.
- Level: L2 + L4. Count every suppression directive as a violation, count unused ones too, and make the lint message name the root-cause fix. Prose keeps one line saying why comments are an escape hatch.
- Detect: pseudo-rules `disable-directive` and `unused-disable-directive` in the JS-family adapters; Stylelint `ignoreDisables: true`; Python `# noqa` and `# type: ignore` via ruff `RUF100` for unused ones (verify rule id) and a pattern rule for the rest; Go `//nolint` via `nolintlint`; Rust `#[expect(lint, reason = "...")]` instead of `#[allow]` so a stale suppression fails.
- Message: "Do not add a disable comment. Fix the root cause the rule names. If the rule is wrong for this file, change the rule in the lint config in a reviewed diff."
- Legacy: FREEZE the existing directives; new ones are regressions.
- Bypass to close: excluding the folder in the lint config (config snapshot), `eslint-disable-next-line` variants (all matched by the directive scan), and an allowlist entry with no reason.

Origin: the talk bans almost all comments because they go stale, humans do not read them and they give agents an escape hatch; the kit counted `eslint-disable`, `stylelint-disable`, `tflint-ignore` and `trivy:ignore` as findings and surfaced 13 dead directives.

### 5. Never push unless asked

- Rule: the agent pushes only when the person typed a request for it in the latest message.
- Level: L2 guard (Q8).
- Detect: a `shell-verb` rule on `git push` with a git-prefix regex that also matches `git.exe`, `git -C x push`, `git -c k=v push`; grant window `last-message`, phrase `\bpush\b` plus localized variants; the slash command that wraps push counts because its command name is kept in the grant window.
- Message: "Push only when the user asks in this message. Use <sanctioned push command> and wait for the user's request."
- Legacy: none (ENFORCE).
- Bypass to close: `eval`, `bash -c "git push"`, variable indirection and scripts that run git inside are NOT seen (documented residual); containment lives in the remote: branch protection, credentials without write access to protected branches, required CI.

Origin: a prose "never push" rule written for agents was turned into a tool-call deny that reads only typed human messages, never tool results or subagent text.

### 6. Never commit unless asked

- Rule: no commits without a request; one request covers the work stream.
- Level: L2 guard.
- Detect: `shell-verb` rule on `git commit`; grant window `session` (any typed user message in the whole session asks for commits), negation-aware so "do not commit anything" is not consent (a hit is ignored when a negation word precedes it within about three words).
- Message: "Commit only when the user asks. Ask first, or stage the files and report."
- Legacy: none (ENFORCE).
- Bypass to close: `git commit-tree`, `git merge` that records a commit, scripts that commit; state the residual and rely on the commit-msg guard (example 29) for what lands.

Origin: commit consent is the deliberate session-wide exception among otherwise last-message grants, because one request covers a whole stream of work; the first version read "don't commit" as a request and was fixed with negation handling.

### 7. Never use the production admin database user

- Rule: reads use a read-only role; the master user needs an explicit request in the same message.
- Level: L2 guard plus lower layers (Q8 + defense in depth).
- Detect: a `shell-regex` rule over the heredoc-stripped command but NOT quote-stripped (the secret id usually sits inside quotes) matching the admin user name, the wrapper script, the managed-secret id and migration credential env names; grant window `last-message` with phrase combining "admin" and a database word.
- Message: "Use the read-only database role for reads. Admin access needs the user's explicit request in this message, and every write shows its exact SQL first."
- Legacy: none (ENFORCE).
- Bypass to close: the agent reading the secret through another tool, an ORM script that connects as admin, `eval`. Lower layers: a read-only role granted only the columns needed, IAM that denies the secret to the agent's role, encrypted columns readable only through service methods.

Origin: the guard is a speed bump; the real controls are the read-only role and IAM. Encrypted fields never leave through raw SQL because the role has no grant on those columns.

### 8. Infrastructure only through the IaC wrapper

- Rule: infrastructure changes go through one reviewed wrapper with a plan-hash approval; the cloud CLI is for read-only inspection and operational verbs.
- Level: L2 guard plus wrapper plus IAM.
- Detect: deny `apply|destroy|import|taint|untaint|force-unlock|state rm|mv|push` of the IaC tool (options such as `-chdir=` allowed before the verb) unless the wrapper name appears in the command; deny `cdk deploy|destroy|bootstrap`; for the cloud CLI use an allowlist model: tokenize, find the service and verb, deny when the service is infrastructure AND the verb is mutating AND the pair is not on a short list of operational pairs (run-task, send-command, put-secret-value, create-invalidation, put-object, start-execution). Wrapper: resolves the account from live credentials, rejects flags (`-auto-approve`, `-target`, `-var`, `-lock=false`), plans into a private temp dir, refuses any delete or replace, prints a plan hash over sorted lines `address|actions|import|changed attribute names`, and applies only when the owner's approval carries the same hash.
- Message: "Infrastructure changes go through <wrapper>. Edit the layer, run plan until it says no changes, then ask the owner to approve the printed plan hash."
- Legacy: none (ENFORCE).
- Bypass to close: a human-only bypass env var read at process start; no emergency exception path (an exception documented in prose is where a gate fails). State that the hash pins attribute names, not values.

Origin: a denylist of mutating verbs over an allowlist of operational verbs replaced a first version that blocked harmless verbs such as execute-command and invalidation.

### 9. Two payment systems must never mix

- Rule: three money flows use three separate rails; a flow never falls back to another rail.
- Level: L1 + L2 + L3.
- Detect: L1 one type per rail with the legacy member absent from the type, so using it is a compile error (add a probe spec that proves the refusal). L2 boundary rules in both directions with `reachable: true`, plus an allowlist-shaped rule ("only these controller modules may expose the legacy rail"), plus a lint rule banning the legacy string literal in consumer-facing folders. L3 a shared JSON vocabulary fixture that every repo compares against its enum values.
- Message: "This flow may only use the rails in PayRail. The legacy bank-transfer rail belongs to payouts; import from the payouts module there, never from here."
- Legacy: FREEZE literals the server API itself defines (never renamed in the baseline).
- Bypass to close: a new spelling of the literal, a type-only import chain, a controller added in a new folder (the allowlist shape blocks it by default).

Origin: payment-rail separation was enforced as a union type of two literals, boundary rules for the rails among 18 in total, a lint ban in resident-facing folders and a fixture compared in three repos.

### 10. Money is integer cents, converted once at the boundary

- Rule: amounts are integer minor units end to end; text becomes cents in one strict parser.
- Level: L1 + L2 + L3.
- Detect: L1 one parser that accepts only a bigint, a safe-integer number or a string matching `^-?[0-9]+$`, then a minimum check and a maximum cap, with an error factory so each feature keeps its own error type; a second variant that allows zero for config fields; a decimal comma is refused, not guessed. L2 lint on `BigInt|Number|parseInt|parseFloat|unary +` applied to a value named like an amount (`/(?:Cents$|^amount)/i`), seeing through `!`, `as`, parentheses and `?.`, with the parser module exempted by override. L3 property tests (round trip, shape regex, string/number/bigint agree, conservation, bounds, monotonicity, reference model), 200 runs locally and 2000 in CI. Python: Semgrep on `float(` over `*_cents`; Go: `forbidigo` on `strconv.ParseFloat` in money packages; Rust: clippy `disallowed_types` for `f32/f64` in money crates; C#: BannedApiAnalyzers.
- Message: "Do not convert amounts with Number/BigInt/parseInt here. Call the shared strict cents parser (<name>) at the boundary."
- Legacy: FREEZE dozens of cast lines; migrate module by module.
- Bypass to close: renaming the variable away from the amount regex (heuristic, pair with the parser being the only convenient path), private copies of the parser (delete them).

Origin: a property suite found that bare `BigInt(" 12 ")`, `"+1"` and `"0x10"` were accepted as money; the fix was made once in the shared parser and enforced everywhere by the lint rule, which also deleted five private cents helpers in one client.

### 11. Border radius at most 4px

- Rule: every radius is the design token (at most 4px); only true circles stay round.
- Level: L1 + L2.
- Detect: Stylelint `declaration-property-value-allowed-list` for `border-radius` (an allow-list, so new syntax such as `calc` or `color-mix` fails by default) with a regex accepting token variables, `50%`, `0` and inherit/initial/unset; `postcss-html` so `style=""` attributes and `<style>` blocks are linted; a rule that closes inline `styles:` arrays in components. React Native or other UI code: a lint rule on numeric radius keys above the token (see through `as`, `!`, ternaries, `??`), with a true-circle exception for square views and a distinct message for a scaled token. L1: components accept token names only, and their `style` prop type rejects radius keys.
- Message: "Use the radius token (radii.sm / $border-radius-sm). Do not write a literal radius; only circles use 50%."
- Legacy: FREEZE (thousands of hits at introduction); the allow-list keeps new code at zero.
- Bypass to close: a styling path the linter does not read (inline styles, template style blocks, `styles` arrays, CSS-in-JS helpers), and a percentage other than `0%`/`50%`.

Origin: a design rule written as prose was converted into three checks plus a typed component prop; the web gate froze about 5,750 legacy hits on day one.

### 12. No hardcoded colors

- Rule: colors come from tokens only.
- Level: L2.
- Detect: Stylelint `color-no-hex`, `color-named: never`, and a `declaration-property-value-disallowed-list` for literal `rgb()/hsl()` in any property; on mobile or other UI code a rule over an ALLOWLIST of color style keys (`color`, `backgroundColor`, `border*Color`, `tintColor`, `shadowColor`, `fill`, `stroke`), not a `/Color$/` key regex (that flags enum values such as `groupColor: 'blue'`). Anchor the hex branch at the end of the string (a missing anchor flagged `'#feedback'`). `transparent` and `none` stay allowed; the theme folder that defines tokens is exempted by override. A companion rule bans hex-plus-alpha concatenation (`${color}18`) and points to a `withAlpha()` helper, flagging only plausible color names.
- Message: "Use a color token from the theme. For transparency use withAlpha(token, amount); do not concatenate hex digits."
- Legacy: FREEZE.
- Bypass to close: a color in a style key outside the allowlist (extend the list, with a test), named colors, and the token file's exemption growing.

Origin: false positives (`'#feedback'`, `'#cafe-menu'`, ids ending in hex-like digits) forced patch releases; every false positive became a rule test.

### 13. Schema naming and types

- Rule: timestamptz, uuid primary key, indexed foreign keys, explicit names, boolean prefixes, tenant column and so on.
- Level: L2 (21 rules over ORM decorators), preceded by a refactor.
- Detect: a custom lint plugin over entity decorators; Prisma schema through Semgrep on `.prisma`; Django, Alembic and Rails through migration linters (squawk for Postgres SQL, `strong_migrations` for Rails, `django-migration-linter`: verify availability before recommending); SQL files through squawk or sqlfluff in the `sarif` adapter. Write the implicit defaults explicitly FIRST (explicit column names, pinned FK names, explicit `onDelete`) so the strict rule does not change the generated SQL.
- Message: "Name this index idx_<table>_<columns> (uq_ for unique, FK_ for foreign keys) explicitly; implicit names cause drop-and-recreate churn."
- Legacy: FREEZE after the explicit-default refactor; fix-first for rules with about 20 hits.
- Bypass to close: names held in constants (NOT detected), columns inherited from a base class, and any decision that designs a table (that is an owner gate, example 14).

Origin: 129 relations got an explicit `NO ACTION` and every column an explicit snake_case name in a refactor that preceded the strict rules, so enabling them did not alter generated SQL.

### 14. A schema change needs the owner's approval of the exact design

- Rule: no table or column exists until the owner approved the exact design in the current conversation.
- Level: L2 guard plus process (Q9), OWNER GATE.
- Detect: deny the ORM's generate, create and revert commands, migration-generator scripts, and edits to entity decorators where the text actually changed (comment-only edits pass), unless the transcript holds a structured answer whose value is exactly `Approve as proposed` AND whose question text matches `table|schema|column|enum|index`, inside a TTL (2 hours). The proposal template covers table, purpose, why new, where it lives, relationships with `ON DELETE`, columns with naming precedent, indexes with the query each serves, enums, risks. Headless agents return the proposal ("blocked: needs owner schema approval"). CI replays all migrations on an empty database (example 32).
- Message: "Schema changes need the owner's approval. Present the proposal template, ask with the structured question, and proceed only on the exact answer Approve as proposed."
- Legacy: none.
- Bypass to close: raw DDL through a database client (covered by the database role, example 7), a hand-written migration file (guard the file write AND the generating command), an approval for an unrelated question (the question text must match).

Origin: the first version of the approval check accepted any answer containing the phrase, so approving "the plan for the docs" unlocked schema work; matching the question text fixed it.

### 15. Business limits live in code, not CHECK constraints

- Rule: the database holds structure only; limits and policies live in the DTO and service.
- Level: L2. This is an owner policy; another team may choose the opposite, so record the decision.
- Detect: TS: a lint rule on `@Check` decorators and raw `CHECK (` in migrations; Django `CheckConstraint`; Rails `add_check_constraint`; SQL files via Semgrep or a pattern rule.
- Message: "Put this limit in the DTO or service validation, not in a CHECK constraint. The schema holds types, NOT NULL, FK, UNIQUE and native enums only."
- Legacy: FREEZE existing constraints; new ones fail.
- Bypass to close: constraints created through raw SQL strings built at runtime (NOT detected), and triggers used as CHECK substitutes.

Origin: an owner rule that the schema holds structure only; the check is a single lint rule with a frozen baseline.

### 16. Migrations are schema only, never data

- Rule: backfills run as separate batched, idempotent scripts.
- Level: L2, scoped by a separate lint config to the migrations folder so the legacy folder is not judged by the main gate.
- Detect: flag `INSERT|UPDATE|DELETE` statements passed to the query runner (including statements behind leading SQL comments) and `manager.<write>()` calls; a scoped config enables only this rule on that folder. Other ORMs: Semgrep on migration files; Rails `data_migration` conventions.
- Message: "Migrations change schema only. Move the data change to a batched, idempotent script under scripts/ and run it on the local clone first."
- Legacy: FREEZE through a scope config (`--freeze-scope`).
- Bypass to close: a statement assembled in a variable, `COPY`, a function call that mutates data (NOT detected).

Origin: the migrations folder was legacy code the main gate ignores, so a scope config ran one rule over it with its own baseline.

### 17. A route marked public must be open at the gateway, and vice versa

- Rule: the application's public flag and the gateway's authorization setting agree in both directions.
- Level: L3 contract test between two sources (Q6).
- Detect: left source is a snapshot of every route the framework marks public, produced by a route walker; right source is the gateway's OpenAPI export (verb and path with no security requirement). Normalize both sides (strip the prefix, `{id}` and `:id` become `:p`, `{proxy+}` becomes `*`, skip OPTIONS and catch-all ANY). Compute mismatches in both directions, then split through a two-sided allowlist (`direction`, `route`, `reason`, `addedAt`) into `unlisted` (regressions) and `stale` (delete them).
- Message: "Route <verb path> is public in the app but protected at the gateway (or the reverse). Fix one side, or add an allowlist entry with a written reason."
- Legacy: CEILING/allowlist with reasons; the 30+ known machine routes are listed with one line each so they are visible, not hidden.
- Bypass to close: a missing checkout of the infrastructure repo must FAIL (fail loud); the explicit env var that skips it logs a warning and is itself tested; the export is a point-in-time capture, so refresh it.

Origin: unit tests passed while pre-login flows returned 401 in production, because a route was public in the framework but still behind the gateway authorizer.

### 18. Mutating chat routes must deny impersonation

- Rule: a session that impersonates a user cannot call mutating routes of a sensitive family.
- Level: L3 rules table plus snapshot.
- Detect: a route walker produces records with the decorator flag; a RULES table (`applies` regex over `VERB /path`, `exempt` list) states "every route matching this must carry the decorator"; a SNAPSHOT lists every route that carries it, one JSON object per line so diffs are reviewable. Both "new route violates policy" and "someone removed the decorator" fail.
- Message: "Route <verb path> matches the impersonation rule but lacks the deny decorator. Add it, or add an exemption with a reason. Never regenerate the snapshot to silence this."
- Legacy: stale exemptions fail (the list only shrinks).
- Bypass to close: regenerating the snapshot (hand-review its diff), routes registered outside the framework metadata (regex scan with an allowlist by file, snippet, count).

Origin: the decorator was the only write restriction on an impersonation session, so the inventory made every gap visible.

### 19. Every webhook and queue handler is idempotent

- Rule: duplicate delivery never repeats a side effect.
- Level: L1 + L3, CEILING.
- Detect: L1 a helper that claims by inserting a row keyed by the delivery's natural key and returns false on a unique violation (checked on both `error.code` and `error.driverError.code`, because the ORM wraps the driver error), rethrowing everything else so the provider retries. L3 an inventory: discovery finds machine-called public routes plus every queue consumer; registry rows carry a kind (claim-store, unique-key, natural-state, read-only, KNOWN_GAP) and a `how` of at least 10 characters; discovery must find more than 50 entries and include a canary (`POST /stripe/webhook`); KNOWN_GAP count must stay at or below a ceiling (61 at writing). Add stateful double-delivery tests that deliver each event twice in random order.
- Message: "Add a double-delivery test and change this entry's kind; never add a new KNOWN_GAP. Lower the ceiling when you close a gap."
- Legacy: CEILING at the measured number; about 40 percent of the entries were honest KNOWN_GAP rows.
- Bypass to close: a discoverer that silently finds nothing (canary plus minimum count), a `read-only` kind on a mutating verb (only GET allowed).

Origin: the mechanism did not fix idempotency; it made each gap visible, countable and non-growing.

### 20. Encrypted columns never leak through DTOs or ad-hoc SQL

- Rule: ciphertext columns are registered and unreachable from response shapes and scripts.
- Level: L3 + L1.
- Detect: the naming convention is the discovery key (`*_ciphertext`, `*_edk`, `*_encrypted_data_key`, `encrypted_*`). A spec parses every entity file with the language's AST, then asserts: every convention column is in the registry and every registry row still exists (no stale, no duplicate); no DTO, serializer, view, presenter or mapper file declares a registered property; no SQL script references one outside comments. Each check has a "the check can fail" mutation test with a temp-directory fixture. L1: a boundary rule so only the crypto services import the KMS client.
- Message: "Column <name> is encrypted. Register it in the registry and read it only through the crypto service; never put it in a DTO or SQL script."
- Legacy: two frozen allowlists, both ended EMPTY.
- Bypass to close: a renamed column that dodges the convention (heuristic; the import restriction is the architecture pairing).

Origin: name-pattern discovery catches the common regression, not an adversarial rename; the boundary rule covers the rest.

### 21. Residents never see another person's contact data

- Rule: response shapes readable by an ordinary user carry no one else's email, phone or address.
- Level: L3, AST scan against a frozen map.
- Detect: parse the response DTO files, collect property names matching `/email|phone|mobile|address/i`, compare with a per-family frozen map `{ClassName: [allowed props]}` where each entry carries a reason ("gated in the service", "about the caller only", "unverified, owner to review"). Families with an empty map must stay free of contact fields. Request-shape classes are skipped.
- Message: "Response class <name> gained a contact-like field <prop>. Remove it, or record why it is safe in the frozen map (gated, about the caller only, or unverified)."
- Legacy: FREEZE with honest reasons; "unverified" is a valid reason that keeps the freeze truthful.
- Bypass to close: a field renamed to something unrelated (NOT detected; name-based detection is a heuristic).

Origin: the freeze distinguishes Gated from Unverified so it does not claim more than was checked.

### 22. Auth tokens never in web storage

- Rule: tokens live in memory, secure cookies or the platform secure store.
- Level: L2 with a mobile twin; L1 is the real fix (do not store the token where script can read it).
- Detect: a lint rule on `getItem|setItem|removeItem` of `localStorage` and `sessionStorage`, also through `window.`, `globalThis.`, `self.`, computed members, `as`/`!`/parenthesis wrappers and direct property writes, when the key matches `/(id|access|refresh)_?token|cognito|jwt/i`. Mobile twin on the async storage API (inline or same-file const keys). Python, Go, JVM analogues: banned-API rules on the token-store calls.
- Message: "Do not store tokens in web storage. Keep them in memory or an httpOnly cookie, or use the secure token store."
- Legacy: one legacy-cleanup file may name the old keys, exempted by override.
- Bypass to close: key held in a variable, imported key constants, aliases (all listed as NOT detected).

Origin: the first release missed computed members, `self.`, `as` wrappers and direct property writes; a review found them and a patch release closed them.

### 23. Controllers do not touch the ORM or cloud SDKs

- Rule: controllers stay thin; persistence and cloud calls live in services.
- Level: L2 boundary rules (Q3).
- Detect: depcruise `controller-no-orm`, `controller-no-cloud-sdk` and `no-foreign-controller-import` (a controller is an entry point, never a dependency; use a capture group so `to.pathNot` can say "only its own module"); ArchUnit `noClasses().that().resideInAPackage("..controller..").should().dependOnClassesThat()...`; import-linter `layers`; go-arch-lint `deps`.
- Message: "Controllers must not import the ORM or a cloud SDK. Move this logic into a service and call the service."
- Legacy: FREEZE through the boundary baseline.
- Bypass to close: literal dots unescaped in the path regex (matched too much), runtime-loaded files, type-only imports counted wrongly.

Origin: eighteen named boundary rules each carry a long `comment` that says what to do instead; shared constants (`PRODUCTION`, `TEST_FILE`) keep exemptions visible.

### 24. Files copied between repos must stay identical

- Rule: an unavoidable copy has one reference and every copy equals it.
- Level: L3 copies manifest.
- Detect: manifest groups with `mode: whole-file` (digest after normalizing CRLF and trailing whitespace) or `extract` (regexes whose matched fragments are whitespace-squashed and hashed, for copies that legitimately differ elsewhere), optional `forbid[]` text that must not appear outside comments, and `discovery.fileName` that scans sibling repos for unlisted copies. Exit 2 on a setup error (a missing checkout) so it is distinguishable from drift (exit 1). It works only where siblings are checked out, so it runs in pre-push, not in a single-repo CI.
- Message: "File <path> differs from its reference <path>. Update every copy together, or add the new copy to the manifest."
- Legacy: list known groups with a `why`.
- Bypass to close: a copy that is not in the manifest (discovery by file name), a loose extract regex (the reference is itself checked for the fragments).

Origin: a credential signer was copied into 15 serverless functions and a voice service; drift in one copy was caught by hash.

### 25. Web and mobile design tokens stay in parity

- Rule: shared token values and names are identical across platforms, with written exceptions.
- Level: L3 contract.
- Detect: a shared JSON fixture copied into both repos; one repo pins its md5 in a test; CI runs `cmp` on the two copies; names come from the type checker (`ts.createProgram`, no build) rather than a regex; explicit lists for platform-only values and divergences, each divergence with a written reason.
- Message: "Token <name> differs between platforms. Change the fixture in BOTH repos, or add a divergence entry with a reason."
- Legacy: align shared values first, then add the test.
- Bypass to close: the timing limit (a PR touching both repos passes only after the other merges) is documented, not hidden.

Origin: the parity test found a dark-theme error color that failed the WCAG AA 4.5:1 contrast on web; the divergence was recorded with that reason.

### 26. Specs: no real sleeps, no focused or disabled tests, every test asserts

- Rule: tests are deterministic, run in full and check something.
- Level: L2 with spec-scoped overrides.
- Detect: `no-real-sleep` (timer call with a delay other than literal 0), `no-focused-tests`, `no-disabled-tests` (also `fit/fdescribe/xit/xdescribe` through the jasmine env), `expect-expect` with a list of assertion helper names (a helper that asserts MUST be named `expect*`), `no-conditional-expect`. Enabling the jest plugin turns on its whole correctness category, so turn every other rule off explicitly. Python: Semgrep on `@pytest.mark.skip`; Go: ratchet on `t.Skip`; JUnit: ratchet on `@Disabled`.
- Message: "Do not sleep in a spec. Use fake timers and advance the clock; assert something in every test."
- Legacy: FREEZE.
- Bypass to close: skipped tests hidden by renaming, an assertion helper not named to match.

Origin: two specs asserted a literal backspace so they could never fail; the rule exposed them.

### 27. Specs must not depend on order

- Rule: the suite passes in any order.
- Level: L3 seed matrix.
- Detect: the runner reads a seed env var (positive integer, otherwise error); the CI matrix runs two fixed seeds plus one random seed, prints the seed and the replay command; a suite-wide reset clears persisted state (local and session storage) before each test. Python `pytest-randomly`, Go `-shuffle`, JUnit random order extensions, RSpec `--order random` (verify flags per version). Make each seed leg a required check.
- Message: "Spec order dependence found with seed <n>. Fix the state leak (reset in beforeEach); do not retry. Replay with <command>."
- Legacy: fix the leak; do not freeze.
- Bypass to close: retrying flaky specs, a random leg that does not print its seed.

Origin: an identity hint left in storage made one dashboard spec fail only under one fixed seed; the fix was a suite-wide reset.

### 28. Every screen is in the feature map and every guard is classified

- Rule: the map of screens per user type matches the routes; every access guard is classified; parity decisions carry reasons.
- Level: L3 (architecture of knowledge plus check).
- Detect: an AST route extractor with blind-spot guards (a second routes array in one file, a routes file no lazy loader reaches, duplicate keys; mobile: alias `.Screen`, destructured `Screen`, a navigator in a `.ts` file); a GUARDS table that fails on an unclassified guard; declared user types must be a subset of the audience the guards enforce; reason codes for "no twin on the other platform", where `planned` and `real-gap` require a ticket id; `maxEntries` must equal the entry count; the sibling repo's map is REQUIRED through an explicit flag (without it the check silently skips).
- Message: "Screen <id> has no feature-map entry. Run `find <name>`, add the entry, and classify the guard in the GUARDS table."
- Legacy: baselines for undecided parity and uncovered ids, capped and shrinking.
- Bypass to close: extractor blind spots (count raw tokens versus extracted tags and fail on mismatch).

Origin: the access check found a real product bug where a billing screen was hidden from one membership type on web.

### 29. No AI attribution in commits; house subject format

- Rule: commit messages carry no AI trailers or "Generated with" lines, and follow one subject format.
- Level: L2 git hook, zero baseline by construction (history is not rewritten).
- Detect: a `commit-msg` hook rejects, case-insensitively and per line, trailers (`Co-Authored-By|Co-Developed-by|Assisted-by|Generated-by`) naming AI vendors or tools, attribution lines (with or without emoji), and vendor tool URLs; a human co-author is allowed; `#` comment lines are ignored; git automatic messages (Merge, Revert, fixup!, squash!, amend!) pass. The subject regex (optional ticket prefix and suffix, gitmoji or shortcode, conventional type) is a swap-in value.
- Message: "Remove the AI attribution line from the commit message. Use the format <type>(<scope>): <subject>."
- Legacy: none.
- Bypass to close: `--no-verify` skips every hook; add a CI check over the PR's commit messages and a guard rule that denies `--no-verify` (a documented extension).

Origin: the hook shipped with a real `git commit` test; a CI check on PR bodies remained an optional follow-up.

### 30. No em dash anywhere

- Rule: a forbidden character never appears in any text file.
- Level: L2 + guard.
- Detect: the `pattern` adapter over every tracked and untracked non-ignored file (`roots: ["."]`), one rule id and one shared scan loop so there is a single baseline vocabulary; never scan generated, minified, lockfile, vendored or the gate's own baseline and snapshot files. For lint-plugin languages also a rule that scans raw source text once per file instead of visiting node kinds. A guard rule on edits: the new text may not contain more of the character than the old text (a "baseline that only shrinks" for edits).
- Message: "Replace the em dash with a comma, colon, parentheses or a new sentence."
- Legacy: FREEZE, then clean in slices with tests.
- Bypass to close: a folder that is not a git repo (run the adapter from a mirror), `MultiEdit` edit lists (handle every edit shape).

Origin: the first rule built from an owner correction; an automated cleanup turned the unicode escape for the dash inside a regex into the literal digits 2014 and silently broke imports, so bulk rewrites need tests on the rewritten strings.

### 31. No literal account ids in IaC

- Rule: environment-specific literals (account ids, hostnames, ARNs) come from variables.
- Level: L2 regex ratchet (Q4).
- Detect: pure text analysis of the IaC files: a 12-digit run not inside a longer alphanumeric token (hex ids and validation names are not matches), comments stripped by a quote-aware stripper, import and external-account files exempt (a literal there is by nature). Baseline per file with a comment per entry and a `maxTotal` that must equal the sum of entries; `--strict` in CI also fails on stale entries.
- Message: "Do not hard-code the account id. Use var.account_id (or the equivalent) so the layer works in every account."
- Legacy: FREEZE (80 hits, concentrated in two layers).
- Bypass to close: raising `maxTotal` (a visible edit that guard-baseline also rejects), ids split across string pieces (NOT detected).

Origin: 150 lines of script plus a 125-line test make a ratchet for anything you can count with a regex.

### 32. Migrations must replay on an empty database of the production major

- Rule: the whole migration chain builds from nothing and leaves no drift.
- Level: L3 CI replay (Q7).
- Detect: a workflow that installs the SAME database major as production, runs the migration guard in `ci` mode, runs a from-scratch replay, then runs the migrations on a fresh database and a `generate --check` that exits 1 and prints the SQL when entities still differ (it writes no file). Trigger on pull requests AND on push to the default branch with path filters; the base sha falls back to the event's `before`; a concurrency group cancels superseded runs.
- Message: "Entities differ from the migrated schema. The printed SQL is the drift; fix the entity or ask the owner (schema gate) before any migration is written."
- Legacy: none.
- Bypass to close: a CI job that runs only on pull requests does not protect a team that pushes to the default branch.

Origin: the pull-request-only workflow was the gap; adding the push trigger is the lesson.

### 33. Query memory before a task; reply language; tone

- Rule: process and communication preferences.
- Level: L4, PROSE.
- Reason sentence (paste next to the rule): "Prose because it is judgment about what to look up and how to speak, not an observable tool call with a grant."
- Cheap partial: a one-line instruction in the always-loaded file, plus the Stop gate or a reviewer lens if a missed lookup caused a real incident. Do not build a hook for preference.
- Legacy: not applicable.
- Bypass to close: not applicable; the cost of a miss is low and a hook here would be deleted (anti-example A1).

Origin: the guard's rule table recorded which rules stayed prose (language, tone, "query memory first", symbol navigation before text search, token economy) and why.

### 34. Agents must not edit hooks or settings

- Rule: only a human edits the guard, its rules and the harness settings.
- Level: L2 guard in three layers.
- Detect: layer 1, `permissions.deny` Edit entries for the hooks folder and the settings files (native, applies even when the hook fails); layer 2, a guard rule on write verbs aimed at those paths (redirects, tee, `sed -i`, `Set-Content`, `rm`, `cp`, `mv`) AND on the file tools (`Write`, `MultiEdit`, `NotebookEdit`, filesystem MCP writes) after path normalization; layer 3, a human-only bypass env var read at process start, so the agent cannot set it mid-session. Run the path rule on the heredoc-stripped command so text that merely mentions the path passes. Deliver guard fixes as a patch directory plus an installer that backs up, copies, runs the tests and restores on failure.
- Message: "Hooks and settings are protected. Ask the user to apply this change, or to start a session with the documented bypass."
- Legacy: none.
- Bypass to close: edits through a tool the rule list does not know (keep the tool list current), orphan hook files that are not registered (audit registration, see pitfall P72).

Origin: the first version denied a heredoc whose body merely mentioned a protected path, because the rule ran on the raw command.

### 35. Subagents always use the mandated model (project policy)

- Rule: delegated work runs on one named model unless the user asks otherwise in that message.
- Level: L2 guard (an `agent-model` rule).
- Detect: calls to the delegation tools must pass the model explicitly; a `fork` style call is allowed only when the session model matches (it inherits the session model and ignores the parameter); workflow scripts that spawn agents must contain the model literal and no other model literal. Grant: the latest typed message names another model.
- Message: "Pass model: <mandated model> explicitly on every delegated call. A fork only runs on the session model, so use a named agent instead."
- Legacy: none.
- Bypass to close: model set by an agent definition file (check those too), a harness default that changes silently.

Origin: a cost policy turned into a tool-parameter check; this is a policy example, not a recommendation of any model.

### 36. Deploy scripts run lint, vendor verify, baseline guard and tests before any cloud call

- Rule: nothing uploads code to a shared environment from a tree that has not passed the gate.
- Level: L2 (preflight) with CI as the layer that cannot be skipped.
- Detect: a `preflight.sh` sourced by every script that uploads code; it runs lint, the vendored-kit verification, the baseline guard against the default branch and the unit tests, then writes a marker bound to a sha256 of HEAD plus status plus diff (a plain `DONE=1` is forgeable and stale), with a RUNNING nesting guard and a post-check that the tree did not change. Define the gate by what the script DOES (uploads code), not by its filename (create and bootstrap scripts also upload). Add an automated check that every script calling the upload command sources the preflight; that check was the missing piece.
- Message: "Run through preflight: source scripts/preflight.sh before any cloud call, and do not set a skip marker by hand."
- Legacy: list scripts that do not yet source it as known gaps.
- Bypass to close: a deliberate bypass (the marker blocks accidents, not intent); layer a CI check behind it.

Origin: the first preflight covered only `deploy-*` scripts, then create and bootstrap scripts turned out to upload code too.

### 37. Dev servers only through the one service CLI (project policy)

- Rule: starting, stopping and checking local services goes through one idempotent platform.
- Level: L2 guard.
- Detect: deny raw start commands (`ng serve`, `nest start`, `npm run start*`, tunnel and listener commands, `docker compose up`) unless the wrapper name appears in the command; the wrapper collapses concurrent starts into one spawn, auto-starts dependencies and applies resource caps.
- Message: "Start local services with <service CLI> start <name>; do not run the raw command."
- Legacy: none.
- Bypass to close: first check the wrapper exists in this checkout (a documented gate that is absent is pitfall P47); allow the raw command for an explicitly requested opt-in rig.

Origin: two agents starting the same service at once produced double spawns; the wrapper made it idempotent.

### 38. Edit only inside a per-task workspace (project policy)

- Rule: several agents work in one folder, so each task edits its own workspace, never the main checkout.
- Level: L2 guard plus tool.
- Detect: a `path-write` rule denying edits whose path is inside a main checkout when the workspace config exists, with a typed human grant; a workspace tool creating one worktree per repo on a task branch with its own ports, database clone and containers, with `sync` (rebase), `merge` (fast-forward only), `remove` (never forced without a yes) and `adopt` (move accidental main-checkout edits, listing only the task's paths); a rule denying package installs when the nearest `node_modules` is a symlink or junction (`lstat`), because installing through it rewrites the main checkout's dependencies; branch creation exempt only when the command names the workspace tool.
- Message: "Edit inside the task workspace <path>. Create one with <tool> create <name>, or move this edit with <tool> adopt."
- Legacy: none.
- Bypass to close: test the tool's delete paths first (a recursive delete that follows a junction destroyed the target), and note that the workspace database is a clone but its migration is what ships.

Origin: isolation removed shared ports, shared databases and branch collisions, and introduced its own failures (junctioned dependencies, rebases under file watchers).

### 39. Notification or call ordering across devices must be correct

- Rule: ordering and state across devices follows a stated model.
- Level: L3 formal, DEFER.
- Detect: a TLA+ model of that one flow with a runner script and a CI job; require an injected-bug proof (mutate the spec with a known ordering bug and show the checker finds it) and a conformance step (trace validation or code-linked checks), because a passing model says nothing about the code. Start only when a real ordering bug appears.
- Message: "Ordering model <name> has a counterexample: replay the trace and fix the flow, not the spec."
- Legacy: none.
- Bypass to close: a spec that mirrors a textbook algorithm without the implementation's details (the passing model is not evidence).

Origin: the step was explicitly deferred with a trigger ("start it when an ordering bug shows up"); research found a model passed the checker while mostly mirroring the textbook.

### 40. iOS audio session has one owner

- Rule: one native subsystem owns the audio session; no other module touches it.
- Level: L3 pin test.
- Detect: a source-level test that reads the feature tree and asserts the import allowlist (only one file may import the audio library, and only two of its functions), and pins the sha256 of the native patch file; changing the patch or the library version requires re-validation on a device and updating the hash in the same change.
- Message: "The audio session has one owner. Do not import <library> here; if you must change the native patch, re-validate on a device and update the pinned hash."
- Legacy: none.
- Bypass to close: updating the hash without re-validating (a human step; the pin forces a visible diff).

Origin: a prose rule that cannot be unit tested became a content and hash pin that fails until a human re-validates.

## 5. Anti-examples (do not enforce)

- A1. Preferences. Reply tone, naming taste, a favorite import order. The official guidance is explicit: if a hook encodes only a preference, delete it. A hook for taste gets worked around or disabled and teaches the agent that rules are optional.
- A2. Third-party-required patterns. A vendor-mandated header or a library's required call is not a violation. Freeze it in the baseline with a written reason or put it in an allowlist with a reason; do not rename around it.
- A3. A rule that existing code violates en masse. Decide first: fix the doc or freeze the code. A rule that 64 files break is a contradiction, and workers read the prose and the code and learn that the rule is optional.
- A4. A name-pattern heuristic sold as a guarantee. PII by field-name regex, encrypted columns by suffix: they catch the common regression, not an adversarial rename. Pair them with architecture (only one module can reach the secret) and say so in the file.
- A5. A warn-level rule. Some tools never baseline warnings, and a warning is prose. Every enforced rule is an error.
- A6. A big-bang text ban. `BigInt` on a database-read string is legitimate; banning it everywhere makes noise. Freeze, narrow the rule, then clean module by module.
- A7. A check that designs. A lint rule that decides a table's shape or a product's look moves a decision from the owner to the tool. Enforce conventions the owner already chose.
- A8. An LLM judge in the gate. A check must be deterministic; "does this code look clean" belongs to the separate reviewer pass, not to a gate that blocks commits.
- A9. A rule with a justification escape hatch. Suppression comments without a counter, expiry or approver will be used to justify the wrong thing. Count them as violations.
- A10. Automating on top of a slop loop. Add the rule for new code first, then clean old code, then automate. A factory over a bad inner loop produces more bad code.

## 6. Stays prose: examples with the reason sentence

Each prose rule carries the reason it cannot be a check, in the rule table's last column.

| Rule | Reason it stays prose | Cheap partial |
|---|---|---|
| Reply in the user's language | Judgment about audience, not an observable tool call | None; a reviewer lens may sample replies |
| Deliver only what was asked | Scope is a product judgment | A diff-size note in the reviewer lens |
| Query project memory before a task | Whether a lookup was useful is not observable | A first-step line in the always-loaded file |
| Prefer symbol navigation over text search | A style of working; both tools are legitimate | A plugin or LSP setup, not a hook |
| Critical-partner posture | Tone and independence, not a command | None |
| Token economy (worker caps, no repeat review rounds) | A budget judgment that depends on the task | A cost line the orchestrator prints before fan-out |
| Choose between two conflicting formats | An owner decision | Record the decision, then enforce it (example 29) |
| Product and visual taste | An owner decision | Enforce only the parts the owner turned into tokens |

## 7. Cheap partials for prose rules

When a rule must stay prose, still add the cheapest partial that exists:

- A path-scoped rule file that loads only when matching files open, so the prose arrives exactly when it applies.
- A pointer in the rule table (`Enforced by <check>; reason if prose: <sentence>`) so the next reader knows the status.
- A reviewer lens: one of the `pyramid-reviewer` lenses asks the specific question on every diff.
- A Stop gate that runs the one deterministic command that approximates the rule (the typecheck, the related tests).
- A counted pattern ratchet for the observable fragment (for example a regex for the word "TODO" in changed files) while the judgment part stays prose.

## 8. The false-positive budget

A rule that cries wolf gets disabled or worked around, and then it protects nothing. Spend the budget deliberately:

- Before enabling, list five legitimate snippets and five near-miss violations; both lists become the rule's test cases.
- Anchor patterns (end anchors, word boundaries), prefer allowlists of keys over regexes on key names, and exempt sanctioned owner files by an explicit override, never by loosening the rule.
- Every false positive found after release gets a test and a patch release the same day. Expect a `.1` release after any new rule.
- Write the "NOT detected" list in the rule's README entry. An honest hole costs less than a false sense of safety.
- Track false positives per rule. Two in a month means narrow the rule or move it to a higher level (a type or an architecture rule has no false positives by construction).
- Never fix a false positive by adding a disable comment to consumer code; fix the rule.

## 9. One-page flowchart as text

```
Rule in hand
 |
 +-- Q1 Can the state be made impossible (type, API, visibility, default-deny)?
 |      YES -> build it, add a does-not-compile probe            -> L1   (+ L2 for legacy callers)
 |
 +-- Q2 Visible in one file's syntax?          YES -> lint rule + rule tester          -> L2
 +-- Q3 An import or dependency relation?      YES -> boundary rule (allowlist shape)  -> L1/L2
 +-- Q4 Countable text or regex, any file?     YES -> pattern ratchet + maxTotal       -> L2
 +-- Q5 About the diff, commit or baseline?    YES -> guard-baseline / commit-msg      -> L2
 +-- Q6 About behavior or parity of 2 sources? YES -> property/contract/inventory test -> L3
 +-- Q7 Needs CI context beyond a diff?        YES -> CI workflow (also on push)       -> L3
 +-- Q8 About an agent tool call with a grant? YES -> guard rule (+ lower layer)       -> L2
 +-- Q9 Needs the owner's answer?              YES -> guard + proposal template        -> L2 + owner gate
 +-- Q10 Only judgment?                        YES -> short prose + reason + partial   -> L4
 |
 v
 False-positive test (5 legit + 5 near-miss) passes?  NO -> fall through to the next question or narrow scope
 Legacy?  ~20 or fewer: fix now | more: freeze in the shrink-only baseline | countable gap list: ceiling
 Risk high?  add the defense-in-depth partner (read-only role, IAM, approval-hash wrapper, branch protection)
 Prove it can fail, replace the prose with one pointer line, add the rule-table row.
```
