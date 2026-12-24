# Rule pattern catalog: generic detection per ecosystem

When to read this: you know WHAT to enforce (see `decision-table.md`) and need to know HOW to detect it in the repo's language. Find the family, copy the entry, adapt the names. Every entry lists the level, why it matters, detection per ecosystem, the message to print (what to write instead), the cases it does NOT detect, how to handle legacy, and an origin note. Appendix A maps the rule families of a real production kit onto these entries.

## 0. How to read an entry

Level: L1 types and architecture, L2 deterministic checks, L3 verification, L4 prose (see `pyramid-and-principles.md`).

Ecosystem labels: TS/JS, Python, Go, Java/Kotlin, Ruby, Rust, C#, IaC (Terraform and OpenTofu), any. "any" means one of three language-agnostic engines: Semgrep (YAML rules, runs everywhere, supports a baseline commit), ast-grep (YAML rules over a tree-sitter AST) or the kit's `pattern` adapter (regex rules with a per-file baseline and `maxTotal`). A tool named with "verify" after it is recalled from memory; confirm the rule id or flag against the current docs before you write it into a config (see `ecosystem-matrix.md`, which labels what is unverified).

Every rule below follows the same four conventions:

1. The message says what to write instead, in the imperative, and names the sanctioned helper, module or command. Agents copy the fix literally.
2. The entry lists "NOT detected" holes honestly. A heuristic with a documented hole is safe; one without is a trap.
3. Legacy is handled by the ratchet (freeze, never raise), fixed first when it is about 20 hits or fewer, or capped by a ceiling when it is a countable gap list.
4. A rule scoped to a folder is enabled in EVERY consumer the scope names, and every sanctioned owner file is an explicit override, never a loosening of the rule.

Minimal `pattern` adapter rule (valid against the kit config schema; use it for any text that has no AST in your stack):

```json
{
  "adapter": "pattern",
  "roots": ["."],
  "baseline": "trust-baseline.text.json",
  "rules": [
    {
      "id": "text/no-literal-account-id",
      "pattern": "(?<![A-Za-z0-9])[0-9]{12}(?![A-Za-z0-9])",
      "flags": "g",
      "include": ["**/*.tf"],
      "exclude": ["**/imports*.tf", "**/external*.tf"],
      "stripComments": "auto",
      "message": "Do not hard-code an account id.",
      "help": "Use var.account_id so the layer works in every account."
    }
  ]
}
```

## 1. Security and secrets

#### SEC-1. Secret literal fallback

**Statement.** A secret, key or password is never read with a literal default (`env.SECRET ?? 'literal'`, `config.get('X', 'literal')`). **Level.** L2. **Why.** A fallback on a source of truth turns a missing secret into a silent, shared, guessable value that reaches production.
- TS/JS: custom lint rule on `??`, `||` and default arguments where the left side is a secret-looking name (`process.env.X`, `config.get('X', ...)`).
- Python: ruff `S105`, `S106`, `S107` (hardcoded password string, argument, default) plus a Semgrep rule for `os.environ.get(k, 'literal')`.
- Go: `gosec` G101 plus `forbidigo` on `os.Getenv` with a fallback helper.
- Java/Kotlin: Error Prone or SpotBugs with the find-sec-bugs plugin for hard-coded credentials (verify the bug ids), plus a Checkstyle `RegexpSingleline`; detekt `ForbiddenMethodCall`.
- Ruby / Rust / C#: RuboCop custom cop or Semgrep on `ENV.fetch('X', 'literal')`; clippy `disallowed_methods` on `std::env::var(..).unwrap_or`; Roslyn analyzer or Semgrep on `GetEnvironmentVariable(..) ?? "literal"`.
- IaC: Checkov or Trivy secret checks; a Conftest policy on literal `default` values of secret variables.
- any: Semgrep with a name regex on the variable.
- Message: "Do not fall back to a literal for a secret. Fail fast: read it with requireEnv()/getOrThrow() so a missing value stops the process."
- NOT detected: the name held in a constant or built at runtime; a fallback inside a helper the rule does not know.
- Legacy: fix-first (counts were 1 to 4 per repo); a fix often exposes a real fail-open default.

Origin: a rule on `?? 'literal'` for secret-looking names turned several silent fallbacks into fail-fast reads; a hard-coded reviewer password default became fail-closed.

#### SEC-2. Static shared keys for service-to-service calls

**Statement.** Services authenticate to each other with signed requests from their own cloud identity, never a shared static key header. **Level.** L1 (the fix) plus L2 (the ban). **Why.** A shared key cannot be rotated per caller, leaks into logs and env files, and one leak compromises every caller.
- TS/JS: lint rule on header names of `x-api-key` style in HTTP client calls; L1: sign an identity request with the caller's role and allowlist roles on the server.
- Python: Semgrep on `headers={"x-api-key": ...}` and `requests` calls; Go: `forbidigo` or a Semgrep rule on `Header.Set("X-Api-Key"`.
- Java/Kotlin: Checkstyle `RegexpSingleline` on the header literal; ArchUnit so only the signing module builds auth headers.
- Ruby / Rust / C#: Semgrep rule per HTTP client; Roslyn banned-symbol list for the header constant.
- IaC: a Conftest policy that no Lambda or task definition carries a variable named like an API key for a first-party caller.
- any: Semgrep or the pattern adapter over config and source.
- Message: "Do not add a static key header. Sign the request with the caller's IAM role (STS GetCallerIdentity) and add the role to the server allowlist."
- NOT detected: the header name in a variable; keys passed as query parameters.
- Legacy: freeze third-party-required headers with a written reason (a vendor-mandated key header is not a violation).

Origin: a security audit replaced static keys with IAM-signed requests across serverless functions and a voice service; four hits for a vendor-required header stayed frozen on purpose.

#### SEC-3. Auth tokens in web or mobile storage

**Statement.** Tokens never go to `localStorage`, `sessionStorage` or async storage. **Level.** L2 (and L1: do not store them where script can read them). **Why.** Any script on the page, including an injected one, reads web storage.
- TS/JS: lint rule on get/set/remove/merge of the storage APIs with a token-like key (`/(id|access|refresh)_?token|cognito|jwt/i`), also through `window.`, `globalThis.`, `self.`, computed members, `as`/`!`/parenthesis wrappers and direct property writes (`localStorage.token = x`); a mobile twin for the async storage API (inline or same-file const keys).
- Python / Go / Java/Kotlin: not applicable to browser storage; the analogue is a banned-API rule on writing tokens to files, cookies without `HttpOnly`, or logs (Semgrep).
- Ruby / Rust / C#: Semgrep on cookie creation without `httponly` and on token logging.
- IaC: n/a. any: Semgrep with storage API patterns for frameworks without a lint plugin.
- Message: "Do not store tokens in web storage. Keep them in memory or an httpOnly cookie; on mobile use the secure token store."
- NOT detected: the key in a variable, aliases of the storage object, imported key constants.
- Legacy: exempt the one legacy-cleanup file that names the old keys, by override.

Origin: the first release missed computed members, `self.`, wrappers and property writes; an adversarial review found them and a patch release closed them the same week.

#### SEC-4. Unsafe HTML bypass

