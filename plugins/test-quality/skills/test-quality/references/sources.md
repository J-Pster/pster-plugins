# Sources

Primary sources behind the doctrine and the evidence. Numbers quoted in `evidence.md` were checked against these on
2026-12-12. Third-party skills listed at the end are read-only inspiration: never install or run them.

## Canon (books, author sites, engineering guidance)

- Kent Beck, Test Desiderata: https://testdesiderata.com/ ; Canon TDD: https://tidyfirst.substack.com/p/canon-tdd
- Vladimir Khorikov, *Unit Testing Principles, Practices, and Patterns* (Manning 2020): https://www.manning.com/books/unit-testing ; blog: https://enterprisecraftsmanship.com/posts/leaking-domain-knowledge-tests/ , https://enterprisecraftsmanship.com/posts/when-to-mock/
- *Software Engineering at Google*, ch. 11 to 14: https://abseil.io/resources/swe-book/html/ch11.html , https://abseil.io/resources/swe-book/html/ch12.html , https://abseil.io/resources/swe-book/html/ch13.html , https://abseil.io/resources/swe-book/html/ch14.html
- Google Testing on the Toilet: change-detector tests https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html ; code coverage best practices https://testing.googleblog.com/2020/08/code-coverage-best-practices.html ; flaky tests https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html
- Martin Fowler: https://martinfowler.com/bliki/UnitTest.html , https://martinfowler.com/bliki/IntegrationTest.html , https://martinfowler.com/bliki/TestPyramid.html , https://martinfowler.com/articles/practical-test-pyramid.html , https://martinfowler.com/articles/mocksArentStubs.html , https://martinfowler.com/bliki/TestCoverage.html , https://martinfowler.com/articles/consumerDrivenContracts.html
- Gerard Meszaros, xUnit Test Patterns, test smells: http://xunitpatterns.com/Test%20Smells.html
- Freeman and Pryce, *Growing Object-Oriented Software, Guided by Tests*: https://growing-object-oriented-software.com/toc.html
- J.B. Rainsberger, integrated tests and contract tests: https://blog.thecodewhisperer.com/permalink/integrated-tests-are-a-scam
- Kent C. Dodds, testing trophy and implementation details: https://kentcdodds.com/blog/write-tests , https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications , https://kentcdodds.com/blog/testing-implementation-details
- Spotify testing honeycomb: https://engineering.atspotify.com/2018/01/testing-of-microservices
- Barr et al., The oracle problem in software testing: https://discovery.ucl.ac.uk/id/eprint/1471263/1/06963470.pdf
- Example Mapping: https://cucumber.io/blog/bdd/example-mapping-introduction/
- Thoughtworks Radar, mutation testing (Adopt, Nov 2026): https://www.thoughtworks.com/en-us/radar/techniques/mutation-testing

