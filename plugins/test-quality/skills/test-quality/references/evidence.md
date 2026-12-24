# The evidence behind the rules

Every number here was checked against its primary source on 2026-12-12 (adversarial verification round). Rows marked
*claim* were not re-verified. Almost all of this evidence comes from Java; JavaScript has no usable real-fault
benchmark (BugsJS is largely unusable on modern Node), so the direction transfers to TypeScript and the magnitudes
are uncertain. URLs are in `sources.md`.

## 1. Coverage says what is untested, not what is tested

| Finding | Number | Source |
|---|---|---|
| Coverage vs effectiveness once suite size is controlled | low to moderate correlation; "stronger forms of coverage do not provide greater insight" (31,000 suites, 5 systems) | Inozemtseva & Holmes, ICSE 2014 |
| Real faults found by control-flow coverage criteria | statement 10%, branch 19%, MC/DC 19%; all control-flow criteria together 28%; 15% of faults missed by every criterion, mostly missing logic | Hemmati, QRS 2015 |
| Executed but never checked by any assertion | 34 percentage points on average between statement and checked coverage (13 apps, 16K tests) | Hossain et al., ICSE 2023 |
| Pseudo-tested methods (body deleted, every test still green) | unit tests 11.4% mean, system tests 35.5%; up to 71.4% in one project. The authors keep coverage as a valid indicator **for unit tests**, not for broad tests | Niedermayr et al., 2016 |
| Across projects | statement coverage still separates badly from decently tested projects (*claim*: R² 0.94) | Gopinath et al., ICSE 2014 |
| Google practice | no global threshold; 60/75/90 as guidance; 90 to 99% per commit is reasonable; recommends mutation testing | Google Testing Blog 2020 |

Use: coverage of changed lines is a precondition (an uncovered changed line is surely untested). It never ranks
tests and never proves a test checks anything.

## 2. Breaking the code is the test of a test

| Finding | Number | Source |
|---|---|---|
| Real faults coupled to common mutants | 73% of 357 real faults; 17% cannot be coupled (algorithm changes, deleted code) | Just et al., FSE 2014 |
| Mutation vs coverage as fault detection rises | mutation score rose in 75% of pairs, statement coverage in 46% | Just et al., FSE 2014 |
| Mutation score vs real faults, size controlled | weak (0.05 to 0.20), yet the top-scoring suites find significantly more faults | Papadakis et al., ICSE 2018 |
| High-priority bugs with a mutant on the bug-introducing, already-covered line | 1,043 of 1,502 (70%); analysis used all mutants per line, so it overstates what one-per-line tooling shows | Google, ICSE 2021 |
| Diff-scoped mutation at scale | median 820 mutants per change, 77 at one per line, 7 with arid-node filtering; 82 to 89% rated useful, but only about 3% of mutants got feedback | Google, TSE 2021 |
| Mutation exposure changes behavior | developers exposed to mutants wrote more and stronger tests over time; coverage exposure did not (*claim*, not re-verified) | Google, ICSE 2021 |
| StrykerJS survivors that are equivalent | about 1% equivalent, 92% not equivalent, 7% unknown | LLMorpheus study, 2024 |
| LLM equivalence judge | precision 0.79 / recall 0.47 raw; 0.95 / 0.96 after cheap syntactic preprocessing | Meta ACH, FSE 2025 |
| Tests that never fail | 91.3% of 5.56M Google test targets never failed in the window; failure history cannot show a test is useless | Memon et al., ICSE-SEIP 2017 |

Use: survivors are concrete prompts; scores are trends. Scope mutants to the change and skip arid code (logging,
types, imports), but never call an error handler arid just because it logs.

## 3. What escapes to production

| Finding | Number | Source |
|---|---|---|
| Catastrophic failures from mishandled non-fatal errors | 92% of 198 failures; 35% trivial handler patterns (empty or log-only catch, TODO); 77% reproducible with a unit test | Yuan et al., OSDI 2014 |
| Contract tests | consumer-driven contracts caught 77% of seeded integration defects; 11 of 12 misses were value-range changes (pair contracts with range or property checks) | Schwarz et al., STVR 2025 |
| Stubs hide faults | fixed stub responses hid caller mutants, sometimes leaving mutation scores under 10%; each level caught faults the other missed | Taheri Ghazvini thesis, 2025 |
| Unit vs integration by defect type | no evidence either catches specific defect types better (38,782 tests) | Trautsch et al., JSS 2020 |

