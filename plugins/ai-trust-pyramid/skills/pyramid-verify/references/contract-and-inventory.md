# Contract and inventory checks in detail

**When to read this.** Read it when you are about to build an inventory test, a contract test, a snapshot, a copies
manifest or a cross-repo fixture, or when one of the five scripts fails and you need to know why it is built the way it
is. It covers discovery design, two-sided lists, normalization, route walkers per framework, and the CI limits.

## 1. Discovery is the weak point

An inventory is only as good as its discoverer. Every discoverer needs three guards, all enforced by
`inventory-check.mjs`:

1. **Canary.** A key the discoverer must always find (`POST /payments/webhook`). When someone renames the folder or the
   decorator the discoverer relies on, the canary disappears and the check fails instead of passing on an empty set.
2. **Minimum count.** Set `minCount` to about 80 percent of today's count. A discoverer that quietly finds half of
   everything fails.
3. **Zero is a failure.** A discoverer that finds nothing never passes; a discoverer that crashes exits 2.

Write the discoverer to print keys, not to decide anything. Keys are stable strings: `VERB /path`, `queue:name`,
`table.column`, `FLAG_NAME`.

## 2. Two-sided lists (D7)

Every list that records an exception is checked from both sides:

| List | Fails when it is too small | Fails when it is too big |
|---|---|---|
| Registry | an instance has no row (`missing`) | a row matches nothing (`stale`) |
| Allowlist (contract) | a difference is unlisted | an entry matches no difference (`stale`) |
| Known-gap ceiling | gap rows exceed it (`gap-over-ceiling`) | gap rows are below it (`ceiling-slack`: lower it) |
| Baseline `maxEntries` | fewer than the count (impossible to freeze) | more than the count (`baseline-cap`) |

The second column is what makes debt shrink monotonically: freed room cannot be reused, because the check forces the cap
down in the same change that closed the gap.

## 3. Registry rows

```json
[
  { "key": "POST /payments/webhook", "kind": "claim-store", "how": "claims the provider event id by unique insert" },
  { "key": "queue:invoice-created",  "kind": "KNOWN_GAP",   "how": "redelivery safety not pinned by a spec yet" }
]
```

Rules: `how` explains the mechanism, at least `minHowLength` characters; a `read-only` kind is valid only on a
non-mutating key (add a per-kind rule in your own wrapper if you need it); a new `KNOWN_GAP` needs a reviewer. Group
legacy gaps by a short reason string so a person can see why they were frozen.

## 4. Contract normalization

Two systems spell the same route differently. Normalize to one spelling BEFORE comparing, and test the normalizer:

- upper-case the verb; drop the query string; strip a deployment prefix (`/api`);
- parameters: `{id}`, `:id`, `<id>`, `[id]` all become `:p`; greedy `{proxy+}` becomes `*`;
- collapse repeated slashes, drop a trailing slash (except the root);
- skip what is not a route (`OPTIONS`, a catch-all `ANY` that a gateway adds).

`contract-diff.mjs` ships `verb-path`, `lowercase` and `identity`, and reads an OpenAPI export directly
(`openapi-no-security` keeps operations whose effective `security` is empty; an operation-level `security: []` overrides
a document-level one). For anything else write a small extractor that prints keys and use `identity`.

Directions matter and are named in messages: `left-only` (in the left source, absent from the right) and `right-only`.
An allowlist entry names its direction, so allowing one way never silently allows the other.

## 5. Allowlist entries

`{ direction, key, reason, addedAt }`. The reason is a sentence ("internal machine route, called over a private path,
guarded by an IAM check"), not "ok" and not "legacy". `addedAt` makes the age of an exception visible; review the oldest
entries first. An entry with no real reason is written honestly as "unreviewed" and counted; the point is to see the
size of the unknown, not to hide it.

An allowlist is text an agent can write. It is a review trigger, never an authorization: pair it with a separate
reviewer pass and, for security contracts, CODEOWNERS on the allowlist file (pitfall P78).

## 6. Route walkers per framework

A contract or inventory usually starts by listing routes. The walker is framework-specific, 30 to 100 lines, and prints
keys. Starting points (verify each against the installed version, P94):

| Framework | Where the routes are visible |
|---|---|
| NestJS | Reflect metadata on every controller class: the controller path plus each handler's path and method, plus guard and decorator metadata |
| Express and Koa | walk `app._router.stack` (Express) or the registered router layers; or boot the app in a test and read the router |
| Spring | `RequestMappingHandlerMapping.getHandlerMethods()` in a test context |
| Rails | `Rails.application.routes.routes` (or `bin/rails routes --expanded`) |
| FastAPI and Flask | `app.routes` (FastAPI), `app.url_map.iter_rules()` (Flask) |
| Go (chi, gin, echo) | the router's `Walk` or `Routes()` function |
| Laravel | `php artisan route:list --json` |

Also scan for raw registrations the walker cannot see (a route added on the underlying server object, a websocket
endpoint): a regex scan for registration calls, with its own small allowlist keyed by `(file, snippet, count)`.

## 7. Snapshot discipline

`snapshot-check.mjs` stores one JSON object per line, keys sorted, lines sorted. That format is what makes a diff
reviewable line by line. `--write` refuses when lines are added unless `--review` is also passed: removing a line (a
protection that went away) and adding a line (a new exposure) are different decisions. Never regenerate the snapshot to
silence a failure you have not read. Split rules from snapshot: rules say what MUST hold, the snapshot records what holds.

## 8. Cross-repo fixtures and copies

For a value shared by two repos (an enum vocabulary, a design token set, a money contract with test cases):

1. One repo owns the fixture JSON; the other holds a byte-identical copy.
2. Each repo has a test comparing its code with its copy (enum values equal the fixture).
3. A pin makes the copies identical: md5 or sha256 in one repo's test, `cmp` of both files in CI.
4. Derive names from types, not regex: read the union type or enum with the language's type checker so renames are seen.

For code that is copied (not data), use `copies-check.mjs`: `whole-file` mode compares the normalized text (CRLF to LF,
trailing whitespace dropped); `extract` mode compares only fragments matched by regexes (for copies that legitimately
differ elsewhere); `forbid` lists text that must not return (a removed fallback environment variable); `discovery.fileName`
fails on a copy nobody listed. A regex that matches nothing in the REFERENCE is reported, never skipped. A missing
checkout exits 2 (setup), so it is never mistaken for drift or for a pass.

## 9. When the second source lives in another checkout

Fail loud, then give an explicit, logged escape hatch:

- Missing file: exit 2 with the path and the instruction to check out the other repository.
- Local machines that cannot have the checkout set `TRUST_CONTRACT_SKIP=<contract name>`: the script prints a WARNING that
  the contract proved nothing and exits 0. CI must never set it. The hatch is itself tested.
- A sibling feature map is REQUIRED when configured (pitfall P55).

Known CI limit: a pull request that changes both repos passes only after the other repo's change has merged, because each
repo's CI sees the other's default branch. Say so in the CI comment and merge in dependency order.

## 10. The export is a point in time

A contract against an exported snapshot of a remote system (a gateway export) is only as fresh as the last export.
Record the export date next to the file, and re-export on a schedule or in the pipeline that changes the remote system.

Origin: the gateway contract, the entry-point inventory with 61 known gaps, the byte-identical enum fixture and the signer
copies check all came from one backend and its clients; the numbers are examples, not targets.