**Statement.** The framework's sanitizer bypass (`bypassSecurityTrust*`, `dangerouslySetInnerHTML`, `innerHTML`, `v-html`) appears in exactly one blessed wrapper. **Level.** L2. **Why.** Each bypass is an XSS decision; one wrapper makes the decision reviewable.
- TS/JS: `no-restricted-syntax` or a custom rule on any member reference (calls, optional calls, computed string members, bare references); an override exempts the one wrapper service.
- Python: Semgrep on `mark_safe`, `Markup(`, `|safe`; Go: Semgrep or `gosec` G203 (verify) on `template.HTML(`.
- Java/Kotlin: Semgrep on `setInnerHTML`-style APIs; Checkstyle `IllegalToken` for the call.
- Ruby / Rust / C#: RuboCop custom cop for `html_safe` and `raw`; Roslyn banned-symbol list for `HtmlString` construction from user input; Rust: clippy `disallowed_methods` for the unescaped render call.
- IaC: n/a. any: Semgrep, one rule per framework.
- Message: "Do not call the sanitizer bypass here. Pass the content through <SafeHtmlWrapper>, which is the only place allowed to bypass."
- NOT detected: method name in a variable, destructuring.
- Legacy: freeze; clean in a security-first slice.

Origin: one blessed wrapper service was exempted by an override; every other reference failed.

#### SEC-5. Encryption keys read outside the config module

**Statement.** Key material is read in one config module and nowhere else. **Level.** L2 plus L1. **Why.** Scattered `process.env` reads create fallbacks, logging leaks and untestable code.
- TS/JS: lint rule on `process.env.X`, `process.env['X']` and `const { X } = process.env` where X contains `ENCRYPTION_KEY` or `_SECRET_KEY`; exempt the config module. L1: only the security module may import the KMS client (boundary rule, ARC-1).
- Python: Semgrep on `os.environ[...]` for key names outside `config/`; Go: `forbidigo` on `os.Getenv` outside the config package plus `depguard`.
- Java/Kotlin: ArchUnit so only the config package reads `System.getenv`; Ruby: RuboCop cop on `ENV[...]`; Rust: clippy `disallowed_methods` for `std::env::var` outside a config crate; C#: BannedApiAnalyzers on `Environment.GetEnvironmentVariable`.
- IaC / any: Semgrep.
- Message: "Read this key through the config module (<name>), not from the environment directly."
- NOT detected: names not matching the pattern; keys passed through a helper.
- Legacy: freeze.

Origin: the key-reading rule exempts the config module and is paired with a boundary rule that only crypto services import the KMS client.

#### SEC-6. Permission by role display name

**Statement.** Authorization is decided by permission data gated through a service by action name, never by comparing a role's display name to a string. **Level.** L2 (policy in data). **Why.** Renaming a role silently changes access, and adding access to more roles then needs a deploy.
- TS/JS: lint rule on comparisons of `<expr>.name` (expression ending in role) to a string literal, and comparisons against a closed list of role names; count role names only against role operands so account-type checks are not flagged.
- Python: Semgrep on `role.name ==`; Go: Semgrep on `role.Name ==`; Java/Kotlin: ArchUnit or Error Prone on `getRoleName().equals(`.
- Ruby / Rust / C#: RuboCop custom cop; Semgrep; Roslyn analyzer for comparisons on `Role.Name`.
- IaC / any: Semgrep.
- Message: "Do not compare role names. Ask the permission service: can(user, '<action>')."
- NOT detected: names held in constants or maps.
- Legacy: freeze; a false positive on account types was fixed with a patch release and a test.

Origin: the first version flagged account-type checks; counting role names only against role operands fixed it.

#### SEC-7. Public routes versus the gateway

**Statement.** The framework's "public" flag and the edge authorization setting agree in both directions. **Level.** L3 contract. **Why.** Unit tests pass while pre-login flows return 401 in production, or a gateway resource stays open that no backend route declares public.
- TS/JS: a route walker reads framework metadata (method, path, guards) and compares with the gateway's OpenAPI export; Python (FastAPI, Django): `app.routes` or the URL conf walked the same way; Go: router walk (`chi.Walk`, gin `Routes()`; verify per router); Java: Spring `RequestMappingHandlerMapping`; Ruby: `rails routes`; C#: ASP.NET endpoint data sources.
- IaC: the edge config (OpenAPI export, API gateway definitions) is the right-hand source.
- any: `pyramid-verify` `contract-diff.mjs` with two extractor commands, a normalization name and an allowlist file.
- Message: "Route <verb path> is public in the app but guarded at the gateway (or the reverse). Fix one side or add an allowlist entry with a reason and date."
- NOT detected: routes registered outside framework metadata (scan raw registrations separately, SEC-9); a stale export.
- Legacy: two-sided allowlist; a missing checkout of the infra repo FAILS (explicit, logged env var to skip).

Origin: 87 mismatches were frozen with reasons in a two-sided allowlist; the contract is as fresh as the last capture of the export.

#### SEC-8. Default-deny authorization

**Statement.** Every route must resolve to an explicit authorization declaration; an undeclared route is refused. **Level.** L1 backed by L2/L3. **Why.** Safety by default beats a checklist.
- TS/JS: a global guard that answers 403 for an undeclared route, a boot assertion that refuses to start, and a build-time spec that names the route to declare.
- Python / Go / Java/Kotlin / Ruby / C#: the same triad in the framework's middleware or filter chain (a global authorization filter plus a startup check that enumerates endpoints).
- Rust: an extractor type required by every handler, so a route without it does not compile.
- IaC / any: n/a.
- Message: "Route <verb path> has no authorization declaration. Declare one of: permission, membership, self-only, platform-admin, public (with reason), machine."
- NOT detected: raw server registrations invisible to framework metadata; weak declarations (membership-only on a mutating route) need their own ceiling.
- Legacy: none (zero exceptions); weak declarations are allowlisted with reason and date under a committed ceiling.

Origin: the best example of L1 backed by L2: the unsafe state is impossible at runtime, and a test names the offending route.

#### SEC-9. Decorator coverage and raw registrations

**Statement.** Every route that matches a policy carries a security decorator (for example deny-impersonation), and routes registered outside the framework are inventoried. **Level.** L3 rules table plus snapshot. **Why.** The decorator is the only restriction; a new route silently lacking it is the failure.
- TS/JS: route walker plus a RULES table (`applies` regex over `VERB /path`, `exempt` list) plus a one-object-per-line snapshot; a regex scan for raw `app.get(` registrations with an allowlist by (file, snippet, count).
- Python / Go / Java/Kotlin / Ruby / C#: the same two-layer shape using the framework's route table and attributes or annotations.
- Rust / IaC / any: n/a or the `snapshot-check.mjs` generic snapshot.
- Message: "Route <verb path> matches rule <name> but lacks <decorator>. Add it or add an exemption with a reason. Never regenerate the snapshot to silence this."
- NOT detected: routes outside the walker's reach; an exemption with a vague reason.
- Legacy: stale exemptions fail, so the list only shrinks.

Origin: gaps in the impersonation decorator were frozen and made visible; the snapshot diff is hand-reviewed.

#### SEC-10. Rate limiting by IP only at the edge

**Statement.** Per-IP rate limits live at the edge (WAF or gateway), never in process memory. **Level.** L2 plus an infra check. **Why.** An in-memory limiter multiplies its limit by the number of running tasks.
- TS/JS: `no-restricted-imports` banning the in-memory throttler package with a reasoned message.
- Python: ruff `TID251` banned-api on the throttler import (verify); Go: `depguard`; Java/Kotlin: Checkstyle `IllegalImport`; Ruby: a Semgrep rule on `Rack::Attack` memory store; C#: BannedApiAnalyzers on the middleware.
- IaC: a check on the infra repo that the WAF rate-based rule exists (cross-repo invariant expressed as a check on the other repo).
- any: Semgrep on the import.
- Message: "Do not import an in-memory rate limiter. Per-IP limits belong to the edge: add or tune the WAF rate rule."
- NOT detected: a hand-rolled counter in a map.
- Legacy: none.

Origin: a literal-text check in the infra repo asserts that a rate-based rule covering the session path exists in the edge layer.

## 2. Money and numeric correctness

#### MON-1. Integer minor units, one parser at the boundary