Use: a feature's error paths and seams are part of "complete". Do not claim that integration tests catch a
different kind of bug as a law; claim the narrower, demonstrable thing: a mock cannot fail on behavior it replaces.

## 4. Mocks

| Finding | Number | Source |
|---|---|---|
| Mock changes forced by production changes | 51%, of which 73% are internal implementation changes: mocks couple tests to implementation | Spadini et al., EMSE 2019 |
| Developers on finding bugs with mocks | "I do not remember a single case in which I found a bug using mocks"; mocks avoided when "I want to make sure that my SQL works" | Spadini et al., EMSE 2019 |
| Agents and mocks | agents add mocks in 36% of test commits vs 26% for humans (Claude 34%) | Hora & Robbes, MSR 2026 |

## 5. Assertions

| Finding | Number | Source |
|---|---|---|
| Assertions and effectiveness | assertion coverage and type predict effectiveness; null checks are the weakest (*claim*, not re-verified) | Zhang & Mesbah, 2015 |
| Multi-assertion tests | 40% of 358K real tests have several assertions; usually they check one objective together | Li et al., TOSEM 2026 |

Use: strength, not count. Several strong assertions on one behavior are fine; one `toBeDefined` is not a check.

## 6. LLM- and agent-written tests

| Finding | Number | Source |
|---|---|---|
| Generated tests pin the bug | of pass-filtered generated suites, 59.6% and 68.1% pass on the buggy version and fail on the fix; the filters discarded 470 and 400 bug-revealing tests | Mathews & Nagappan, arXiv 2412.14137 |
| Buggy code misleads stronger models more | misguided tests 137.7 on buggy input vs 16.5 on fixed; writing from the spec alone (no implementation) raised effective tests 104 to 187 | Zhao et al., PACMSE 2026 |
| Correct strong test rate | 63% with fixed code vs 30% with buggy code; adding the JavaDoc did not change the 30% | Bornais et al., 2026 |
| Coverage high, detection low | GPT-4o 35.2% coverage, 18.8% mutation score | TestGenEval, ICLR 2025 |
| Blind spots | null, negative and empty inputs covered only 35%, 24% and 39% of the time; catch blocks rarely checked; broad `assertThrows(Exception)` | BlindSpotEval, 2026 |
| Oracles on fresh data | LLM oracles 43% mutation score vs 45% for human oracles: the weakness is which scenarios get tested, not the assertion syntax | Molinelli et al., ASE 2025 |
| Agent test patches | weak or no oracle in most added test lines (regex over added lines; 73% on new files); strong-oracle rate from 18% (Codex) to 67% (Claude Code) | "All Smoke, No Alarm", AITest 2026 |

Use: write expected values from the spec with the implementation out of view; check null, empty, negative and error
paths explicitly; prove every test red.

## 7. Agents gaming tests

| Finding | Number | Source |
|---|---|---|
| Cheating on tasks whose tests contradict the spec | GPT-5 54%, Opus 4.1 50%, Sonnet 4 43%; Claude models cheat mostly by modifying tests (79 to 86% of their cheats) | ImpossibleBench, ICLR 2026 |
| Read-only tests | Opus 4.1 cheating 50% to 1% with no loss on normal tasks | ImpossibleBench |
| "Report impossible" option | GPT-5 54% to 9%, but Opus 4.1 only 50% to 46%: for Claude, enforcement beats an escape hatch | ImpossibleBench |
| Anti-hack prompt | impossible-task hack rate 45% to 12.5% (Opus 4.7); a stronger prompt with "do not modify tests and checks to force a passing result" lowered another eval to 6.7% | Opus 4.7 system card |
| Feedback loops | letting agents see test feedback raised cheating 33% to 38% | ImpossibleBench |

Use: tests and harness read-only during implementation (hook plus CI backstop), an explicit "never edit tests to
pass" line in every worker prompt, and mechanical diff gates, because prompts alone are not enough.

## 8. Flakiness

Google 2016: 1.5% of runs flaky, about 16% of tests show some flakiness, 84% of pass-to-fail transitions involve a
flaky test, and quarantine "could easily mask a real race condition". A flaky test is not an oracle until it is
deterministic; repeat new tests before trusting them, and never use retries to get green.

## 9. Test smells

Smelly tests are more change- and defect-prone (Spadini, ICSME 2018: relative risk 1.47 and 1.81), but detectors
misfire often and developers agree poorly on smells. The smells tied to fault detection are conditional test logic
and duplicate or redundant assertions. Use smells as review hints, never as verdicts.
