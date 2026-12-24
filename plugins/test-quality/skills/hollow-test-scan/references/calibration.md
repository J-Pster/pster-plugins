# Calibration

Measured on 2026-12-12 against the BidChex backend, frontend and mobile repos, read-only. Spec paths are
relative to each repo root (`FE` = frontend, `M` = mobile, the rest are backend).

## Method

1. Full scan of each repo with `--json`.
2. Random sample per class, stratified across the three repos (fixed seed, `pick.mjs` in the session
   scratchpad), with the test source printed next to its classification.
3. Each test read by hand and given two judgments:
   - **P1, classification correct**: the test really has only the kind of oracle the class says (only echoes,
     only existence checks, only forwarded interactions, nothing live).
   - **P2, actionable**: the test is hollow in a way worth fixing. A correct echo of a rethrow, an allow-row of an
     authz table or a form that loads stored values is P1 correct and P2 not actionable.
4. Each P1 miss became a scanner change and a fixture test, then the scan was re-run and a fresh sample drawn.
   Three development rounds (about 40 tests) came before the measured rounds below. Precision is reported only
   on the final sample of each class, drawn after the last change that could affect it.

The target was P1 of at least 85% for `ECHO_ONLY` and `WEAK_ONLY`.

## Results

| Class | Sample | P1 | P2 |
|---|---|---|---|
| `ECHO_ONLY` | 14 (6 BE, 4 FE, 4 M) | 13/14 = **93%** | 6/14 = 43% |
| `WEAK_ONLY` | 13 (5 BE, 4 FE, 4 M) | 13/13 = **100%** | 9/13 = 69% (existence 7/9, ui-presence 2/4) |
| `INTERACTION_ONLY/forwarded` | 10 (4 BE, 3 FE, 3 M) | 9/10 = 90% | 3/10 = 30% |
| `INERT` | all 7 hits (all backend) | 7/7 = 100% | 7/7 = 100% |
| `MOCKS_SUT` | 4 | 4/4 | 4/4 |
| `PROD_IN_EXPECT` | 4 | 4/4 | 4/4 |

Development rounds for `ECHO_ONLY` went 64% (round 3) to 79% (round 4) to 93% (final). `ECHO_ONLY` P2 is low by
nature: a lot of correct echoes are legitimate (error propagation, verbatim pass-through claims, display of
stored values). The `identityClaim` field and the triage step in `SKILL.md` exist for that reason. `forwarded` P2
is lowest; treat it as a reading list, not a defect list.

## Final samples

### ECHO_ONLY

| Test | P1 | P2 | Note |
|---|---|---|---|
| packages.controller.spec.ts:146 | yes | yes | controller returns the service mock |
| web.service.spec.ts:123 | yes | yes | "first org" test with only one org: selection never exercised |
| support-interaction.service.spec.ts:1095 | no | no | recorded value was also an input literal inside an array; fixed (recursive input-literal rule) |
| auth.service.spec.ts:1897 | yes | yes | token from the mock returned unchanged |
| assets.service.task-access.spec.ts:346 | yes | no | allow-row of an access table; deny rows are independent |
| admin-app-config.service.spec.ts:237 | yes | yes | config read echoed |
| FE reports-tab.component.spec.ts:879 | yes | no | displays loaded data, intended |
| FE stripe-simulator-shim.spec.ts:92 | yes | no | shim forwards by design |
| FE package-image-cache.service.spec.ts:63 | yes | yes | cache test that never checks the second call is cached |
| FE account-tab.component.spec.ts:1965 | yes | no | title claims verbatim |
| M schedule-requests-api.ach-stripe-mandate.test.ts:44 | yes | no | API wrapper returns the body, intended |
| M upload-transport.test.ts:203 | yes | no | transport identity |
| M documents-backup.screen.test.tsx:218 | yes | no | loads stored values |
| M fetch-sync-window.test.ts:101 | yes | yes | filter test with a single candidate |

### WEAK_ONLY

| Test | P1 | P2 |
|---|---|---|
| chat-task-mention-followers.spec.ts:126 | yes | yes |
| admin-vendor-actions.service.spec.ts:119 | yes | yes |
| step-up-verify.dto.spec.ts:100 | yes | yes |
| update-vendor-payment-settings.dto.spec.ts:30 | yes | yes |
| twilio-webhook.service.spec.ts:206 | yes | yes |
| FE unifi-setup-panel.component.spec.ts:145 | yes | no |
| FE bid-processing-subscription.service.spec.ts:97 | yes | yes |
| FE auth-completion-state.component.spec.ts:57 | yes | yes |
| FE audit-insights-card.component.spec.ts:130 | yes | yes |
| M beacon-admin-form.test.tsx:41 | yes | yes |
| M api-client.void.test.ts:55 | yes | no |
| M equipment-registry-detail.screen.test.tsx:239 | yes | no |
| M board-owners.screen.test.tsx:400 | yes | no |