**Statement.** Money is integer minor units end to end; text becomes cents in ONE strict parser. **Level.** L1 + L2 + L3. **Why.** Floats round (`parseFloat('0.29') * 100` is 28.999999999999996) and lenient parsers accept junk.
- TS/JS: L1 parser module (bigint, safe integer or `^-?[0-9]+$` string, minimum, cap, error factory); L2 lint on `BigInt|Number|parseInt|parseFloat|unary +` applied to amount-named values, through `as`, `!`, parentheses and `?.`; L3 property tests with fast-check.
- Python: ruff or Semgrep on `float(` over `*_cents` and `Decimal` constructed from float; Hypothesis for L3.
- Go: `forbidigo` on `strconv.ParseFloat` in money packages; rapid for L3.
- Java/Kotlin: ArchUnit or Checkstyle on `Double`/`Float` in money packages; BigDecimal rules; jqwik for L3.
- Ruby / Rust / C#: RuboCop custom cop on `to_f` over amount names; clippy `disallowed_types` for `f32/f64` in money crates, proptest; BannedApiAnalyzers for `double` and `float` in money namespaces, FsCheck.
- IaC: n/a. any: Semgrep with an amount-name regex.
- Message: "Do not convert amounts here. Call <parseCents> at the boundary and carry integer cents."
- NOT detected: a renamed variable that dodges the amount regex.
- Legacy: freeze dozens of casts; migrate module by module; delete private copies of the parser.

Origin: a property suite found that `BigInt(" 12 ")`, `"+1"`, `"0x10"`, `"0b11"` and `"0o7"` are accepted; one parser plus a lint rule closed it, and private copies in several repos were deleted.

#### MON-2. Strict parsing details

**Statement.** The money parser rejects what it cannot prove; zero needs its own variant. **Level.** L1 + L3. **Why.** The first strict parse made zero invalid and broke config fields where zero is valid.
- All stacks: a strict regex (digits with an optional one or two decimals), thousands separators only as commas, a lone comma before one or two digits (decimal-comma keyboards) is REFUSED rather than guessed, a digit cap that mirrors the server (15 digits), a non-zero-rejecting variant for config fields.
- L3: round trip (`format` then `parse` returns the same cents up to the cap), shape regex on the formatted string, string, number and bigint inputs agree, sign only when negative.
- Message: "Amount <value> is not valid money. Use a plain decimal like 12.34; a decimal comma is not accepted."
- NOT detected: semantic validity (a sensible fee).
- Legacy: n/a. Worked example only.

Origin: the web client refused decimal comma on purpose; the mobile client throws on a non-integer wire string because that is a contract break.

#### MON-3. Payment rails and "two systems never mix"

**Statement.** Each money flow has one rail; the legacy rail is absent from the new flow's type. **Level.** L1 + L2 + L3. **Why.** Using the wrong processor is a bug, not a preference.
- TS/JS: `const RAILS = ['CARD','ACH_STRIPE'] as const; type Rail`; a does-not-compile probe; depcruise rules in BOTH directions with `reachable: true`; a lint ban on the legacy literal in consumer-facing folders; a shared JSON vocabulary fixture compared in every repo.
- Python: enum without the legacy member plus import-linter `forbidden` contracts both ways; Go: separate packages plus go-arch-lint `deps`; Java/Kotlin: sealed type without the member plus ArchUnit both ways; Ruby: packwerk boundaries; Rust: separate crates; C#: separate assemblies plus NetArchTest.
- IaC / any: fixture comparison via `pyramid-verify` `contract-diff.mjs`.
- Message: "This flow only supports <rails>. The legacy rail belongs to <payouts module>; do not import it here."
- NOT detected: a new spelling of the literal; a service that proxies to the other rail (use `reachable`).
- Legacy: freeze literals the server API defines.

Origin: a consumer payment rail, a platform billing rail and a legacy bank-transfer payout rail were kept apart by one type per client, boundary rules in both directions and a vocabulary fixture compared in three repos.

#### MON-4. Ledger-style invariants

**Statement.** At most one reversal per original entry; an entry plus its reversal nets to zero. **Level.** L1 guard plus L3 stateful test. **Why.** The invariant is behavioral; syntax cannot see it.
- All stacks: L1 a guard in the posting service that locks the target row (`SELECT ... FOR UPDATE`) inside the caller's transaction so concurrent reversals serialize; typed error for the refused case.
- L3: a model-based stateful test against the REAL service over an in-memory store that honors only the constraints production really has (the unique key), with a NEGATIVE CONTROL that stubs the guard out and requires the property to fail. fast-check `fc.commands`, Hypothesis `RuleBasedStateMachine`, Go `rapid` state machines, jqwik stateful, proptest state machines (verify per tool).
- Message: "Entry <id> already has a reversal. Reversing a reversal is allowed; a second reversal of an original is refused."
- NOT detected: constraints the in-memory store does not model.
- Legacy: none.

Origin: the stateful suite found a real double-reversal hole (no unique constraint on the reversed-entry column); the fix added a locked guard and a typed error.

## 3. Schema and database

#### DB-1. Naming and typing conventions

**Statement.** Tables, columns, keys and types follow the house schema conventions: plural snake_case tables with explicit names, explicit column names, uuid primary key, timestamptz for instants, money as bigint cents, booleans NOT NULL with a default and an `is_/has_/can_/should_` prefix, `*_at` for instants, native enums with a non-default name only when needed, jsonb not json, explicit constraint names with prefixes (`idx_`, `uq_`, `FK_`), no table inheritance, no `synchronize`, no CHECK constraints, no data in migrations. **Level.** L2. **Why.** Consistency beats any outside style guide, and explicit names stop phantom drop-and-recreate churn.
- TS/JS (ORM): a lint plugin over entity decorators, one small rule per convention, built from a decorator-rule factory; a scope config runs only the no-data rule over the legacy migrations folder.
- Python: Django and Alembic migration linters (verify availability), Semgrep on model definitions; SQLAlchemy naming convention dict in the metadata plus a test that every constraint is named.
- Go / Java/Kotlin: SQL files through squawk or sqlfluff in the `sarif` adapter; JPA: ArchUnit on entity annotations (`@Column(name=...)` required); Flyway/Liquibase files through Semgrep.
- Ruby: `strong_migrations` (verify), RuboCop Rails cops; Rust: sqlx/diesel migrations through squawk; C#: EF Core model snapshot test that asserts names and types.
- IaC: n/a. any: Semgrep or the pattern adapter on migration files and `.prisma` schemas.
- Message: "Name this constraint explicitly: idx_<table>_<columns>, uq_<table>_<columns> or FK_<table>_<ref>. Implicit names make every generate propose a drop and recreate."
- NOT detected: names held in constants, columns inherited from a base class, conventions the owner never wrote down.
- Legacy: write implicit defaults explicitly FIRST (so the strict rule does not change generated SQL), then freeze; fix-first for rules with about 20 hits.

Origin: 21 lint rules over ORM decorators; a refactor wrote explicit `NO ACTION`, column names and FK names on every relation before the rules were enabled.

#### DB-2. Tenant column, foreign keys and their indexes

