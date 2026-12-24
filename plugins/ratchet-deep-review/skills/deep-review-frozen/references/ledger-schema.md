# Ledger record format

The ledger is `.ratchet-review/ledger.jsonl` at the repo root: one JSON object per line, append-only, latest record
per `fingerprint` wins. `ledger.mjs append` validates every record before writing; `ledger.mjs validate` re-checks
the whole file. The rules below are enforced in code, so the model cannot talk its way past them.

## Fields

| Field | Required | Notes |
|---|---|---|
| `rule` | always | Rule id as the baseline stores it. |
| `file` | always | Repo-relative path as the baseline stores it. |
| `excerpt` or `symbol` | always, unless `scope` is `file-rule` | The flagged line text, or the enclosing function. Part of the fingerprint. |
| `scope` | optional | `file-rule` when one verdict covers every entry of the rule in that file (batched type-safety tiers). |
| `line` | optional | Line at review time; not part of the fingerprint because lines move. |
| `tier` | optional | Tier id from the queue. |
| `claim` | always | One sentence: untrusted data reaches a dangerous operation without the required protection, or the invariant that breaks. |
| `verdict` | always | `TRUE_BUG`, `LATENT_RISK`, `HARMLESS`, `UNDETERMINED`, `DUPLICATE`. |
| `status` | always | Agents write `underReview`; only a human (`--human`) writes `accepted` or `rejected`. |
| `date` | filled | `YYYY-MM-DD`; `append` fills today when absent. |
| `fingerprint` | filled | sha1 of rule, file, symbol and whitespace-normalized excerpt (16 hex). |
| `evidence` | per verdict | Array of `{file, line, note}`; every item needs a file and a positive line. |
| `justification` | HARMLESS | `component_not_present`, `vulnerable_code_not_in_execute_path`, `cannot_be_controlled_by_adversary`, `inline_mitigations_already_exist`, `not_a_security_issue`. |
| `invalidation` | HARMLESS | The change that would void the verdict (for example "a route starts passing user input here"). |
| `severity` | TRUE_BUG, LATENT_RISK | `critical`, `high`, `medium`, `low`, `info`. |
| `evidence_class` | TRUE_BUG, LATENT_RISK | `executed_test`, `traced_path`, `pattern_only`. A high or critical TRUE_BUG cannot be `pattern_only`. |
| `cwe` | recommended | Most specific CWE id. |
| `deciding_fact` | UNDETERMINED | The smallest fact that would decide it, and who can answer. |
| `duplicate_of` | DUPLICATE | Fingerprint or `root_cause_group` of the kept record. |
| `root_cause_group` | recommended | Groups records one patch will fix. |
| `verifiers` | recommended | `[{result, note}]` with `REFUTED`, `COULD_NOT_REFUTE`, `NEEDS_TEST`, `UNCLEAR`. |
| `fix` | when acted on | `{state, test, files, reason}`; `state` is `fixed`, `no_change`, `blocked` or `open`. A fixed TRUE_BUG needs `test`; `blocked` needs `reason`. |

## Example

```json
{"rule":"typescript/no-misused-promises","file":"src/orders/orders.guard.ts","symbol":"OrdersGuard.canActivate",
 "excerpt":"if (this.permissions.can(user, 'orders.read')) {","tier":"T2-runtime",
 "claim":"An async permission check is used in an if without await, so the promise is always truthy and every caller passes.",
 "verdict":"TRUE_BUG","status":"underReview","severity":"high","evidence_class":"executed_test","cwe":"CWE-863",
 "evidence":[{"file":"src/orders/orders.guard.ts","line":41,"note":"Promise used as condition"}],
 "verifiers":[{"result":"COULD_NOT_REFUTE"},{"result":"NEEDS_TEST"}],
 "fix":{"state":"fixed","test":"src/orders/orders.guard.spec.ts","files":["src/orders/orders.guard.ts"]}}
```

## Why these rules

- HARMLESS must cite its control and its invalidation: a verdict without them cannot be re-checked when the code
  moves, and a wrong HARMLESS is the costly error (the bug stays frozen and forgotten).
- Agents cannot accept: review proposes, a human decides.
- `coverage` compares the ledger with the baseline's (file, rule) pairs, so a run cannot claim completeness it did
  not reach, and refuses a baseline with zero entries.