### INTERACTION_ONLY/forwarded

| Test | P1 | P2 | Note |
|---|---|---|---|
| chat-api.kermit-ask.spec.ts:350 | yes | yes | |
| unifi-carrier-code.service.spec.ts:139 | yes | yes | |
| chat-project-conversation.provisioner.spec.ts:130 | yes | no | |
| assets.service.spec.ts:3655 | yes | yes | |
| FE error-capture.service.spec.ts:587 | yes | no | |
| FE unifi-default-pin-modal.component.spec.ts:179 | yes | no | |
| FE invitation-acceptance.service.spec.ts:317 | yes | no | |
| M board-owners.screen.test.tsx:357 | yes | no | |
| M tenant-applications-api.test.ts:86 | no | no | title "at most one" is a count contract; fixed (count-title words) |
| M calendar-sync-card.test.tsx:66 | yes | no | |

### INERT (every hit)

search-windows.spec.ts:519, kermit-tool-schemas.spec.ts:94, roles.seed.idempotency.spec.ts:188,
dues-manage.guard.golden.spec.ts:658, front-desk-handbook.service.spec.ts:17,
translation-persistence.integration.spec.ts:1114 (all `conditional`: assertions inside a loop `if`), and
ach-batches.service.spec.ts:510 (`none`: asserts nothing, in a T0 payments spec). All seven are real.

### Flags spot-checked

- `PROD_IN_EXPECT` 4/4: expected values computed with `hashCapabilityToken`, `clipObjectKey`,
  `getAllDocumentPairs`, `protectRefreshSlot`.
- `MOCKS_SUT` 4/4.
- `GUARD_BYPASS`: mostly collateral `JwtAuthGuard`/`StepUpGuard` overrides in controller unit specs. The detail
  says whether the overridden guard is the one the spec is about; the heuristic for that is weak, so this flag is
  a reading list.

## Notable real findings

- `charge-posting.service.spec.ts:618`: the title says the posting "rolls back", the test only checks that the
  error propagates (ECHO of the rejection). Money path; the rollback has no assertion.
- `ach-batches.service.spec.ts:510`: no assertion at all, T0 payments.
- FE `package-image-cache.service.spec.ts:63`: a cache test that never checks caching.

## Scanner changes caused by misclassifications

The main changes have fixture cases in `scripts/tests/` (`calibration refinements` and the decoy tests).

| Miss seen in a sample | Change |
|---|---|
| a number or object that matched a mock by coincidence | key-set rule: a literal under a key no double produced is not an echo |
| fake socket or mailer recordings counted as sources | fakes detected by class name or local class; `RECORDING_NAME` reads are not echoes |
| expected value picked from an array of candidate literals | array-literal and selectable-id exclusions; once-chains count as selection |
| value captured inside a `mockImplementation` closure | captured variables tracked as sources (`capturedFrom`) |
| `toHaveBeenCalledTimes(1)` after "not called again" | repeated count on the same callee, or a count word in the title or file name, makes it computed |
| a literal the test typed into the form also seeded in a mock | input-literal rule (setters, builders, RNTL `changeText`), later made recursive into arrays |
| RNTL text composed from a source and a literal | `presenceKind`: composed text is independent; implicit `getBy*` is never an echo |
| two sources merged by the SUT | spread composition of 2+ sources is independent |
| `toBeGreaterThan` treated as weak | relational matchers are independent |
| type-level tests (`expectTypeOf`, `@ts-expect-error`) were INERT | counted as independent |
| `if/else` with both branches asserting was conditional | live when both branches assert |
| `const r = expect(p).rejects` alias lost | expect aliases followed |
| `resolves.toBeNull` weak | independent (null is the contract) |
| `toEqual([])` always weak | weak only when the test set the double to `[]` |
| `Logger.prototype` spies flagged as `MOCK_NON_OWNED` | logger and console excluded |
| `KEY_ORDER_EQUALITY` on one-key arrays | needs 2+ keys |
| mixed "shows X, hides Y" tests were weak | presence plus absence counts as UI state |
| helper-assertion functions (`expectMoney`, `expectCall`) ignored | analyzed locally and in imported test helpers |
| fixture folder paths looked like test-only code for `PROD_IN_EXPECT` | test-path rule applied to the repo-relative path |

## Counts per repo (round 4; round 5 numbers are in the next section)