**Statement.** Every tenant-owned table has a tenant column NOT NULL with an FK and an index whose leading column is that tenant column; every FK declares `ON DELETE` explicitly and leads an index of its own table. **Level.** L2. **Why.** Cross-tenant leaks and slow cascading deletes are structural failures.
- TS/JS (ORM): three rules: tenant entity has the column NOT NULL, an index led by it (property index, PK, unique, or a class-level index whose FIRST field is it; a composite merely containing it does not count) and an FK on it, one finding per missing part, global entities listed in an option map with a reason; explicit-on-delete on every FK-creating relation; foreign-key-indexed.
- Python: Django `db_index`/`Meta.indexes` checks via a custom system check; SQLAlchemy event listener test; Java/Kotlin: Hibernate schema export plus a test; Ruby: `strong_migrations` plus a schema test; Rust/C#/Go: a test that reads the information schema of a migrated scratch database (every FK has a leading index; every tenant table has the column).
- IaC / any: a SQL test over `information_schema` is the language-agnostic form.
- Message: "Table <t> is tenant-owned: add organization_id NOT NULL, an FK to organizations with ON DELETE <rule>, and an index whose first column is organization_id."
- NOT detected: a column inherited from a base class, a name held in a constant.
- Legacy: freeze; cleaning an FK-index baseline on a large table is an owner proposal, not agent work (the schema gate applies).

Origin: 380 foreign keys in 193 tables, of which 375 were counted by the lint rule; the cleanup became a proposal file for the owner, with large-table risks marked.

#### DB-3. Risky DDL acknowledgment

**Statement.** Destructive or lock-heavy DDL (DROP COLUMN, ALTER COLUMN TYPE, SET NOT NULL, DROP TYPE, enum ADD VALUE used in the same transaction, a fabricated migration timestamp) needs a visible per-file acknowledgment. **Level.** L2. **Why.** These statements lose data or lock large tables.
- All stacks: a pure classifier module (regex table over the `up()` text only) plus a thin git-diff driver with three modes: `pre-commit` (files ADDED in the staged diff), `ci` (files added by the PR against the base sha), `run` (only PENDING migrations, so legacy history never blocks). The ack is a per-file comment with a mandatory reason and a kind from a fixed list.
- TypeORM / Prisma / Flyway / Alembic / Rails / EF: only the filename pattern and SQL location differ.
- Timestamp check: filename prefix has the generator's digit count, no run of five or more zeros, not more than a day in the future.
- Message: "Risky DDL (<kind>) needs an acknowledgment line in this file: <ack syntax> <kind> <reason>. A reviewer sees that line."
- NOT detected: DDL built at runtime; an ack written by the agent itself.
- Legacy: applied migrations are never re-checked.

Origin: the ack is a comment an agent can write, so it is a review trigger, never an authorization (pitfall P78); schema changes additionally need explicit owner approval.

#### DB-4. Migration replay and drift check in CI

**Statement.** The whole migration chain replays on an empty database of the production major, and `generate` must then be empty. **Level.** L3 CI. **Why.** A chain that cannot build from scratch, or entities that drifted from the schema, surface only at the worst moment.
- Any ORM with a generate-and-check mode: install the SAME database major as production, run the guard in `ci` mode, replay from scratch in a scratch database, then migrate a fresh database and run the check mode (exits 1 and prints the SQL).
- Trigger: pull requests AND push to the default branch (a PR-only job does not protect a team that pushes to main); base sha falls back to the event's `before`; a concurrency group per ref.
- Message: "The entities differ from the migrated schema. The printed SQL is the drift: fix the entity, or go through the schema gate."
- NOT detected: data-dependent failures; extensions missing in the CI image.
- Legacy: none.

Origin: the replay workflow gained a push trigger after the lesson that a PR-only job leaves the default branch unprotected.

#### DB-5. Owner approval of the exact schema design

**Statement.** No table or column exists until the owner approved the exact design in the current conversation. **Level.** L2 guard plus process. **Why.** The owner is the database architect; agents propose, the owner decides. A check never designs a schema.
- Guard: deny the ORM's generate, create and revert, migration scripts and entity-decorator edits (where the text changed) unless the transcript holds the structured answer exactly `Approve as proposed` to a question matching `table|schema|column|enum|index`, inside a TTL.
- Proposal template: table, purpose, why new, where it lives, relationships with `ON DELETE`, columns with naming precedent, indexes with the query each serves, enums, risks, before and after for changes.
- Headless agents never write schema; they return "blocked: needs owner schema approval".
- Message: "Schema changes need the owner's approval. Show the proposal and ask with the structured question."
- NOT detected: a human running raw DDL (the database role covers that).
- Legacy: none.

Origin: the check matches the question text so an approval for an unrelated plan cannot unlock schema work.

#### DB-6. Immutability of applied migrations

**Statement.** A migration that has run anywhere is never edited. **Level.** L2. **Why.** An edited applied migration makes environments diverge silently.
- All stacks: a CI check that the diff against the base does not modify files already present at the base (and not only in `ci`: a pre-commit check on modified, not added, migration files); a guard against "schema dump" migrations with many DROPs that needs an explicit env acknowledgment.
- Message: "Migration <file> is already applied. Add a new migration instead of editing this one."
- NOT detected: renames that change content; history rewrites.
- Legacy: none.

Origin: an immutability workflow ran alongside the replay workflow and the risky-DDL guard.

## 4. UI tokens and visual consistency

#### UI-1. Design tokens only

**Statement.** Radius, color, spacing, shadow, font-weight and font-family come only from design tokens. **Level.** L1 + L2 + L3. **Why.** A visual value outside the token set is invisible drift; tokens also give agents one obvious path.
- L1: components accept token NAMES only; the `style` prop type rejects raw keys; tone types are role-scoped.
- TS/JS web: Stylelint allow-lists (`declaration-property-value-allowed-list` for radius, weight and shadow; `color-no-hex`, `color-named: never`; a disallowed list for literal `rgb()/hsl()`, glow shadows and font families; `declaration-property-unit-disallowed-list` for `px` in gap, padding and margin), `postcss-html` for `style=""` attributes and `<style>` blocks, a rule closing inline `styles:` arrays, `ignoreDisables: true`.
- React Native, Android, iOS: lint rules over an ALLOWLIST of style keys (never a `/Color$/` regex) for radius, color, spacing, font weight and shadow; Android lint custom rules or detekt; SwiftLint custom rules; Tailwind: `eslint-plugin-tailwindcss` or Semgrep on arbitrary-value classes (verify).
- L3: token parity across platforms by a shared JSON fixture (md5 pin in one repo, byte-identical `cmp` in CI) and name unions read from the type checker.
- Close every styling path: inline arrays, template `<style>`, inline attributes.
- Message: "Use the token (radii.sm, colors.<role>, spacing[n], typography.weights.<w>). Do not write a literal visual value."
- NOT detected: a visual value passed through a path the linter does not read.
- Legacy: freeze (about 5,750 style hits and about 800 raw-px lines froze in the origin web repo).

Origin: the design document's "enforced in code" lines each name the check; unenforced items (spacing, shadows, rings) were called out as "stay in the worker brief" until later waves added them.

#### UI-2. Component discipline by script ratchet

**Statement.** One modal shell, no raw full-viewport fixed overlays, banned button classes, no raw fetch or interval. **Level.** L2. **Why.** Multi-property CSS shapes and template patterns are awkward for single-node lint rules.
- Any stack: a 60-line ratchet library (file list, comment stripping per extension, per-file count compared with an allowlist `[{file, count, reason}]`) plus one `count(file, src, ext)` function per guard; a brace-stack CSS rule-body splitter for "fixed and covers the viewport" instead of a whole-file regex.
- Contract: fail when a file is not in the allowlist or its count exceeds the recorded one; stale entries warn; `--write` never raises a count unless a forced flag is used; start in report mode.
- Message: "Use <app-modal-shell>; do not build a full-screen overlay here."
- NOT detected: a class built at runtime; overlays in a third-party component.
- Legacy: freeze through the allowlist.

Origin: these guards were wired into `prebuild`, so a build fails on them; the ratchet library is about 90 lines.

#### UI-3. Feature map per user type

