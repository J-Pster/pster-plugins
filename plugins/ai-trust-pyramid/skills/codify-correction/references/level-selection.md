# Level selection

**When to read this.** You have a correction and need to decide where it should be enforced: type, built-in rule, custom rule, boundary rule, test, guard or prose. The full decision table with forty worked examples is `../../trust-pyramid/references/decision-table.md`; this file is the short form plus the techniques the loop uses.

## The ten questions, condensed

Ask in order. The first YES that survives the false-positive test decides the level. For high-risk rules add the defense-in-depth partner.

1. Can the wrong state be made impossible by the language (a closed union, a branded type, a private constructor, a narrower API)? Level 1.
2. Can the dangerous capability be removed or made default-deny (a module that cannot be imported, a path that cannot be resolved, a role that cannot write)? Level 1.
3. Does a built-in rule of a linter or compiler already detect it? Enable it as an error. Level 2.
4. Is it visible in one file's syntax? A custom lint rule or a structural rule (Semgrep, ast-grep). Level 2.
5. Is it an import between modules? A boundary rule whose `comment` is the fix. Level 2.
6. Is it a text fragment (a character, a phrase, an id)? The pattern adapter or a regex ratchet. Level 2.
7. Is it about what an agent does in the shell or editor, or does it need conversation context (owner approval)? An agent-guard rule. Level 2.
8. Is it behavior, not syntax (amounts, idempotency, ordering, privacy, parity between copies)? A test: contract, property, inventory or snapshot. Level 3.
9. Does it need CI context beyond a diff (replay all migrations on an empty database, compare two repos)? A CI job. Level 3.
10. Only judgment applies? Prose, shortened, with the reason it cannot be a check, and a cheap partial where one exists. Level 4.

The false-positive test: write three ordinary, correct pieces of code from the repository. If the check would flag any of them, narrow the check or move down a level. A noisy rule teaches everyone to suppress it.

## Type probes (level 1 proof)

When you remove the mistake by design, leave behind a probe that fails the build if the wrong code ever compiles again. TypeScript: a spec with `// @ts-expect-error <reason>` on each forbidden form (the compiler fails when the next line does not error), plus the valid forms that must compile. Other languages: `mypy --warn-unused-ignores`, `trybuild` or `compile_fail` doctests in Rust, a fixture package that must fail `go build`, a compile test or ArchUnit rule on the JVM. See `../templates/type-probe-spec.ts.md`.

Origin: an enum plus a union of two literals made "offer the legacy bank rail to a homeowner" unrepresentable at the API boundary; the probe spec pinned that two forbidden call forms stop compiling.

## Allowlist versus denylist

- A **denylist** ("do not import X") is easy to write and leaks: the next package, alias or wrapper is not on it.
- An **allowlist** ("this layer may import only A and B") is closed by construction, and a new module is forbidden until someone adds it on purpose, in a reviewed diff.
- Prefer the allowlist whenever the set of good things is small and stable (layers, public APIs, token names, route prefixes). Use a denylist for a short, known set of dangerous things that cannot be enumerated in the positive.
- Key allowlists by exact identifiers, never by regex suffix (see `false-positive-policy.md`).
- An allowlist entry that matches nothing fails ("stale: delete it"), so exemptions shrink.

## Make the wrong import impossible to resolve

Before writing a rule that detects a forbidden import, ask whether the import can be made impossible: a package boundary the build tool enforces (workspace visibility, an `exports` map, Java modules, Python `__all__` plus private naming, Go `internal/`), a path alias that does not exist for the forbidden module, or a separate package for a separate deployable so neither can reach the other's source. The best boundary rule is the one you never have to run.

Origin: two deployables that must never import each other's source got a named boundary rule; the owned-entity rule exists because one entity importing a foreign stub forced a datasource to register it, after which the generator could propose changes to a table another repository owns.

## When a test beats a lint rule

Use a test when the property is about behavior or a relationship, not a syntax shape:

- Idempotency of an event handler: send the event twice, assert one effect.
- Money arithmetic, rounding, ordering: property tests with a generator beat any regex.
- Parity between two repositories or two copies of a validator: a hash compare of the copied file, or a contract test over both outputs.
- Public routes versus gateway configuration, route inventories: an inventory check with a ceiling that only shrinks.
- Privacy and tenant isolation: a contract test that reads the real response shape.

A lint rule for these catches a name pattern (a heuristic) and misses the behavior. Do both only when the risk is high: the architecture removes the cheap mistakes, the test catches the rest.

## Escalate or defer

- If the right level needs a design change you cannot make now (a closed type that touches fifty files), enforce a cheaper partial today at level 2, register the row as `partial` with the exact gap, and put the L1 change in the plan.
- If the correction touches a database schema, stop at the proposal: the check can encode an approved convention, but the owner approves the design.
- If you cannot state the false-positive risk, you do not understand the rule yet. Go back to step 1 of the loop.

## Worked decisions

| Correction | Level chosen and why | Rejected options |
|---|---|---|
| "Homeowners must never be offered the legacy bank rail" | L1: the API accepts a closed union of two rails and validates the enum; a probe spec pins the forbidden literal; a boundary rule keeps the three payment modules from importing each other | a lint rule on the string `'ACH'` alone: catches the literal, not a new code path that builds it |
| "Do not use `setTimeout` for rendering" | L2 custom rule with alias handling: timers are legitimate elsewhere so they cannot be made unrepresentable | an import ban: `setTimeout` is a global, there is no import |
| "Every entity has a tenant column and an index on it" | L2 custom rule over entity decorators with a `globalEntities` option map and a reason per entry | a runtime assertion: too late, schema already exists |
| "Public routes are open at the gateway" | L3 contract test: two derived lists compared, allowlist only shrinks | a lint rule: the facts live in two files of different languages |
| "Never edit generated files" | L2 text check on changed paths plus a guard rule for the editor tool | prose only: agents copy established patterns, including edits to generated files |
| "Ask the owner before schema changes" | L2 agent guard reading the transcript for a structured answer, plus a lint rule that rejects entity edits without the approval marker | a CI check alone: too late, the table design already happened |
| "Prefer small PRs" | L4: no signature; cheap partial left as review lens | a size lint that blocks legitimate large refactors |

## Choosing between two levels that both work

1. Prefer the one that fails earliest (editor, then pre-commit, then pre-push, then CI). A rule found at commit time costs seconds; found in CI it costs a round trip.
2. Prefer the one with the smaller maintenance surface: a built-in rule beats a custom rule; one custom rule beats a plugin of ten.
3. Prefer the one that fails loudest: a type error and a failing test name the problem; a log warning does not.
4. When the cheap option has a hole, ship the cheap option now, record the exact gap as a `partial` row, and put the stronger one in the plan. A check that exists beats a perfect one that does not.
5. High-risk rules get two carriers (a type and a test, a lint rule and a guard) so one bypass is not the end.

## Cost of the wrong level

- Too high (an L1 redesign for a one-off): the correction waits weeks, and meanwhile the mistake repeats. Take the cheap partial first.
- Too low (prose for a mechanical rule): the next agent reads it, over-applies it or argues it away, and the file grows.
- Wrong carrier (a lint rule for a behavior): it catches a name pattern and misses the bug, giving false confidence. Pair it with a test or a type.