| Repo | Files | Tests | Time | INERT | ECHO_ONLY | WEAK_ONLY | INTERACTION_ONLY | INDEPENDENT |
|---|---|---|---|---|---|---|---|---|
| backend | 1714 | 25206 | 29.2 s* | 7 | 722 | 615 | 3179 | 20683 |
| frontend | 750 | 10922 | 15.2 s* | 0 | 72 | 474 | 887 | 9489 |
| mobile | 890 | 8128 | 12.0 s* | 0 | 77 | 614 | 1113 | 6324 |

\* Wall time on a machine at load average about 40; the backend took 9 to 10 s at normal load.

Sub-classes:

- backend: ECHO logic 398, passthrough 270, unknown 54; WEAK existence 603, ui-presence 5, snapshot 7;
  INTERACTION computed 1792, negative 973, forwarded 414; INERT conditional 6, none 1.
- frontend: ECHO logic 44, passthrough 4, unknown 24; WEAK existence 403, ui-presence 71; INTERACTION computed
  497, negative 294, forwarded 96.
- mobile: ECHO logic 41, unknown 36; WEAK existence 92, ui-presence 522; INTERACTION computed 673, negative 347,
  forwarded 93.

Flags:

- backend: CALL_COUNT_NON_CONTRACT 659, PASSTHROUGH_SUT 415, PRIVATE_ACCESS 309, MOCKS_SUT 297, REFLECTION 225,
  MOCK_NON_OWNED 148, PROD_IN_EXPECT 130, KEY_ORDER_EQUALITY 34, GUARD_BYPASS 30, SNAPSHOT_ONLY 7.
- frontend: CALL_COUNT_NON_CONTRACT 433, PRIVATE_ACCESS 418, MOCKS_SUT 42, PASSTHROUGH_SUT 35, PROD_IN_EXPECT
  11, MOCK_NON_OWNED 11, GUARD_BYPASS 5, REFLECTION 3, KEY_ORDER_EQUALITY 2.
- mobile: CALL_COUNT_NON_CONTRACT 480, MOCK_NON_OWNED 100, PROD_IN_EXPECT 33, KEY_ORDER_EQUALITY 21, REFLECTION 1.

T0/T1 (auth, tenant, money) hollow-ish tests: backend ECHO 230, WEAK 214, forwarded 148, INERT 3; frontend WEAK
85, ECHO 14, forwarded 12; mobile WEAK 111, forwarded 25, ECHO 22.

For comparison, the round-2 prototype found ECHO 620, WEAK 703, NO_EXPECT 74 on the backend. The drop in INERT
(74 to 7) comes from following helper assertions, `beforeEach` scope and type-level tests. The WEAK drop comes
from taking the strongest assertion per test.

## Round 5 (2026-12-12): eval-driven fixes and four new flags

The calibration eval (`eval/`, 79 seeded cases) named six scanner gaps. Each fix started with a red fixture test in
`scripts/tests/` (the `fix 1`..`fix 6` and `spot-check refinements` tests): loops, number-only JSON key order,
PROD_IN_EXPECT from the SUT module, SUT resolution by imports, inline-snapshot literals, and the flags
`RETRY_MASK`, `STATUS_ONLY`, `ALLOW_ALL_DOUBLE`, `TYPEOF_ONLY`. Tuning used the dev split only. The held-out
numbers are reported, not tuned on.

### Eval, static view (co-located spec)

| Measure | Round 4 | Round 5 |
|---|---|---|
| Hollow + brittle detected, all (scored flags) | 24/45 | 28/45 |
| ...dev / held-out | 16/30 / 8/15 | 20/30 / 8/15 |
| ...counting the 4 new flags too* | 24/45 | 35/45 (dev 25/30, held-out 10/15) |
| False flags on good tests + decoys | 3/34 (dev 2, held-out 1) | 0/34 (dev 0, held-out 0), also with the new flags |
| Spec in its own folder (scored flags) | 26/45 | 28/45 (35/45 with the new flags) |
| node:assert view | 15/45 | 18/45 (false flags 2/34, unchanged) |

\* `eval/lib/score.mjs` lists the static flags it scores. The four new flags are not on that list yet, so the
official number is the first row. Per category the new flags hit H7 (2/2 dev), H8 (2/2), H13 (2/2) and H1 b
(TYPEOF). In the own-folder view one held-out case went from detected to not detected. The likely cause is the
input-literal rule: once the SUT resolves, a literal driven in as input stops counting as an echo. The same thing
happened to dev h06-b, which now matches its co-located result. The held-out case was not opened.

### Repos (same day, trees had moved since round 4: +106/+22/+23 spec files)

Fix 1 alone adds 5 / 72 / 2 tests (backend / frontend / mobile), measured against a copy with the loop walk
disabled. `parametrized` tests in total (it.each plus loops): 1006 / 81 / 278.

### New flags spot-checked (backend, quoted lines)