**Statement.** Every screen is in a machine-checked map with its audience, gate and parity decision. **Level.** L3. **Why.** Shared vocabulary for agents and a check that access matches the guards.
- TS/JS (router or navigator): an AST extractor with blind-spot guards; a GUARDS table that fails on an unclassified guard; declared user types must be a subset of the guard audience; parity reason codes where `planned` and `real-gap` need a ticket; `maxEntries` equals the entry count; the sibling repo's map REQUIRED by flag.
- Other stacks: the same shape over their route table or navigation graph; Android navigation XML or Compose routes, SwiftUI navigation stacks (extractors are project-written).
- Message: "Screen <id> is missing from the feature map. Add the entry, classify the guard, and record the parity decision."
- NOT detected: extractor blind spots (alias components, destructured screens, a second routes array) unless the fixtures cover them.
- Legacy: capped baselines for undecided parity and uncovered ids.

Origin: the check found a billing screen hidden from one membership type and a stale prose line about screen access.

## 5. Timing hacks and concurrency smells

#### TIM-1. Imperative timers as quick fixes

**Statement.** Timers and microtask hops are not used to wait for rendering or to order events. **Level.** L2. **Why.** They paper over architecture clashes, spread by copying, and degrade performance.
- TS/JS: custom rule with an alias resolver for `window.`, `globalThis.`, `self.` and computed access, plus decorator-depth tracking for component classes (microtask hops); off in specs.
- Python: Semgrep on `time.sleep` in async code and sleep hacks, ruff `ASYNC251` (verify); Go: `forbidigo` on `time.Sleep` outside tests.
- Java/Kotlin: Error Prone or Checkstyle on `Thread.sleep`; detekt `ForbiddenMethodCall`; Ruby: RuboCop custom cop on `sleep` in app code.
- Rust: clippy `disallowed_methods` for `std::thread::sleep`; C#: BannedApiAnalyzers on `Thread.Sleep`.
- IaC: n/a. any: Semgrep.
- Message: "Do not wait with a timer. Use a lifecycle hook, afterNextRender, signals/computed, or debounce/delay operators with automatic teardown."
- NOT detected: `const t = setTimeout; t()`, timers inside third-party helpers.
- Legacy: freeze (423 calls in the origin repo).

Origin: agents used timers as quick fixes and wrote long comments to justify them; the rule's message names the replacement mechanisms.

#### TIM-2. Real sleeps in tests

**Statement.** Specs never wait on real time. **Level.** L2 spec-scoped. **Why.** Real sleeps make suites slow and flaky.
- TS/JS: `setTimeout` with a delay other than literal 0 in specs; fake timers instead; zero stays allowed (yield to the event loop).
- Python: Semgrep on `time.sleep` in test paths, `freezegun` or `time-machine`; Go: `forbidigo` on `time.Sleep` in `_test.go`, a fake clock; Java/Kotlin: Checkstyle on `Thread.sleep` in tests, `Awaitility`; Ruby: RuboCop on `sleep` in specs, `Timecop`.
- Message: "Do not sleep in a spec. Use fake timers and advance the clock."
- NOT detected: sleeps in helper libraries.
- Legacy: freeze.

Origin: the testing rule is enabled in the consumer's spec override entry only.

#### TIM-3. Order-dependent tests

**Statement.** A suite passes in any order. **Level.** L3. **Why.** Order dependence passes or fails by luck and hides state leaks.
- Fixed-seed matrix plus one random seed in CI, seed printed with the replay command, suite-wide reset of persisted state; make each leg a required check.
- JS: runner seed option (Jasmine `random` and `seed`, Jest `--randomize`/`--seed` (verify)); Python `pytest-randomly`; Go `-shuffle`; JUnit random order extensions; RSpec `--order random` (verify flags per version).
- Message: "Order dependence found with seed <n>. Find the leaked state and reset it; do not retry. Replay: <command>."
- NOT detected: leaks that need a specific parallel schedule.
- Legacy: fix the leak.

Origin: a leaked impersonation hint failed one dashboard spec only under one fixed seed.

## 6. Test hygiene

#### TST-1. Focused or skipped tests

**Statement.** No focused or disabled tests reach the default branch. **Level.** L2. **Why.** A focused test silently skips the rest of the suite.
- TS/JS: `jest/no-focused-tests`, `jest/no-disabled-tests` (jasmine env also catches `fit/fdescribe/xit/xdescribe`); enabling the jest plugin turns on its whole correctness category, so turn every other rule off explicitly.
- Python: Semgrep on `@pytest.mark.skip` and `xfail` without a reason; Go: pattern ratchet on `t.Skip(`; Java/Kotlin: ratchet on `@Disabled` and `@Ignore`; Ruby: RuboCop RSpec `Focus` and `Pending` (verify).
- any: count them in the pattern adapter.
- Message: "Remove .only/.skip/@Disabled. Fix the test or delete it."
- NOT detected: conditionally skipped tests.
- Legacy: freeze counts; new ones fail.

Origin: a lint-plugin quirk (enabling one jest rule enables its category) was found and every other rule was switched off explicitly.

#### TST-2. Tests with no assertion

**Statement.** Every test asserts something; helpers that assert are named so the rule recognizes them. **Level.** L2. **Why.** A test that cannot fail proves nothing.
- TS/JS: `jest/expect-expect` with `assertFunctionNames` (for example `expect`, `expect*`, `*.verify`, `fail`), `jest/no-conditional-expect`; helpers that assert MUST be named `expect*`.
- Python: Semgrep on test functions without `assert` or `pytest.raises`; Go: `go vet` plus a Semgrep rule on `Test*` bodies without `t.Error|Fatal|require|assert`; Java/Kotlin: PMD `JUnitTestsShouldIncludeAssert` (verify).
- Message: "This test asserts nothing. Add an assertion on the behavior or delete the test."
- NOT detected: an assertion that is always true.
- Legacy: freeze; the rule exposed specs that could never fail.

Origin: specs asserting a literal backspace and an unreachable duplicate branch surfaced when the rule landed.

#### TST-3. A broken spec blocking the whole suite

**Statement.** The unit job is a required check and specs are type-checked separately. **Level.** L2 (types). **Why.** One compile error in one spec can block every spec.
- TS/JS: a required CI job, `tsc -p tsconfig.spec.json` in `typecheckCommands`, typed test doubles (`createSpied<T>()`) so spies are bound and `any` stays out of mocks.
- Python: mypy over tests; Go/Java/Kotlin/C#: the compiler already fails the build; make the test job required in branch protection.
- Message: "A spec does not compile. Fix it; the whole suite is blocked until you do."
- NOT detected: nothing, the compiler is exhaustive.
- Legacy: none; typed doubles reduced one unsafe rule from 1,265 to 197.

Origin: a single compile error blocked a whole Karma suite twice before the job became required.

#### TST-4. Placeholders as evidence

**Statement.** TODO markers, skipped tests, empty tests and unimplemented branches are blockers, not evidence of completion. **Level.** L2 pattern ratchet over changed files. **Why.** An agent reports "done" over placeholders.
- any: pattern rules for `TODO|FIXME`, `.only(`, `.skip(`, `xit(`, `it('...')` with an empty body, and `throw new Error('not implemented')` over files changed against the base; a Stop gate runs the check before the agent may finish.
- Message: "Placeholder found (<pattern>). Implement it or report it as a blocker; do not claim completion."
- NOT detected: placeholders phrased unusually.
- Legacy: freeze counts only if the repo already has many; scope to changed files first.

Origin: a user rule that placeholders are blockers was encoded as a pattern ratchet plus a Stop gate.

#### TST-5. Tests of the checks themselves