## Empirical studies
- Inozemtseva & Holmes 2014: https://doi.org/10.1145/2568225.2568271
- Gopinath, Jensen & Groce 2014: https://doi.org/10.1145/2568225.2568278
- Hemmati 2015: https://doi.org/10.1109/qrs.2015.30
- Kochhar, Thung & Lo 2015: https://doi.org/10.1109/saner.2015.7081877
- Kochhar, Lo, Lawall & Nagappan 2017: https://doi.org/10.1109/tr.2017.2727062
- Chekam et al. 2017: https://doi.org/10.1109/icse.2017.61
- Ivanković et al. 2019 (Code coverage at Google): https://doi.org/10.1145/3338906.3340459
- Just et al. 2014: https://doi.org/10.1145/2635868.2635929
- Papadakis et al. 2018: https://doi.org/10.1145/3180155.3180183
- Papadakis et al. 2016 (subsumption): https://doi.org/10.1145/2931037.2931040
- Papadakis et al. 2015 (TCE): https://doi.org/10.1109/icse.2015.103
- Petrović & Ivanković 2018: https://doi.org/10.1145/3183519.3183521
- Petrović et al. TSE 2021: https://doi.org/10.1109/tse.2021.3107634
- Petrović et al. ICSE 2021: https://doi.org/10.1109/icse43902.2021.00087
- Meta ACH 2025: https://doi.org/10.1145/3696630.3728544
- Meta TestGen-LLM 2024: https://doi.org/10.1145/3663529.3663839
- Meta JiTTest 2026: https://doi.org/10.1145/3803437.3805202
- Niedermayr et al. 2016: https://doi.org/10.1145/2896941.2896944
- Vera-Pérez et al. 2018: https://doi.org/10.1007/s10664-018-9653-2 ; Descartes: https://doi.org/10.1145/3238147.3240474
- Schuler & Zeller 2013: https://doi.org/10.1002/stvr.1497
- Hossain et al. 2023: https://doi.org/10.1109/icse48619.2023.00147
- Maton et al. 2025: https://doi.org/10.1109/esem64174.2025.00063
- Zhang & Mesbah 2015: https://doi.org/10.1145/2786805.2786858
- Jahangirova et al. 2016: https://doi.org/10.1145/2931037.2931062
- Bavota et al. 2015: https://doi.org/10.1007/s10664-014-9313-0
- Spadini et al. 2018 (smells): https://doi.org/10.1109/icsme.2018.00010
- Peruma et al. 2020 (tsDetect): https://doi.org/10.1145/3368089.3417921
- Panichella et al. 2022: https://doi.org/10.1007/s10664-022-10207-5
- Gonzalez et al. 2017: https://doi.org/10.1109/msr.2017.8
- Luo et al. 2014: https://doi.org/10.1145/2635868.2635920
- Google flaky tests 2016: https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html
- Parry et al. 2021: https://doi.org/10.1145/3476105
- Hashemi et al. 2022: https://doi.org/10.1109/icsme55016.2022.00011
- Yuan et al. 2014: https://www.usenix.org/conference/osdi14/technical-sessions/presentation/yuan
- Liu et al. 2019: https://doi.org/10.1145/3317550.3321438
- Tang et al. 2023: https://doi.org/10.1145/3552326.3587448
- Sun et al. 2020 (ctests): https://files.usenix.org/s3fs-public/cdn/osdi20-sun.pdf
- Zhang et al. 2021 (upgrade failures): https://doi.org/10.1145/3477132.3483577
- Sillito & Kutomi 2020: https://doi.org/10.1109/icsme46990.2020.00027
- Google SRE book ch.1: https://sre.google/sre-book/introduction/
- Trautsch et al. 2020: https://doi.org/10.1016/j.jss.2019.110421
- Spadini et al. 2017 (mocking): https://doi.org/10.1109/msr.2017.61
- Hora & Robbes 2026: https://doi.org/10.1145/3793302.3793362
- Cruz, Rocha & Valente 2023: https://doi.org/10.1016/j.jss.2023.111797
- TestGenEval: https://arxiv.org/abs/2410.00752
- TestPilot: https://doi.org/10.1109/tse.2023.3334955
- Siddiq et al.: https://arxiv.org/abs/2305.00418
- Yuan et al. 2024 (ChatTester): https://doi.org/10.1145/3660783
- Test Wars 2025: https://arxiv.org/abs/2501.10200
- Mathews & Nagappan 2024: https://arxiv.org/abs/2412.14137 ; IEEE Software 2025: https://doi.org/10.1109/ms.2025.3597574
- Huang et al. 2026: https://doi.org/10.1145/3744916.3764532
- Konstantinou et al. 2024: https://arxiv.org/abs/2410.21136
- El Haji et al. 2024: https://doi.org/10.1145/3644032.3644443
- Yoshimoto et al. 2026: https://doi.org/10.1145/3793302.3793620
- Jhanglani et al. 2026: https://doi.org/10.1109/compsac69091.2026.00059
- LLMorpheus (Tip, Bell & Schäfer) 2025: https://doi.org/10.1109/tse.2025.3562025
- Memon et al., tests that never fail at Google (ICSE-SEIP 2017): https://static.googleusercontent.com/media/research.google.com/en/pubs/archive/45861.pdf
- Spadini et al., mocking practices (EMSE 2019): https://doi.org/10.1007/s10664-018-9663-0
- Taheri Ghazvini, stubs hide faults (thesis 2025): https://doi.org/10.22215/etd/2025-16598
- Schwarz, Quast, Riehle, contract testing effectiveness (STVR 2025): https://onlinelibrary.wiley.com/doi/full/10.1002/stvr.70006
- Molinelli et al., LLM oracles on fresh data (ASE 2025): https://doi.org/10.1109/ase63991.2025.00031
- BlindSpotEval (2026): https://arxiv.org/html/2610.32548
- Li et al., multi-assertion tests (TOSEM 2026): https://doi.org/10.1145/3832214
- Zhao, Zhou and Cohen, buggy code misleads test generation (PACMSE 2026): https://doi.org/10.1145/3832204
- Bornais et al., ScenarioBench (2026): https://doi.org/10.1145/3832783.3844564
- "All Smoke, No Alarm", agent test oracles (AITest 2026): https://arxiv.org/abs/2606.18168
- ImpossibleBench (ICLR 2026): https://arxiv.org/abs/2510.20270
- Claude Opus 4.7 system card (reward hacking on impossible tasks): https://assets.claude.com/037f06850df7fbe871e206dad004c3db5fd50340.pdf
- AgentCoder, separate test designer: https://arxiv.org/abs/2312.13010
- Meta rule-based fake-test filter (2026): https://arxiv.org/html/2601.22832v1
- Codesai, agents blindly killing mutants (2026): https://codesai.com/en/posts/2026/04/agents-blindly-killing-mutants

