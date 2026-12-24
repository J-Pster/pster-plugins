# Runtime verification: give the agent the tools a human uses

**When to read this.** Read it when a change touches a screen, a flow or an API that a screen calls, and you need
evidence from the running app instead of from the diff. It covers the feature map, the reusable driver CLI, the
artifacts a reviewer should read, order-dependent specs, pin tests and post-deploy sanity checks.

## The idea

Review shrinks when verification produces artifacts a person can judge in seconds: a screenshot, a short recording, a
state chart, a console and network summary. The agent needs the same tools a human debugger has: a browser driven
through its debugging protocol, an emulator with a UI tree, the server log. Verification is also where most of the token
budget should go (D13); a runtime run is cheap compared with a wrong merge.

## 1. The feature map: shared vocabulary

A feature map is a committed JSON file listing every user-facing feature from the USER's point of view: an id, who can
reach it, which screens carry it, what gates it, which test covers it. It gives the agent and the human one name for
"the thing in the left sidebar", lets the agent resolve a feature name to a route instead of guessing URLs, and lets a
check fail when a screen is added without being classified. Schema and checks: `templates/feature-map.md`,
`scripts/feature-map-check.mjs`.

Fields that earned their place:

| Field | Purpose |
|---|---|
| `id` with an area prefix (`voting.list`) | stable name; grammar enforced |
| `userTypes` | who may reach it; compared with the audience the guards enforce |
| `routes` | the screen keys the extractor produces |
| `gate`, `gateKind` (`router-guard`, `capability-token`, `permission`, `none`) | how access is enforced; checked against the route chain |
| `public` | true only for pre-login features; an authenticated screen cannot lose its guard and a public one cannot gain it without editing the map |
| `audienceEnforcedBy` | the backend decorator or function that narrows the audience when the router does not |
| `twin` / parity decision | the same feature on the other platform, or `{ none: reason, ticket }` |
| `coveredBy` | `kind:value` entries (e2e spec, unit test, sanity check) that must resolve to an existing file |

### Extractor guards (blind spots fail loudly)

The extractor is the only framework-specific part. Parse with the language's AST, never a regex over text. Then make every
blind spot loud (pitfall P54):

- count raw tokens (every screen element or route object) and compare with the extracted keys (`rawCount`);
- fail on a second routes array in one file, a routes file no lazy loader reaches, two screens with one key, an aliased or
  destructured screen component, a navigator declared in an unexpected file type;
- keep one fixture per blind spot with the expected output.

### Access derived from code

Do not trust the declared `userTypes`. A table maps every guard to the audience it enforces (a list of user types, or
`null` if it does not narrow, or "runtime" if the audience comes from live data). A guard missing from the table FAILS,
so a new guard must be classified. A route's audience is the intersection of its narrowing guards over the route chain; a
feature's audience is the union over its routes; the declared set must be a subset of that audience.

### Parity and coverage baselines

Undecided parity and uncovered features are frozen in baselines with `maxEntries` equal to the entry count (the cap
ratchets down with the list). Reason vocabulary for "no twin" with a ticket requirement for `planned` and `real-gap`;
otherwise "no twin" turns into a silent excuse. A sibling repo's map is REQUIRED when configured (P55).

## 2. A reusable driver CLI

Do not let the agent improvise browser calls each run. Write a small CLI once (open a route as a user type, click by
accessible name, fill by label, expect text, take a screenshot, dump console and network). Benefits: cheaper in tokens,
testable, consistent, and the same commands work for a human. Rules: select by role or accessible name, never by CSS class;
wait on a condition, never on a fixed sleep (a lint rule bans real sleeps in tests); one scenario per run; seed the data
first.

## 3. Artifacts to review

Per scenario return: a screenshot of the feature itself (not the sign-in), a recording or state chart when the flow has
more than three steps, the console and network summary (a green screen with a console error is a failure), the server log
lines, a pass or fail per user type, and a list of what was NOT exercised. A state chart of the flow from the user's side
(states and transitions) is often the fastest thing for a reviewer to check against the intent.

`templates/verify-skill.md` is a skeleton for a per-project verification skill built from these parts.

## 4. Check computed values, not only pixels

For UI work with a design system, read the computed styles in the browser (border radius, token values) and compare them
with the design document before showing screenshots. A screenshot of a 16px radius looks fine; the computed value says 16.

## 5. Order-dependent specs and the seed matrix

A test runner that shuffles order exposes tests that leak state. Pin the seed from the environment, run a matrix of two
fixed seeds plus one random seed, print the replay command, and require every leg in branch protection. One real bug found
this way: a spec left a hint in local storage and a selection in session storage, so a dashboard spec failed only under one
seed. The fix was a suite-wide reset in `beforeEach`, not a retry. Template: `templates/seed-matrix.md`.

## 6. Pin tests for rules about files

A prose rule about files ("only this module may import that library", "this vendored patch needs device re-validation")
becomes a content or hash pin: a test that reads the source tree and asserts the rule, or pins the sha256 of a patch and
fails until a person re-validates and updates the hash in the same change. Template: `templates/pin-test.md`.

## 7. Concurrency tests worth writing

Token refresh: N parallel unauthorized responses trigger ONE refresh and each request retries once; a second failure signs
out. Type the test doubles (a generic spied helper) so the tests do not rot behind `any`.

## 8. Post-deploy sanity

A smoke test that runs after every deploy against the live site: sign in as a reviewer account, tour the main screens of
each profile, create and edit a record, sign out and in. It catches what no unit test can (a wrong MIME type on a static
asset served by the CDN, a missing environment variable). The same spec can run locally against a dev server. Keep it
short, owned, and required for the deploy to be considered done.

## 9. Limits

Runtime verification checks the flows you drive. It does not prove the absence of bugs, and it is the slowest layer; use
it for what lower layers cannot see, and keep the feature map check (sub-second, no build) in the fast path.

Origin: feature maps, parity baselines and the seed matrix came from two client apps (a web app and a mobile app) kept in
step by a shared vocabulary.