**Statement.** Every plugin rule and every detector proves it can fail. **Level.** L3. **Why.** A detector that silently matches nothing looks green forever.
- All stacks: a rule tester with `valid` and `invalid` cases that include every documented NOT-detected case; a "the check can fail" second describe feeding a synthetic violation; a zero-match failure; a discovery canary; a negative control for stateful models; run a mutation check by reverting the rule body and watching the `invalid` case fail.
- JS: ESLint `RuleTester`; Python: pytest parametrized fixtures; Go: `analysistest`; Java: Error Prone `CompilationTestHelper`; Rust: dylint `ui_test`.
- Message: "Rule <id> has no failing case. Add an invalid fixture from the real mistake."
- NOT detected: n/a.
- Legacy: none.

Origin: almost every spec in the verification layer ships a "(the check can fail)" test; the rule tests run in pre-push and CI so the house rules prove themselves before they judge the code.

## 7. Boundaries and architecture

#### ARC-1. Layering and leaf modules

**Statement.** Controllers do not touch the ORM or cloud SDKs; `common` is a leaf; DTOs do not import services; entities hold no feature logic; no test code in production; migrations are self-contained; only the crypto services import the KMS client. **Level.** L1/L2. **Why.** Boundaries make the wrong import impossible or loudly rejected, and give agents one obvious place for each kind of code.
- TS/JS: dependency-cruiser `forbidden` rules, ideally allowlist-shaped ("only these modules may import X"), each with a long `comment` that is the fix; `eslint-plugin-boundaries`, Nx `enforce-module-boundaries` with tags, ArchUnitTS (verify API names).
- Python: import-linter contracts (`forbidden`, `layers`, `independence`), tach, pytest-archon; Go: go-arch-lint, `depguard`, `internal/` packages; Java/Kotlin: ArchUnit (plus `FreezingArchRule` for legacy), JPMS, Konsist for Kotlin.
- Ruby: packwerk; Rust: crate visibility (`pub(crate)`), cargo-deny, cargo-modules; C#: NetArchTest or ArchUnitNET, `internal`.
- IaC: Terraform module boundaries and tflint rulesets.
- any: Semgrep on import statements.
- Message (the rule comment): "Controllers cannot import the ORM. Move the query into a service and call the service."
- NOT detected: dynamic imports with computed strings; code that reaches the forbidden module through a re-export (use `reachable`).
- Legacy: freeze through the depcruise adapter baseline. Pitfalls: escape literal dots in regexes, share path constants (`PRODUCTION`, `TEST_FILE`), exclude type-only imports from cycle rules.

Origin: 18 named boundary rules in one backend, including three payment-rail isolation rules, an allowlist rule for which controllers may expose a legacy rail, and a `reachable` rule for chains.

#### ARC-2. Circular imports

**Statement.** Import cycles are ratcheted, not enforced at zero when legacy exists. **Level.** L2. **Why.** Cycles break refactors and initialization order.
- TS/JS: depcruise `to.circular: true` with `dependencyTypesNot: ['type-only']` (type-only imports erase at runtime); Python: import-linter acyclic contract; Go: the compiler forbids package cycles; Java/Kotlin: ArchUnit `slices().should().beFreeOfCycles()`; Rust: cargo-modules; C#: NetArchTest.
- Gate placement: pre-push and CI only (partial mode is inexact for cycle and reachability rules).
- Message: "This import creates a cycle (<path>). Extract the shared piece into a leaf module."
- NOT detected: runtime require cycles.
- Legacy: freeze (271 cycles in the origin repo), shrink slowly.

Origin: 271 existing cycles were frozen by file and rule count; the baseline only shrinks.

#### ARC-3. Orphan files

**Statement.** Dead code that an agent might copy is deleted. **Level.** L2. **Why.** Agents copy established patterns, including dead ones.
- TS/JS: depcruise `no-orphans` with explicit `pathNot` for runtime-loaded files (entry points, instrumentation, migrations, type declaration files, a generated coverage report); Python: `vulture` (verify); Go: `staticcheck` U1000 (unused); Java/Kotlin: IDE inspections or a ProGuard report (verify); Rust: compiler dead-code warnings promoted to errors.
- Message: "File <f> is not imported by anything. Delete it, or add it to the runtime-loaded list with a reason."
- NOT detected: files referenced only by string paths.
- Legacy: deleting the dead code is part of the rule's landing (two files, 426 lines, went when the rule landed).

Origin: dead files were deleted in the same change that enabled the rule.

#### ARC-4. Two deployables sharing a database or a contract

**Statement.** Two separate services never import each other's source, and an entity a service owns never imports a foreign stub. **Level.** L1/L2. **Why.** An owned entity importing a foreign stub forces the migration data source to register it, after which `generate` can propose DDL against a table the other service owns.
- TS/JS: depcruise forbidden-import rules in both directions plus "owned never imports foreign" and "foreign never imports owned".
- Python: import-linter `independence`; Go: separate modules plus `depguard`; Java/Kotlin: separate Gradle modules plus ArchUnit; C#: separate projects with no project references.
- Message: "Service <a> must not import <b>. Share the contract through <shared package or fixture>."
- NOT detected: copy-pasted code (use the copies manifest, ARC-6).
- Legacy: freeze.

Origin: four rules in the second service keep owned and foreign entities apart so a migration generator never proposes schema it does not own.

#### ARC-5. Isolation proven by import closure

**Statement.** Three permission realms share no logic. **Level.** L3. **Why.** A boundary tool cannot express "no transitive path at all" in every case.
- TS/JS: compute the transitive closure of relative imports from each realm entry with the compiler API and assert the closures are disjoint.
- Python: `modulefinder` or `importlib` graph; Go: `go list -deps` per package; Java/Kotlin: jdeps; Rust: `cargo tree`.
- Message: "Realm <a> now reaches <file> that realm <b> owns. Move the shared logic out or add it to the declared shared set."
- NOT detected: dynamic loading.
- Legacy: none.

Origin: an AST import-closure test enforced realm isolation where the boundary tool could not.

#### ARC-6. Files copied between repos; hash and import pins

**Statement.** An unavoidable copy has one reference, and files whose content matters are pinned. **Level.** L3. **Why.** A copy that drifts in one place breaks silently.
- All stacks: the copies manifest from `pyramid-verify` (`whole-file` after CRLF and trailing-whitespace normalization, or `extract` fragments, `forbid[]`, `discovery.fileName`, exit 2 versus 1); pin tests: an import allowlist plus a sha256 of a native patch file that fails until a human re-validates.
- Message: "File <copy> differs from <reference>. Update all copies together or register the new copy."
- NOT detected: copies renamed and not discovered by file name.
- Legacy: list each known group with a `why`.

Origin: a credential signer copied into 15 functions and a service; an audio-session pin failing until a device re-test.

## 8. Process and agent behavior

#### PRO-1. Commit messages

**Statement.** No AI attribution trailers, no "Generated with" lines, no vendor tool URLs; an optional house subject format. **Level.** L2 git hook. **Why.** Policy for what lands in history.
- All stacks: a `commit-msg` hook (a one-line husky, githooks, pre-commit or lefthook entry) rejecting, per line and case-insensitively, trailers `Co-Authored-By|Co-Developed-by|Assisted-by|Generated-by` that name AI vendors or tools; a human co-author passes; `#` comment lines ignored; git automatic messages pass.
- Close the bypass: `--no-verify` skips every hook, so add a CI check over the PR's commit messages and a guard rule denying `--no-verify` (an extension, not yet shipped by default).
- Message: "Remove the attribution line. Use <type>(<scope>): <subject>."
- NOT detected: attribution phrased unusually; squash-merge messages written in the web UI.
- Legacy: none (zero baseline by construction).

Origin: shipped with a test that runs a real `git commit`.

#### PRO-2. Push, commit, branch, stash, discard, workspace, dev server and install rules

