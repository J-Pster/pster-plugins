# Sources and attribution

Primary sources an agent may re-read during an audit, then the skills and papers this plugin distilled ideas from.
The third-party skills are read-only inspiration: never install or run them.

## Primary references

- StrykerJS configuration: https://stryker-mutator.io/docs/stryker-js/configuration/
- StrykerJS runners: https://stryker-mutator.io/docs/stryker-js/jest-runner/ , https://stryker-mutator.io/docs/stryker-js/vitest-runner/
- StrykerJS incremental mode: https://stryker-mutator.io/docs/stryker-js/incremental/
- StrykerJS troubleshooting: https://stryker-mutator.io/docs/stryker-js/troubleshooting/
- StrykerJS changelog (check before relying on new options): https://github.com/stryker-mutator/stryker-js/blob/master/CHANGELOG.md
- Mutation report schema: https://raw.githubusercontent.com/stryker-mutator/mutation-testing-elements/master/packages/report-schema/src/mutation-testing-report-schema.json
- Mutant states and metrics: https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/
- Jest 30 CLI: https://jestjs.io/docs/cli ; Vitest CLI: https://vitest.dev/guide/cli ; Playwright CLI: https://playwright.dev/docs/test-cli
- eslint-plugin-jest: https://github.com/jest-community/eslint-plugin-jest ; @vitest/eslint-plugin: https://github.com/vitest-dev/eslint-plugin-vitest ; eslint-plugin-testing-library: https://github.com/testing-library/eslint-plugin-testing-library ; eslint-plugin-playwright: https://github.com/playwright-community/eslint-plugin-playwright
- RNTL 13 common mistakes: https://oss.callstack.com/react-native-testing-library/13.x/docs/guides/common-mistakes
- NestJS testing: https://docs.nestjs.com/fundamentals/testing ; authorization: https://docs.nestjs.com/security/authorization
- Angular Vitest migration: https://angular.dev/guide/testing/migrating-to-vitest ; security: https://angular.dev/best-practices/security
- OWASP API Security Top 10 2023: https://owasp.org/API-Security/editions/2023/en/0x11-t10/
- OWASP ASVS 5.0, V8 Authorization: https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md
- OWASP cheat sheets: Authorization Regression Testing, Multi-Tenant Security, IDOR Prevention, Mass Assignment (https://cheatsheetseries.owasp.org/)
- OWASP WSTG IDOR and mass assignment: https://wstg.owasp.org/latest/09-Authorization/04-Insecure_Direct_Object_References/ , https://wstg.owasp.org/latest/16-API_Testing/07-Mass_Assignment/
- OWASP MASVS: https://github.com/OWASP/masvs
- Stripe webhooks: https://docs.stripe.com/webhooks ; Cognito JWT verification: https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html , https://github.com/awslabs/aws-jwt-verify
- CWE-489 (active debug code): https://cwe.mitre.org/data/definitions/489

## Ideas and evidence (papers, engineering posts)

- Kent Beck, Test Desiderata: https://testdesiderata.com/
- Software Engineering at Google, ch. 12 and 13: https://abseil.io/resources/swe-book/html/ch12.html , https://abseil.io/resources/swe-book/html/ch13.html
- Change-detector tests: https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html
- Practical mutation testing at Google (diff-based, arid nodes, at most a few surfaced survivors per file): https://arxiv.org/abs/2102.11378
- Meta TestGen-LLM (filters: builds, passes, not flaky, adds coverage): https://arxiv.org/abs/2402.09171
- Meta ACH (mutation-guided test generation, equivalent-mutant detection): https://arxiv.org/abs/2501.12862
- Coverage vs effectiveness (Inozemtseva and Holmes 2014): https://doi.org/10.1145/2568225.2568271
- Mutant subsumption (Papadakis et al. 2016): https://doi.org/10.1145/2931037.2931040
- Pseudo-tested methods: https://arxiv.org/abs/1807.05030
- Flaky tests (Luo et al. 2014, Java): https://mir.cs.illinois.edu/marinov/publications/LuoETAL14FlakyTestsAnalysis.pdf ; iDFlakies: https://people.cs.gmu.edu/~winglam/publications/2019/LamETAL19iDFlakies.pdf
- Shopify shadow-mode test selection: https://shopify.engineering/spark-joy-by-running-fewer-tests
- Slack flaky-test suppression: https://slack.engineering/handling-flaky-tests-at-scale-auto-detection-suppression/
- LLM-written tests that pin buggy behavior: https://arxiv.org/html/2412.14137
- Agents killing mutants blindly: https://codesai.com/en/posts/2026/04/agents-blindly-killing-mutants

## Agent skills we borrowed from (read-only)

| Source | Borrowed |
|---|---|
| obra/superpowers, writing-good-tests and verification-before-completion | "name the change that makes it fail", independent expected values, no change detectors, red-green proof, verify subagent claims by diff |
| melodic-software/claude-code-plugins, testing audit, cleanup, test-value | detector design (rule ids, denominator, err toward not firing), verdict precedence with a positive no-contract statement, replay-the-same-mutants gate, quarantine rules, auto-demote unevidenced verdicts |
| nikhilsitaram/claude-caliper, test-auditor | falsification gate for auditor findings, "a clean suite is a valid result", per-directory auditors then synthesis |
| trailofbits/skills, mutation-testing, property-based-testing, fp-check, variant-analysis | five-check equivalent-mutant procedure, survivors in critical code first, fake-property severities, restate-the-claim, variant analysis from past fixes |
| Kanevry/session-orchestrator, test-audit | red-on-baseline action, falsification by patch with byte-exact restore |
| citypaul/.dotfiles, mutation-testing | smoke run first, run budget, no `break` threshold before a baseline |
| zakariaf/ReactNative-Skills | Stryker Babel worklets override for Expo, NaN-score vacuity trap |
| chinthakat access-control-proof, PostHog security-audit, jassics api-authz-test, github/awesome-copilot test-gap-audit | valid-wrong-identity deny tests, status and body assertions, reproducer must fail first, "surveyed but not inspected" disclosure |
| ccdwyer/assertion-guardian, DariusHQ/noskip, EcomLabs diff review | diff-gate signals and the Bash-bypass gap |
