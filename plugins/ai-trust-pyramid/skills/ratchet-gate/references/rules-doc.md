# Rule catalog and generated rules doc

Every rule the gate enforces gets a readable record: what it flags, why it exists, its ticket and its pyramid level.
The records live in catalogs; `docs/trust-rules.md` is generated from them and checked in CI. The lint-kit
implements the same contract, so a repo on either layout gets the same table.

## Catalog entry

```json
{ "id": "acme/foreign-key-indexed", "summary": "...", "reason": "...", "ticket": "ABC-2240", "level": "L2", "docs": "https://..." }
```

- `id` required, the exact rule id the adapter reports in `enabledRules`.
- `summary` required, one sentence, at most 200 characters. `reason` required, one or two sentences, at most 300.
- `ticket` optional, `^[A-Z][A-Z0-9]+-\d+$`. `docs` optional, an https URL.
- `level` required: `L1` architecture and boundary rules, `L2` every other deterministic check (pseudo-rules included).
- Unknown keys, a missing field, a duplicate id and an em dash are errors (exit 2).

## Where entries live

| File | Owner | Content |
|---|---|---|
| `<kit>/catalog/*.json` | the kit (vendored with it) | `{ "version": 1, "rules": [...] }`, one file per rule family. The kit catalog covers the pseudo-rules (`parse-error`, `disable-directive`, `unused-disable-directive`), `not-in-allowed` and the rules of the shipped templates (`text/no-em-dash`, `text/no-literal-account-id`) |
| `trust-rules.catalog.json` | the repo | same shape; the rules the repo defines itself (its linter rules, its dependency-cruiser rules). An entry whose id is a kit id is an OVERRIDE and may carry only `id`, `reason` and `ticket` |

Automatic "why" from config: a `//` comment immediately above a rule key in the repo's JSONC linter config (oxlint,
stylelint, scope configs) and the `comment` field of a dependency-cruiser `forbidden` rule become the `reason` (and
the ticket when the text holds an issue key) of a KIT rule for that repo. Precedence: repo catalog, then config
comment, then kit catalog. A rule the repo catalog defines in full keeps its own reason.

## Generating and checking

- `node tools/trust-kit/rules-doc.mjs --write` creates or refreshes `docs/trust-rules.md` (deterministic: no dates, sorted by id).
- `node tools/trust-kit/rules-doc.mjs --check` exits 1 when the file is missing or stale, or when an enabled rule has
  no catalog entry (it lists the ids and where to add them). Exit 2 for a bad catalog, config or baseline.
- `ratchet --mode=update` regenerates the doc after writing the baseline; `check`, `pre-push` and `pre-commit` run the
  check (a pre-commit that shrinks the baseline regenerates and stages the doc instead), so CI fails on a stale doc with
  no new step. Only the standard gate config names (`trust-kit.config.json`, `trust-kit.<name>.config.json`) are documented.

When a rule's linter has no catalog entry yet, the fix is an entry in `trust-rules.catalog.json`, never an edit of the doc.