**Statement.** Process rules about observable tool calls: push and commit only when asked, no branches outside the sanctioned tool, no shared stash stack, no discarding work in a shared checkout, edits only in a per-task workspace, dev servers only through one service CLI, no package install through a junction. **Level.** L2 guard (`git`, `workspace` packs). **Why.** Lint cannot see them; they are agent behavior.
- All stacks: the agent-guard skill's rule packs; grant windows `last-message` for dangerous or irreversible actions and `session` for routine ones; heredoc and quote stripping; a git-prefix regex covering `git.exe`, `git -C x`, `git -c k=v`, `--no-pager`.
- Message: "<Action> needs the user's request in this message. Use <sanctioned command> instead."
- NOT detected: `eval`, `bash -c`, variable indirection, scripts that run the tool inside, aliases; containment lives in lower layers (branch protection, IAM).
- Legacy: none.

Origin: 19 guard rules covered these behaviors; the guard is a speed bump for honest mistakes, not a sandbox.

#### PRO-3. Infrastructure and production data

**Statement.** Infrastructure changes go through one wrapper with plan-hash approval; production data access uses a read-only role. **Level.** L2 guard plus wrapper plus least-privilege roles. **Why.** Irreversible and shared; the agent must not supply identity, flags or approval.
- All stacks: the wrapper resolves identity from live credentials, allowlists commands and flags, produces a deterministic summary hash of what WOULD change, applies only the exact artifact the hash names, refuses delete and replace, and takes the human approval as an input the agent cannot fabricate. The plan file lives in a private temp dir removed by trap and the caller never chooses `-out`.
- Guard: deny the IaC apply family and the mutating cloud-CLI verbs outside the wrapper (allowlist of operational pairs); no emergency exception.
- Message: "Infrastructure goes through <wrapper>. Show the owner the plan summary and hash and wait for approval in the same message."
- NOT detected: the hash pins attribute names, not values (state it); the guard cannot see inside scripts.
- Legacy: none.

Origin: an approval gate applied production infrastructure only on an owner-approved hash; deletes and replaces were excluded from the agent path entirely.

#### PRO-4. Deploy preflight for code-uploading scripts

**Statement.** Every script that uploads code runs lint, vendored-kit verification, the baseline guard and unit tests before any cloud call. **Level.** L2. **Why.** Repos without CI runners and local deploy scripts bypass the pipeline.
- All stacks: a `preflight.sh` sourced by each script; a marker bound to a sha256 of HEAD plus status plus diff (never a plain `DONE=1`), a RUNNING nesting guard, a post-check that the tree did not change; the gate is defined by what the script does (uploads code), not by its filename; an automated check that every script calling the upload command sources the preflight.
- Message: "Source scripts/preflight.sh before any cloud call. Do not set a skip marker by hand."
- NOT detected: a deliberate bypass; scripts that upload through a different command not listed.
- Legacy: list scripts that do not source it as known gaps.

Origin: the first preflight covered `deploy-*` only; create and bootstrap scripts also upload code, and the automated check that would have caught that was still missing.

#### PRO-5. Subagent model policy and forbidden tools

**Statement.** Delegated calls pass an explicit model and some tools are never used. **Level.** L2 guard (`agents` pack). **Why.** Cost and consistency policy; the tool call is observable.
- All stacks: a `tool-name` rule (deny a named tool outright) and an `agent-model` rule (explicit model required; fork only when the session model matches; workflow scripts contain the model literal and no other).
- Message: "Pass model: <name> explicitly; do not call <tool>."
- NOT detected: a model chosen by an agent definition file (check them too).
- Legacy: none.

Origin: a policy example, not a recommendation of any model.

#### PRO-6. Hooks and settings protection

**Statement.** Only a human edits hooks, settings and the guard rules. **Level.** L2 (three layers). **Why.** A gate the agent can edit is not a gate.
- All stacks: `permissions.deny` Edit entries (native), a guard rule on write verbs and on every write tool after path normalization, a human-only bypass env var read at process start; patches delivered as a directory plus an installer that backs up, tests and auto-restores.
- Audit registration, not only files: a hook file that is not registered enforces nothing.
- Message: "Hooks and settings are protected; ask the user to apply this change."
- NOT detected: write tools missing from the rule's tool list.
- Legacy: none.

Origin: orphan hook files existed that enforced nothing until registration was audited.

## 9. Text, i18n and content

#### TXT-1. Forbidden characters or phrases in any file type

**Statement.** Characters or phrases agents must never write (an em dash, AI-attribution strings, banned words, secret-looking tokens) never appear. **Level.** L2. **Why.** Style and policy rules are the first corrections owners give, and they apply to every file type.
- All stacks: the `pattern` adapter over `roots: ["."]` (tracked plus untracked non-ignored files), one rule id and one shared scan loop; never scan generated, minified, lockfile, vendored files or the gate's own baseline and snapshot; a guard rule "may not grow on edits" (count in new text minus count in old text) so existing occurrences are tolerated until fixed.
- JS family: also a lint rule scanning raw source text once per file instead of visiting node kinds.
- Message: "Replace <char or phrase> with <alternative>."
- NOT detected: the character built from an escape at runtime; folders that are not git repos (mirror them).
- Legacy: freeze, then clean in slices WITH tests: an automated replacement turned a regex's unicode escape into the literal digits and silently broke imports (pitfall P51).

Origin: the first rule built from an owner correction; the text adapter later covered markdown, shell, YAML, Terraform and root files.

#### TXT-2. Required language for written text

**Statement.** Prose is written in the project's language. **Level.** L4. **Why.** A language heuristic gives false positives (code identifiers, quoted strings, names).
- All stacks: stays prose with the reason sentence "language detection is not reliable enough for a gate"; a reviewer lens may sample; do not build a heuristic check.
- Message: n/a (prose).
- NOT detected: everything.
- Legacy: translate stale prose in the contradiction-audit wave.

Origin: rule files in the wrong language misled workers and were translated during a prose cleanup wave.

#### TXT-3. URL construction through one helper

**Statement.** API URLs are built by one helper; no hand-built query literals; one place for URL schemes. **Level.** L2. **Why.** Scattered URL strings drift and break prefixes.
- TS/JS: lint rules on `environment.apiUrl` (computed access, destructuring) and on string or template literals containing a query fragment such as `?tab=`; named owner files exempt by override; the app URL scheme string allowed in exactly two files.
- Python / Go / Java/Kotlin / Ruby / C#: Semgrep or a banned-literal rule on the base URL variable and scheme string; a single `urls` module exempt.
- Message: "Build this URL with apiUrl(path) / <helper>; do not concatenate."
- NOT detected: URLs assembled by a third-party client.
- Legacy: freeze or migrate (145 files in one commit in the origin).

Origin: the migration touched 145 files in one commit; the helper and three host-matching places stayed exempt.

#### TXT-4. Swallowed errors

**Statement.** A handler that neither captures nor rethrows is not allowed. **Level.** L2. **Why.** Swallowed errors hide failures and starve error reporting.
- TS/JS: a rule per idiom (RxJS `catchError`, `subscribe({error})`, `.catch` on awaited chains) requiring a call to the capture service or a rethrow; a handler passed by reference is not read.
- Python: ruff `S110` (try-except-pass), `E722` (bare except), `BLE001` (blind except); Go: `errcheck`, `errorlint`, Semgrep for `_ = err`; Java/Kotlin: Error Prone `EmptyCatch`, PMD `EmptyCatchBlock`, Checkstyle `EmptyCatchBlock`, detekt `EmptyCatchBlock`.
- Ruby: RuboCop `Lint/SuppressedException`; Rust: clippy `let_underscore_must_use` (verify); C#: Roslyn analyzers on empty catch.
- IaC: n/a. any: Semgrep.
- Message: "Handle the error: report it with <captureError> or rethrow it. Do not swallow it."
- NOT detected: handlers passed by reference; logging only.
- Legacy: freeze; some fixes also needed a real bug fix (unresolved Promise spread).