## Tool documentation

- StrykerJS: https://stryker-mutator.io/docs/stryker-js/configuration/ , https://stryker-mutator.io/docs/stryker-js/incremental/ , https://stryker-mutator.io/docs/stryker-js/disable-mutants/ , releases https://github.com/stryker-mutator/stryker-js/releases
- Jest CLI: https://jestjs.io/docs/cli ; Vitest: https://vitest.dev/guide/cli , https://github.com/vitest-dev/vitest/blob/main/docs/config/expect.md , flaky recipe https://github.com/vitest-dev/vitest/blob/main/docs/guide/recipes/find-flaky-tests.md
- eslint-plugin-jest: https://github.com/jest-community/eslint-plugin-jest ; @vitest/eslint-plugin: https://github.com/vitest-dev/eslint-plugin-vitest ; eslint-plugin-testing-library: https://github.com/testing-library/eslint-plugin-testing-library
- fast-check: https://fast-check.dev/ , model-based testing https://github.com/dubzzz/fast-check/blob/main/website/docs/advanced/model-based-testing.md
- NestJS testing: https://docs.nestjs.com/fundamentals/testing
- Testcontainers Node, Postgres module: https://node.testcontainers.org/modules/postgresql/
- Angular testing: https://angular.dev/guide/testing ; Angular Testing Library: https://www.npmjs.com/package/@testing-library/angular
- React Native Testing Library: https://oss.callstack.com/react-native-testing-library/
- MSW: https://mswjs.io/docs/faq
- Stripe webhooks: https://docs.stripe.com/webhooks
- LocalStack licensing change (2026): https://blog.localstack.cloud/localstack-single-image-next-steps/
- Claude Code hooks, sub-agents, plugins: https://code.claude.com/docs/en/hooks , https://code.claude.com/docs/en/sub-agents , https://code.claude.com/docs/en/plugins-reference , https://code.claude.com/docs/en/plugin-evals

## Agent skills read for ideas (read-only)

| Source | Idea taken |
|---|---|
| obra/superpowers (test-driven-development, testing anti-patterns, verification-before-completion) | name the break before writing; no expected values computed by the code under test; red proof; evidence over claims |
| mattpocock/skills `tdd` | tautology and mock-drift rules; agree on the test boundary first |
| trailofbits/skills (mutation-testing, property-based-testing) | survivors as a map to bugs; assertion strength ordering; fake-property severities |
| melodic-software/claude-code-plugins (testing audit) | can't-fail scanner design, seeded-fault workflow, replay of the same mutants |
| mbj/mutant | for each survivor: add a test **or** simplify the code |
| TDD Guard, Probity | hooks that block a step and name the next allowed one |
| Sibling plugins: `test-audit` (bidchex-plugins), `behavior-contract` (pster-plugins) | Stryker kill matrix and diff gate; claims bound to tagged tests with named controls |