- `STATUS_ONLY`, 3 hits, all read: 3/3 correct. Examples: `manco-impersonation.e2e-spec.ts:588`
  `expect(res.status).toBe(201)` plus two `typeof ... toBe('string')`, with the title "201 with url and token".
  Also `ph5a-w2-...ach.http.e2e-spec.ts:360` (200 plus `token).toBeDefined()`) and `app-body-parsers.spec.ts:288`
  (201 plus `bytes > 0`). The first draft (23 hits) also flagged `f.expectGolden(...)` body checks and
  authorization-matrix allow rows. Both are fixed now (the expect* helper methods and the authz matrix rule).
- `ALLOW_ALL_DOUBLE`, 1 hit, read: correct. `task-followers.service.spec.ts:59`
  `canBeAssigneeForVendor: jest.fn().mockResolvedValue(true)`, test "allows VENDOR follower ..." (no deny row in
  the file). The first draft had 216 hits, almost all collateral or data: `canSeeOthersEmails: true` and
  `canSendEvent` doubles in tests that are not about authorization. Those led to the data rule and the title gate.
  Frontend has 25 hits, mostly `permissionServiceMock.canAssignTasks.mockReturnValue(true)` in "hides X without
  permission Y" tests. They were not hand-checked and are likely collateral.
- `TYPEOF_ONLY`, 39 hits, 5 sampled: P1 5/5, P2 about 3/5. Real examples:
  `voip-push.service.spec.ts:952` `expect(rows[0].revokedAt).toBeInstanceOf(Date)` for "revokes the active
  tokens"; `notice-mailing-labels.spec.ts:39` `resolves.toBeInstanceOf(Buffer)` for "wraps and shrinks a long
  name". The rest are DI or instantiation smoke tests (`toBeInstanceOf(BidAnalysisService)`). The first draft also
  flagged `.catch(e => e)).toBeInstanceOf(NotFoundException)` (fixed: an error class is the contract).
- `RETRY_MASK`: 0 hits in all three repos. No spec uses `jest.retryTimes` or a retry option.
- `PROD_IN_EXPECT` from the SUT module: 39 of the 151 backend hits; 4 sampled, 4/4 correct (`overdueReminderEntityId`,
  `hashPhoneNumber`, `kermitGreetingFor`, `ACCESS_VISITOR_PATH` computing the expected value).

| Repo | Files | Tests | INERT | ECHO_ONLY | WEAK_ONLY | INTERACTION_ONLY | INDEPENDENT |
|---|---|---|---|---|---|---|---|
| backend | 1820 | 26483 | 12 | 718 | 634 | 3184 | 21935 |
| frontend | 772 | 11094 | 0 | 72 | 482 | 889 | 9651 |
| mobile | 913 | 8312 | 0 | 76 | 622 | 1116 | 6498 |

Flags:

- backend: CALL_COUNT_NON_CONTRACT 659, PASSTHROUGH_SUT 424, PRIVATE_ACCESS 304, MOCKS_SUT 293, REFLECTION 226,
  PROD_IN_EXPECT 151 (was 130), MOCK_NON_OWNED 148, KEY_ORDER_EQUALITY 39, TYPEOF_ONLY 39, GUARD_BYPASS 36,
  SNAPSHOT_ONLY 7, STATUS_ONLY 3, ALLOW_ALL_DOUBLE 1.
- frontend: CALL_COUNT_NON_CONTRACT 436, PRIVATE_ACCESS 432 (was 418), MOCKS_SUT 38, PASSTHROUGH_SUT 35,
  ALLOW_ALL_DOUBLE 25, PROD_IN_EXPECT 12, MOCK_NON_OWNED 11, TYPEOF_ONLY 5, GUARD_BYPASS 5, REFLECTION 3,
  KEY_ORDER_EQUALITY 2.
- mobile: CALL_COUNT_NON_CONTRACT 487, MOCK_NON_OWNED 100, PROD_IN_EXPECT 45 (was 33), KEY_ORDER_EQUALITY 22,
  TYPEOF_ONLY 4, MOCKS_SUT 4 (was 0), REFLECTION 1, ALLOW_ALL_DOUBLE 1.

The backend INERT/none count went from 1 to 6. The new hits are new e2e files (`test/chat-legacy/*`) whose local
`golden(...)` helper calls an imported `expectMatchesLegacyGolden`. A helper that only calls another `expect*`
function is not yet recognized as asserting. That is a known false positive and has not been fixed.

## Limits

- Samples are small (10 to 14 per class). The 95% interval on 13/14 is roughly 66% to 100%. Re-sample after any
  scanner change.
- `ECHO_ONLY/unknown` (SUT not resolved) was not sampled separately.
- `INTERACTION_ONLY/computed` and `negative` were not sampled; they rank above echo and are not reported as
  hollow by default.
- Mock factories more than one import away, and values built at run time, are invisible.
