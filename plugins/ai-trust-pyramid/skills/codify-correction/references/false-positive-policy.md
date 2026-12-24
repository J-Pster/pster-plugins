# False-positive policy

**When to read this.** Before shipping a new rule, when a rule is generating complaints, or when someone proposes a big text ban. False positives are the fastest way to lose trust in a gate: people learn to suppress, and agents learn to add disable comments.

## Principles

1. **Anchor the pattern.** An unanchored regex matches things nobody meant: a color rule that flagged the string `'#feedback'`, a hex-alpha rule that flagged element ids, a role rule that flagged account types that merely contained the word. Anchor start and end, require word boundaries, match a closed shape (a hex color has 3, 4, 6 or 8 hex digits), and test the near misses.
2. **Allowlist by exact key, not by regex suffix.** "Names ending in `Id` are fine" lets `paidId`-style accidents through and hides real hits. Allow exact identifiers (`organizationId`, `userId`) in a map, each with a reason string. Add a new key in a reviewed diff.
3. **A patch release and a test per false positive.** When a false positive is reported, add its code as a `valid` test case first (it must fail against the current rule), then fix the rule, then release a patch and sync consumers. The test keeps it from coming back.
4. **Ship adversarial-variant tests.** Before release, review the rule for syntax variants: computed members (`obj['x']`), `self.` and `globalThis.` aliases, `as` and non-null wrappers, direct property assignment, optional chains, destructuring. Add the ones you detect as `invalid`, the ones you consciously miss to the README "NOT detected" list. Security rules need this review by someone who did not write the rule.
5. **Narrow later instead of big-bang sweeps.** Naive text bans are noisy: a `BigInt` call on a string read from a database is legitimate. Enable the rule, freeze the legacy hits in the baseline, and narrow the rule as real false positives appear. Do not sweep the repository in one commit.
6. **Third-party-required patterns are not violations.** A vendor's required `X-API-Key` header, a library's mandatory callback shape, a protocol-defined field name: freeze them with a reason or put them on the allowlist with the reason. Never hide them behind a disable comment.
7. **Measure the hit rate.** Count hits per rule over the repository before enabling. A rule with hundreds of hits in code that reviewers consider fine is a bad rule or a bad scope: narrow it before it lands.
8. **Bulk mechanical rewrites need tests that exercise the rewritten strings.** Origin: replacing a character by script turned a regex escape for the dash character into the literal digits of its code point and silently broke customer-import regexes. When cleaning legacy hits by script, add tests over the rewritten literals.

## Review loop (monthly)

Run this with the operating cadence (`../../trust-coverage/references/operating-cadence.md`):

1. List the rules with the most suppression attempts, frozen growth requests or complaints in review.
2. For each, read ten of its hits. If more than two are false positives, narrow the rule (patch release, test per case).
3. If a rule can no longer be broken (the type forbids it, the dependency is gone), retire it: remove the rule, its baseline entries and its prose together.
4. If a rule is right but the legacy is huge, keep it frozen and schedule burn-down; do not weaken the rule.

## Anti-patterns

- "Warn first, error later": a warn tier is never baselined by most tools and is read as prose. Ship as an error with legacy frozen.
- A global opt-out env var or a feature flag for a rule: a rule that can be turned off is a suggestion.
- Fixing a false positive by excluding a folder: the folder never comes back under the rule. Fix the rule.
- Widening an allowlist in the same commit that needs the exemption without a reason string.
- Declaring a hit a false positive without a test that pins the correct code as `valid`.

## Residual risk written down

Every rule's README entry lists what it does NOT detect, and every allowlist entry carries a reason. Honest holes beat hidden ones: the list tells reviewers where to look and tells the next author what to widen.

## Worked false positives

| Report | Root cause | Fix and test |
|---|---|---|
| A color rule flagged the string `'#feedback'` in a router fragment | the pattern matched `#` followed by letters, and `feedback` starts with hex letters | require the whole string to be a hex color of 3, 4, 6 or 8 hex digits; add `valid: '#feedback'` and `valid: '#fed'` only when 3 digits are the intended shape |
| An alpha-suffix rule flagged template strings like `${ROW_PREFIX}d1` | it looked at any identifier followed by two characters | only flag identifiers whose names suggest a color (color, tint, background, accent, primary); `valid` for the id case |
| A role-name rule flagged account types that merely contained a role word | it compared against a closed list of role names on any operand | count role names only against operands whose name ends in role; account-type checks are `valid` |
| A text rule flagged a legitimate `BigInt` call on a database-read string | the ban was broader than the mistake (money amounts) | freeze legacy, narrow to names ending in `Cents`, later move to a typed boundary |
| A vendor-required `X-API-Key` header tripped the static-key rule | the header is a third-party contract, not our own service-to-service auth | allowlist the single call site with a reason |

## Triage questions for a reported false positive

1. Is the flagged code correct by the team's own rules? If not, it is a true positive and the report is a request to relax the rule: decline, or take it to the owner.
2. What is the smallest change to the selector that excludes it without excluding the real mistake? Prefer anchoring or a closed shape to adding an exemption.
3. Could the same pattern appear again somewhere else? Add the whole class as `valid` tests, not just the one instance.
4. Does the fix open a new hole? Add the nearest bad variant as `invalid` in the same change.
5. Does it need an exemption? Then it goes in the options map with a reason, in a reviewed diff.

## Signals that a rule is too broad

- Suppression comments for it appear in the first week.
- Authors rewrite correct code into odd shapes to dodge it.
- Reviewers say "ignore that rule" out loud.
- The frozen count dwarfs the number of real bugs a sample finds.

Any one of these means: narrow it now. A rule that people work around is worse than no rule, because it trains the habit of working around the gate.