Origin: the rule made visible several silent failures; each real bug fixed got a regression test.

#### TXT-5. Environment-specific literals in IaC and config

**Statement.** Account ids, hostnames and ARNs come from variables. **Level.** L2 regex ratchet. **Why.** Literals break when the layer is reused in another account.
- IaC: pure text analysis of `.tf` (never runs the tool or reads state): a 12-digit run not inside a longer alphanumeric token, comments stripped by a quote-aware stripper, import and external files exempt; also a literal Lambda code hash is banned (breaks on every deploy).
- Other stacks: the same pattern rule over YAML, JSON and source for the environment's literals.
- Baseline per file with a comment per entry and a `maxTotal` equal to the sum; `--strict` in CI fails on stale entries.
- Message: "Do not hard-code <literal kind>. Use <variable>."
- NOT detected: ids split across string pieces.
- Legacy: freeze (80 hits in two layers).

Origin: about 150 lines of script and a 125-line test; a cross-repo invariant (a WAF rate rule must exist) used the same text-check shape.

## 10. Inventories and contracts (L3)

#### INV-1. A discoverable set that must be registered

**Statement.** Routes, webhooks, queue consumers, encrypted columns, screens, environment variables and feature-flag references are discovered by code and compared with a committed registry. **Level.** L3. **Why.** The registry makes every gap visible, countable and non-growing.
- All stacks: the `inventory-check.mjs` shape: missing, stale and duplicate fail; every row has a kind and a `how` of at least 10 characters; a KNOWN_GAP ceiling (never add a new one; lower it on each fix); a discovery canary and a minimum count so a broken discoverer fails.
- Discovery per ecosystem: a route walker (framework metadata), a regex over consumer constructors, an AST scan of entities for a naming convention, a router extractor.
- Message: "Entry <key> is missing from the registry. Add it with a kind and a how, or fix the gap with a test; never add a new KNOWN_GAP."
- NOT detected: instances the discoverer cannot see (the canary is the guard).
- Legacy: the ceiling is the real number (61 in the origin), not zero.

Origin: about 40 percent of entries were honest KNOWN_GAP rows; the value is the ceiling.

#### INV-2. Two sources of truth

**Statement.** Two sources (route annotations versus gateway export; env schema versus deploy manifests; OpenAPI versus controllers; CORS config versus routes; backend enum versus client fixture) agree in both directions. **Level.** L3. **Why.** Disagreement shows up only in production.
- All stacks: `contract-diff.mjs` with an extractor per side, a normalization, a two-sided allowlist (`direction`, key, `reason`, `addedAt`) and "unlisted" versus "stale" output; golden fixtures copied byte for byte with an md5 pin in one repo and `cmp` in CI.
- Message: "<Key> exists on the left but not the right. Fix one side or allowlist it with a reason."
- NOT detected: semantic mismatches with the same shape.
- Legacy: allowlist with honest "unreviewed" reasons rather than hiding them.

Origin: 30+ gateway rows with "unreviewed" reasons were committed as-is rather than hidden.

#### INV-3. Snapshot of a decorator inventory

**Statement.** The set of routes carrying a security decorator is committed as one JSON object per line. **Level.** L3. **Why.** Hand-reviewed diffs catch silent removal.
- All stacks: `snapshot-check.mjs`: the snapshot file is the expected set; a rules table states policy; the spec says "hand-review the diff, never regenerate to silence a failure".
- Message: "Snapshot differs: <line>. Review the diff; do not regenerate it to silence this."
- NOT detected: a reviewer who rubber-stamps (pair with the separate reviewer pass).
- Legacy: n/a.

Origin: one object per line keeps diffs line-reviewable.

## Appendix A. Instance index: rule families of a real kit, re-expressed generically

These are the 49 rule instances of the production kit the catalog was distilled from, named generically. Use them as a starting library; they are examples of "turn a design document into a check", not a package to install as is.

| Family (count) | Generic rule | Catalog entry |
|---|---|---|
| schema (21) | timestamp-with-time-zone | DB-1 |
| schema | no-float-or-money-column | DB-1, MON-1 |
| schema | no-check-constraint | DB-1 |
| schema | explicit-entity-name | DB-1 |
| schema | no-data-in-migration (scope config over legacy folder) | DB-1 |
| schema | enum-name-not-default | DB-1 |
| schema | explicit-constraint-name | DB-1 |
| schema | jsonb-not-json | DB-1 |
| schema | no-simple-column-types | DB-1 |
| schema | jsonb-default-without-cast | DB-1 |
| schema | uuid-primary-key | DB-1 |
| schema | boolean-not-null-with-default | DB-1 |
| schema | no-table-inheritance | DB-1 |
| schema | no-synchronize | DB-1 |
| schema | tenant-entity-has-tenant-column | DB-2 |
| schema | explicit-on-delete | DB-2 |
| schema | foreign-key-indexed | DB-2 |
| schema | constraint-name-prefix | DB-1 |
| schema | explicit-column-name | DB-1 |
| schema | boolean-column-prefix | DB-1 |
| schema | time-column-suffix | DB-1 |
| security (7) | no-secret-literal-fallback | SEC-1 |
| security | no-static-key-header | SEC-2 |
| security | no-sanitizer-bypass-outside-wrapper | SEC-4 |
| security | no-token-in-web-storage | SEC-3 |
| security | no-token-in-async-storage | SEC-3 |
| security | no-key-env-outside-config | SEC-5 |
| security | no-role-name-comparison | SEC-6 |
| money (2) | no-raw-cents-conversion | MON-1 |
| money | no-legacy-rail-literal (scoped by override) | MON-3 |
| web framework (9) | no-timing-hacks | TIM-1 |
| web framework | no-inline-component-styles | UI-1 |
| web framework | no-render-wait-microtask | TIM-1 |
| web framework | no-legacy-module-system (standalone only) | ARC-1 |
| web framework | icon-registration-only-in-app-config | UI-2 |
| web framework | no-swallowed-error | TXT-4 |
| web framework | no-environment-api-url | TXT-3 |
| web framework | no-query-fragment-literal | TXT-3 |
| web framework | no-scroll-into-view-start | UI-2 |
| testing (1) | no-real-sleep | TIM-2 |
| mobile UI (8) | no-raw-radius | UI-1 |
| mobile UI | no-raw-color | UI-1 |
| mobile UI | no-hex-alpha-concat | UI-1 |
| mobile UI | no-raw-font-weight | UI-1 |
| mobile UI | no-app-scheme-literal | TXT-3 |
| mobile UI | no-keyboard-dismiss-on-drag | UI-2 |
| mobile UI | no-raw-spacing | UI-1 |
| mobile UI | no-raw-shadow | UI-1 |
| text (1) | no-em-dash (forbidden character) | TXT-1 |

Other instances covered above: the design-token stylelint gate (UI-1), custom script ratchets (UI-2), the 18 boundary rules (ARC-1 to ARC-4), the literal account id ratchet (TXT-5), spec hygiene rules from the jest plugin (TST-1, TST-2).

## Appendix B. Adding a rule to this catalog

1. Write the statement as the owner meant it, with the real bad example.
2. Choose the level with `decision-table.md`.
3. Fill every field: level, why, detection per ecosystem (mark unverified tools "verify"), message that says what to write instead, NOT detected, legacy advice, origin.
4. Add the rule tester cases for both sides, including each NOT-detected case as a documented valid example.
5. Add the entry to the instance index if it re-expresses a rule from a concrete kit.
