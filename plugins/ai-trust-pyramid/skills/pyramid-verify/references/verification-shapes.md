# The four verification shapes

**When to read this.** Read it before you write any verification check. Almost every mechanism that proved useful in a
large payments backend and two client apps was one of four shapes; learn the shapes first, then pick the instance.
It also says what each shape catches and what it misses, so you do not oversell a green check.

## Why verification is level 3

Lint and types (level 2) answer "is this line shaped wrong". Verification answers "does the system behave and stay
consistent". It covers what no single-node rule can see: two sources of truth that must agree, a set that must be
fully registered, arithmetic that must conserve, an operation that must survive being delivered twice. Verification is
also where most agent tokens should go (D13): an agent that writes code is only as good as the check that can fail it.

## The four shapes

| # | Shape | One sentence | Fails when |
|---|---|---|---|
| 1 | Ratchet | A machine-readable baseline of legacy violations that can only shrink | a count grows, a rule leaves the gate |
| 2 | Inventory plus known-gap ceiling | A test discovers every instance of a thing and compares it with a committed registry | an instance is missing, stale, duplicated, unexplained, or the gap count grows |
| 3 | Contract between two sources of truth | Two config sources are read and compared, with a reviewed allowlist | a difference is not allowlisted, or an allowlist entry matches nothing |
| 4 | Mutation proof | Every detector is fed a synthetic violation and must fail | the detector stays green on a violation (it matches nothing) |

Shape 1 lives in the `ratchet-gate` skill. This skill ships shapes 2 and 3 as scripts, and teaches shape 4 as a rule
for everything it produces: **a check that cannot be shown to fail is not a check** (D5).

## Shape 2 in practice: inventory with a ceiling

Worked instance. A backend receives events from payment providers, queues and scheduled jobs. Any of them can deliver
twice. The team wanted "every entry point is safe under redelivery", which is not testable in one spec.

1. **Discover** every entry point: machine-called public routes (by guard name or path) plus every queue consumer
   (any non-test file that constructs a receive command).
2. **Register** each one in a data file: `{ key, kind, how }` with kind in `claim-store`, `unique-key`,
   `natural-state`, `read-only`, `KNOWN_GAP`.
3. **Compare** both ways. Missing, stale, duplicate, a `how` shorter than 10 characters, a gap count above the ceiling.
4. **Protect the discoverer**: a canary key it must always find, and a minimum count (the discoverer found more than 50
   entry points), so renaming a folder cannot make the test pass by finding nothing.
5. **Be honest**: about 40 percent of rows were `KNOWN_GAP` on day one. The ceiling was set to that real number and
   lowered with every fix. The mechanism does not fix idempotency; it makes every gap visible, countable and
   non-growing. The header of the registry says: fix a gap by adding a double-delivery test and changing its kind;
   never add a new `KNOWN_GAP`.

Catches: a new entry point shipped without anyone deciding how it handles redelivery. Misses: whether a row marked
`claim-store` really is safe (a registry says what someone claims; pair it with a replay test per row you care about,
`stateful-and-negative-control.md`).

Script: `scripts/inventory-check.mjs` (config template `templates/inventory.config.json`).

## Shape 3 in practice: contract between two sources

Worked instance A (routes). The application framework marks a route public; the API gateway in front of it has its own
authorizer. Unit tests passed while pre-login flows returned 401 in production, because the gateway still demanded a
token. A contract reads both: left = every route the framework marks public (from the route walker), right = every
route of the gateway export that has no security requirement. Normalize verb and path (`{id}` and `:id` become `:p`,
`{proxy+}` becomes `*`, drop the `/api` prefix), compute both directions:

- left-only: public in the app, closed at the gateway: a broken pre-login flow
- right-only: open at the gateway, public nowhere in the app: an orphan open door

About 30 internal machine routes legitimately differ; each is an allowlist entry with a one-line reason and a date, so
the exceptions are visible instead of hidden. A stale entry fails.

Worked instance B (a fixture). A constants file (an enum of values clients may see) is copied byte for byte into two
client repos, each with a test that compares its code with the copy. Adding a value in one place fails all three
suites until the copies change together. A pin (md5 in one test, `cmp` in CI) verifies the copies are identical.

Worked instance C (copies). A request signer is hand-copied into 15 serverless functions and one service. A manifest
lists the reference, the copies, and optionally forbidden text; the check fails on drift.

Catches: asymmetric drift between two systems that tests of each side cannot see. Misses: both sides wrong in the same
way; a source that is a stale export (the contract is only as fresh as its last export; record the export date).

Scripts: `scripts/contract-diff.mjs`, `scripts/copies-check.mjs`, fixture pins in `templates/pin-test.md`.

## Shape 2 variant: a policy table plus a snapshot

For "every route matching X must carry decorator Y": keep two layers.

1. **Rules table** (the policy as data): `{ name, applies: regex over "VERB /path", exempt: [...] }`. Every route that
   matches must carry the decorator. Stale exemptions fail.
2. **Snapshot** (the current state): every route that carries the decorator, one JSON object per line. A removed line
   means a protection silently disappeared; an added line means a new protected route.

Both a new violating route and a removed decorator fail. The snapshot is hand-reviewed; never regenerate it to silence
a failure. `--write` refuses any diff that adds or removes a line unless `--review` is also passed, because a removed line
is the dangerous direction; only a pure format fix is written without it. Script: `scripts/snapshot-check.mjs`.

## Heuristic contracts and their limits

A contract by name pattern (a response field named `email` or `phone`, a column ending in `_ciphertext`) is a
heuristic. It catches the common regression (someone adds a field) and not an adversarial rename. Say so in the check's
header, record each frozen field with the reason ("gated in the service", "about the caller only", "unverified, owner to
review") so the freeze does not become a lie, and pair the heuristic with architecture: a dependency rule that only the
crypto service may import the key client makes the rename useless.

## Pairing with architecture (level 1)

The best verification backs an architectural choice rather than replacing it. Example: a default-deny authorization
guard answers 403 for any route without an explicit declaration, and a boot assertion refuses to start the app; the
build-time test exists only to name the offending route. Make the unsafe state impossible at runtime first, then add the
check that tells the author what to declare.

## Choosing quickly

| Question | Shape |
|---|---|
| Values, math, parsing | property test (`property-testing.md`) |
| Ordering, duplicate delivery, state | stateful test plus inventory |
| Two sources must agree | contract with allowlist |
| A discoverable set must be fully registered | inventory with ceiling and canary |
| A policy per route or per field | rules table plus snapshot |
| Files copied between repos | copies manifest |
| Constants shared across platforms | fixture plus byte-identical check |
| UI and runtime flows | runtime verification (`runtime-verification.md`) |
| A narrow protocol or ordering bug | formal, only with conformance (`formal-verification.md`) |
| Are my tests any good | mutation testing (`mutation-testing.md`) |

## Evidence standard

Every verification you add ships with three proofs: it passes on the real tree, it fails on a synthetic violation
(the mutation proof, in the same file), and its failure message says what to write instead. Record what it does NOT
cover in the file header. A check without a "does not cover" line is an overclaim (D8).

Origin: all instances above came from one payments backend and its two client apps; they were frozen at their honest
starting counts and tightened over time.
