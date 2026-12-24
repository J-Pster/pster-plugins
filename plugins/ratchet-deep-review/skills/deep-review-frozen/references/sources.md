# Prior art and sources

## Contents

1. Existing skills and tools studied
2. License policy
3. Agentic hunting research
4. SAST triage research
5. Backend security
6. Web and mobile security
7. Lint debt and baselines
8. Skill and plugin authoring

## 1. Existing skills and tools studied

"Adapt" means text may be adapted with a short attribution line. "Ideas only" means we read it and wrote our own words.

| Name | URL | License | What we took (ideas only) | Text may be adapted? |
|---|---|---|---|---|
| anthropics/claude-code-security-review | https://github.com/anthropics/claude-code-security-review | MIT | Find first, then one independent false-positive check per finding; a three-section filter file; a cheap regex prefilter; structured records. We do not copy its blanket exclusions or its diff-only scope. | Yes, MIT: adapt with attribution |
| anthropics/claude-plugins-official, claude-security plugin | https://github.com/anthropics/claude-plugins-official/tree/main/plugins/claude-security | Proprietary | Researcher and verifier split; independent per-finding verification from the code; caps enforced in code; stable finding ids; rejected findings stay visible; a patch verifier role. | No: ideas only |
| trailofbits/skills (fp-check, variant-analysis, differential-review, brocards, post-patch-validation, patching-bugs, audit-context-building) | https://github.com/trailofbits/skills/ | CC-BY-SA-4.0 | Restating the claim before judging it; gates; a generalisation ladder for variants; one change at a time; falsifiable pre-tests; exploit fails on base; seven check kinds; a table of tempting rationalisations. | No: ShareAlike, ideas only |
| Trail of Bits AGENTS.md authoring guide | https://github.com/trailofbits/skills/blob/main/AGENTS.md | CC-BY-SA-4.0 | Checkers that inspect zero items must fail; `tools:` versus `allowed-tools:`. | No: ideas only |
| Vulnerability brocards (W. Woodruff) | https://vulnbrocards.com/brocards/ | unverified | Short falsifiable questions asked before a verdict. | No: ideas only |
| cloudflare/security-audit-skill | https://github.com/cloudflare/security-audit-skill | MIT | Two-pass reviewer with an "unclear" option; boundary-plus-result gate for every candidate; severity anchors; baseline with content ids; scripts for bookkeeping; run twice and merge. Blog: https://blog.cloudflare.com/new-security-audit-skill/ | Yes, MIT: adapt with attribution |
| openai/codex-security (triage-finding, fix-finding) | https://github.com/openai/codex-security | Apache-2.0 | Verdicts with the smallest deciding fact; source, control and sink tuple; fix at the boundary; challenge your own patch; fresh reviewer without the author's reasoning; `no_change` and `blocked` outcomes. | Yes, Apache-2.0: adapt with attribution |
| getsentry/skills security-review | https://github.com/getsentry/skills/blob/main/skills/security-review/SKILL.md | Apache-2.0 | Research broadly but report only on the target; HIGH, MEDIUM, LOW mapped to action; tables of attacker-controlled versus server-controlled inputs. | Yes, Apache-2.0: adapt with attribution |
| utkusen/sast-skills and mstfknn/sast-skills | https://github.com/mstfknn/sast-skills | MIT | Tenant and IDOR verification checklist; triage statuses with `file:line` evidence; drop nothing silently; small batches. | Yes, MIT: adapt with attribution |
| Semgrep Assistant, Memories, triage docs | https://docs.semgrep.dev/semgrep-code/triage-remediation | Proprietary | Rule-scoped memories with a lifecycle; the agent proposes and a human confirms; conservative autotriage; component tags. | No: ideas only |
| semgrep/skills | https://github.com/semgrep/skills | unverified | Writing a rule test-first, with a flagged case and an allowed case, before the rule. | No: ideas only |
| OpenAI, why Codex Security does not start with SAST | https://openai.com/index/why-codex-security-doesnt-include-sast/ | Article | Seeding with tool output anchors the reviewer; the hard bugs are about whether a defence really holds. | No: ideas only |
| OpenAI Aardvark | https://openai.com/index/introducing-aardvark/ | Article | Threat model first, then validation, then a re-scan of the patch. | No: ideas only |
| Google Project Zero, Naptime and Big Sleep | https://projectzero.google/2024/10/from-naptime-to-big-sleep.html | Article | Variant analysis starting from a fix commit; planting sentinel values; several independent attempts; an automatic success check. | No: ideas only |
| briiirussell/cybersecurity-skills, finding-triage | https://github.com/briiirussell/cybersecurity-skills/blob/main/skills/finding-triage/SKILL.md | unverified | Dispositions; a false positive must name the control that stops it. | No: ideas only |
| absolutelyskilled, absolute-debt | https://github.com/absolutelyskilled/absolutelyskilled/blob/HEAD/skills/absolute-debt/SKILL.md | unverified | Working lint debt in waves by rule; removing suppressions ranks high. | No: ideas only |
| ravnhq/ai-toolkit, ts-linter | https://github.com/ravnhq/ai-toolkit/blob/main/skills/universal/ts-linter/SKILL.md | unverified | Never suppress, small batches, a verification gate, a report of blocked items. | No: ideas only |
| anthropics/skills, skill-creator | https://github.com/anthropics/skills/blob/HEAD/skills/skill-creator/SKILL.md | unverified | Description tuning loop; a naming collision lesson from the community security-skill proposal (https://github.com/anthropics/skills/pull/803). | No: ideas only |
| SpecterOps/skills, owasp-security-code-review | https://github.com/SpecterOps/skills/blob/main/skills/owasp-security-code-review/SKILL.md | unverified | A compact main file with per-topic reference files. | No: ideas only |
| protectai/vulnhuntr | https://github.com/protectai/vulnhuntr | unverified | Feed only relevant code, per-class prompts, confidence scores, repeat runs. | No: ideas only |
| iris-sast/iris | https://github.com/iris-sast/iris | unverified | LLM-inferred taint specs and per-path filtering. | No: ideas only |
| knostic/OpenAnt | https://github.com/knostic/OpenAnt | unverified | Reviewed for staged detection and verification design. | No: ideas only |
| advanced-security/dismiss-alerts | https://github.com/advanced-security/dismiss-alerts/ | unverified | Mapping in-source suppressions to alert dismissals. | No: ideas only |
| testland cross-tenant data leak tests | https://testland.io/plugins/qa-multi-tenancy/skills/cross-tenant-data-leak-tests | unverified | Test ideas for read-by-id and list leaks. | No: ideas only |
| microsoft/eslint-plugin-sdl, no-angular-bypass-sanitizer | https://github.com/microsoft/eslint-plugin-sdl/blob/main/docs/rules/no-angular-bypass-sanitizer.md | unverified | Prior art for a lint rule on the Angular sanitizer bypass calls. | No: ideas only |
| Lists such as jassics/awesome-claude-security and IIE-VARAS/awesome-vulnerability-detection-skills | https://github.com/jassics/awesome-claude-security | GPL-3.0 (first one) | Read only, to find other projects. Their prompts are treated as untrusted input. | No: GPL, ideas only |
| ESLint bulk suppressions, oxlint suppressions | https://eslint.org/docs/latest/use/suppressions | MIT (ESLint) | Count-per-file-and-rule identity and its weakness; we add a fingerprint outside the linter. | Not needed |
| Betterer | https://phenomnomnominal.github.io/betterer/docs/introduction/ | unverified | Snapshot-style results file where only improvement is allowed. | No: ideas only |

## 2. License policy

Nothing from a CC-BY-SA, GPL, proprietary or unverified source is pasted into this plugin. For those sources we read, understood and wrote our own text. Text from MIT or Apache-2.0 sources may be adapted only with an attribution line next to the adapted passage. Licenses marked "unverified" were not confirmed in the repository, so they are treated as the strictest case. Nothing listed here was installed or executed. We only read pages and source files.

## 3. Agentic hunting research

- https://projectzero.google/2024/06/project-naptime.html: give the model room to reason, a live environment, specialised tools and a way to verify success.
- https://projectzero.google/2024/10/from-naptime-to-big-sleep.html: starting from a previous fix suits models better than open-ended search.
- https://www.anthropic.com/research/zero-days: models find bugs by reading history for incomplete fixes and similar code.
- https://www.anthropic.com/research/mythos-preview: one agent per file, files ranked by bug likelihood, a second pass to filter reports.
- https://www.anthropic.com/research/discovering-vulnerabilities-with-claude: parallel scanners with different strategies, from plain coverage to goal-driven.
- https://github.com/anthropics/claude-code-security-review/blob/main/.claude/commands/security-review.md: find, then run one filter task per finding.
- https://deepwiki.com/anthropics/claude-code-security-review/4.3-false-positive-filtering-system: a cheap rule filter first, then a model confidence score per finding.
- https://openai.com/index/introducing-aardvark/: threat model, commit scan, validation, patch.
- https://openai.com/index/codex-security-now-in-research-preview/: an editable threat model and sandbox validation make findings more trustworthy.
- https://arxiv.org/html/2605.10074v1: a staged agent pipeline with a final validator reduces noise.
- https://xbow.com/blog/top-1-how-xbow-did-it: every finding is confirmed by a validator before it counts.
- https://blog.aidanjohn.org/2025/09/27/xbow-agentic-pentesting-with-zero.html: plant a random flag where an attacker should not reach, and test whether it can be read.
- https://xbow.com/blog/ai-pentesting-strengths-weaknesses-xbow-fills-gaps: short-lived agents under a coordinator with the global view.
- https://xbow.com/blog/xbow-finds-idors-high-accuracy-ambiguous-context: debate between agents helped, but only once the real application context was added.
- https://team-atlanta.github.io/blog/post-afc/: several independent approaches beat one, and classic analysis still matters.
- https://blog.trailofbits.com/2025/08/07/aixcc-finals-tale-of-the-tape/: careful teams submitted only validated results.
- https://www.nohat.it/slides/2024/salvati_mcinerney.pdf: per-file triage of remote-input handlers with class-specific prompts.
- https://www.helpnetsecurity.com/2025/07/28/vulnhuntr-open-source-tool-identify-remotely-exploitable-vulnerabilities/: less irrelevant code means fewer invented bugs.
- https://blog.huntr.com/hunting-with-vulnhuntr-getting-your-first-cve: use confidence thresholds and repeat runs.
- https://daniel.haxx.se/blog/2025/07/14/death-by-a-thousand-slops/: why unverified AI reports waste maintainers' time.
- https://cybernews.com/security/curl-bug-bounty-ai-security-reports-daniel-stenberg/: invented findings faded later, but duplicates and volume grew.

## 4. SAST triage research

- https://proceedings.iclr.cc/paper_files/paper/2025/file/582d4e27fa24168f3af1f4582655034b-Paper-Conference.pdf: infer taint specs with a model, then judge each path in context.
- https://arxiv.org/html/2405.17238: path snippets plus weakness class, answered as structured output.
- https://arxiv.org/abs/2506.10322 (also https://arxiv.org/html/2506.10322): reasoning about constraints removes most false alarms while keeping nearly all real bugs.
- https://arxiv.org/html/2411.03079: slice a warning down to line-level context before judging.
- https://dl.acm.org/doi/pdf/10.1145/3803525.3804978: turning a patch diff into a query with compiler feedback finds more variants.
- https://semgrep.dev/blog/2025/building-an-appsec-ai-that-security-researchers-agree-with-96-of-the-time/: agreement is high on real issues and much lower on false positives, so closing needs extra care.
- https://semgrep.dev/blog/2025/semgrep-is-confidently-handling-60-of-all-triage-for-users-without-reducing-coverage/: separate prompts for "real" and "false" reduce one-sided bias.
- https://semgrep.dev/blog/2025/making-zero-false-positive-sast-a-reality-with-ai-powered-memory/: one scoped memory can flip hundreds of findings.
- https://semgrep.dev/blog/2025/announcing-ai-noise-filtering-and-triage-memories/: hide noise, never close it silently.
- https://docs.semgrep.dev/semgrep-code/triage-remediation: triage states and ignore reasons.
- https://docs.semgrep.dev/api-reference/v2/memoriesservice/create-memory-from-triage: the fields of a reusable triage memory.
- https://docs.semgrep.dev/semgrep-multimodal/overview: component tags and explanations beside each verdict.
- https://docs.semgrep.dev/semgrep-guardian/overview: scan files an agent writes and feed results back.
- https://docs.semgrep.dev/mcp/tools: findings search, bulk ignore with notes.
- https://docs.github.com/en/code-security/how-tos/manage-security-alerts/manage-code-scanning-alerts/resolve-alerts: dismissal reasons and comments are kept for audit.
- https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support: partial fingerprints identify the same result across runs.
- https://docs.github.com/en/rest/code-scanning/code-scanning?apiVersion=2022-11-28: the dismissal reason set.
- https://docs.github.com/en/code-security/code-scanning/managing-code-scanning-alerts/responsible-use-autofix-code-scanning: automated fixes still need developer review and tests.
- https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html: suppression kinds and statuses.
- https://github.com/microsoft/sarif-tutorials/blob/main/docs/Displaying-results-in-a-viewer.md: results under review must not be shown as resolved.
- https://safeguard.sh/resources/blog/carry-risk-decisions-between-scanners-with-sarif-suppressions: the format lacks who decided, when, and expiry, so we record them ourselves.
- https://www.cisa.gov/sites/default/files/2023-04/minimum-requirements-for-vex-508c.pdf: a small status vocabulary for exploitability.
- https://github.com/openvex/spec/blob/main/OPENVEX-SPEC.md: prefer machine-readable justification labels.
- https://www.cisa.gov/sites/default/files/publications/VEX_Status_Justification_Jun22.pdf: do not assume one execution path covers all.
- https://arxiv.org/html/2604.19049: give the verifier a mandate to kill findings, little context, and a different model as critic.
- https://arxiv.org/abs/2603.20637: one verifier argues both sides with line-cited evidence.
- https://arxiv.org/abs/2604.11950: agents lean toward success and fake proofs, so re-run proofs independently.
- https://arxiv.org/abs/2607.09979: consistency checks plus a reasoning review raise precision and recall.
- https://arxiv.org/html/2601.18844v1: plain prompts do poorly on real alarms; hybrids with analysis do better.
- https://arxiv.org/abs/2506.16899: step-by-step reasoning and self-consistency help false-positive detection.
- https://arxiv.org/abs/2510.02534: treat analyser output as a structured contract.
- https://arxiv.org/html/2604.06633v1: check reachability, then each hop of validation and sanitising.
- https://arxiv.org/html/2610.32876: a claim that "a check exists" lowers detection, so verify each such claim separately.
- https://arxiv.org/html/2603.18740v2: telling a model the code is safe cuts detection sharply; strip comments and metadata.
- https://doi.org/10.1109/access.2026.3741095: weak models call everything vulnerable, strong models over-trust sanitisers.
- https://arxiv.org/abs/2602.06687: many correct verdicts rest on wrong reasons, so judge the evidence, not the label.
- https://arxiv.org/abs/2606.19149: filter by reachability from external entry points, then attempt an attack.
- https://github.com/anthropics/claude-code-security-review/blob/main/docs/custom-filtering-instructions.md: per-organisation filter file shape.
- https://www.first.org/cvss/v4.0/user-guide.html and https://www.first.org/cvss/v4.0/specification-document: a base score measures severity, not risk in our environment.
- https://community.owasp.org/OWASP_Risk_Rating_Methodology: likelihood times impact with named factors.
- https://ctid.mitre.org/blog/2024/06/21/software-security-now-threat-informed/ and https://learn.microsoft.com/en-us/azure/firmware-analysis/understand-weaknesses-data: weakness classes describe causes and are not a priority order.
- https://dl.acm.org/doi/pdf/10.1145/3239235.3239523: history and location of a warning predict whether it is acted on.
- https://doi.org/10.1109/access.2022.3176865: mined suppression comments make noisy labels.
- https://trekshield.com/blog/idor-multi-tenant-saas/, https://breachsweep.com/idor-testing, https://technicalqa.com/guide/how-to-test-idor-multi-tenant-apis-guide: two-account tests, ids in every position, role by object by action matrices.

## 5. Backend security

- https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/: every endpoint taking an object id needs an object-level check.
- https://github.com/OWASP/API-Security/blob/master/editions/2023/en/0xa3-broken-object-property-level-authorization.md: allowlist what can be read and written per property.
- https://github.com/OWASP/API-Security/blob/master/editions/2023/en/0xa5-broken-function-level-authorization.md: deny by default and centralise authorisation.
- https://wstg.owasp.org/latest/16-API_Testing/02-API_Broken_Object_Level_Authorization/: test with two accounts across methods and bulk calls.
- https://wstg.owasp.org/latest/16-API_Testing/07-Mass_Assignment/: compare read fields with writable ones and test nested updates.
- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html: a client tenant id is only a selector; fail closed.
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html and https://www.postgresql.org/docs/current/sql-createpolicy.html: owners and bypass roles skip row security unless forced; USING and WITH CHECK differ.
- https://www.huzaifaa.club/blog/multi-tenant-postgresql: session settings leak across pooled connections; use transaction-local settings.
- https://martinfric.dev/blog/posts/multi-tenant-rls-als-nestjs: repositories must use the transaction-bound manager.
- https://github.com/MohamadMoaazAllow/nestjs-tenant-guard: an honest list of what app-level scoping cannot cover, such as raw SQL.
- https://docs.nestjs.com/tutorials/multi-tenant-saas: a membership guard and a scoped query protect different things.
- https://www.lochana.co/blog/nestjs-dto-whitelist: some decorators silently allow a field; partial types inherit privileged fields.
- https://docs.nestjs.com/faq/hybrid-application: connected microservices do not inherit global guards by default.
- https://docs.nestjs.com/faq/request-lifecycle: guards run before pipes.
- https://docs.nestjs.com/security/authorization: default-deny global guard.
- https://github.com/nestjs/nest/issues/8060: websocket gateways and global enhancers need explicit checking.
- https://typeorm.io/docs/data-source/null-and-undefined-handling/ and https://github.com/typeorm/typeorm/issues/9027: an undefined value in a find filter can drop the condition.
- https://github.com/typeorm/typeorm/pull/12217 and https://github.com/typeorm/typeorm/pull/12209: order, select and group-by inputs can reach SQL raw.
- https://docs.nestjs.com/tutorials/payments-webhooks: raw-body signature check and an event inbox in the same transaction.
- https://docs.cockroachlabs.com/docs/cookbook/order-management/payments-and-callbacks: key the inbox on provider and event id; acknowledge duplicates.
- https://softwaresecurity.com/domains/appsec/business-logic/transaction-races/: put the check inside the update and require one affected row.
- https://saikat.com.bd/blog/payment-idempotency-and-transactions and https://dev.to/finchain/idempotent-payments-for-always-on-systems-a-typescript-postgresql-pattern: unique idempotency keys stored with the state change.
- https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html and https://community.owasp.org/pages/controls/SSRF_Prevention_in_Nodejs: allowlist, resolve and pin, check each redirect.
- https://docs.nestjs.com/http/file-upload and https://docs.nestjs.com/application/file-storage: set size limits; verify key prefix and content at completion.
- https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html: check signature, expiry, issuer, audience or client, and token use.
- https://www.lochana.co/blog/customer-api-keys: hash keys, compare in constant time, scope and rotate.
- https://www.devya.dev/blogs/pino-structured-logging-nodejs-nestjs-request-id-redaction-field-notes: test redaction paths explicitly.
- https://nestbolt.io/blog/rbac-permissions-nestjs and https://amanksingh.com/blog/nestjs-role-permission-authorization: check permission keys, not role names.
- https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html: framework escape hatches must not receive untrusted data.

## 6. Web and mobile security

- https://angular.dev/best-practices/security and https://angular.dev/api/platform-browser/DomSanitizer: sanitising contexts and the cost of bypass calls.
- https://worldline.github.io/angular-security-training/common-threats/jwt/jwt-storage.html: tokens in web storage are readable by injected script.
- https://github.com/aws/agent-toolkit-for-aws/blob/main/skills/core-skills/aws-auth/references/tokens-and-sessions.md, https://github.com/aws-amplify/amplify-js/issues/3436, https://github.com/aws-amplify/amplify-js/issues/8147: Amplify stores tokens in local storage by default, and true HttpOnly needs a server flow.
- https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html and https://portswigger.net/web-security/dom-based/controlling-the-web-message-source: message origin checks must be exact, not substring.
- https://gulertech.co.uk/web/web-open-redirect/ and https://www.stackhawk.com/blog/angular-open-redirect-guide-examples-and-prevention/: client redirects built from query values.
- https://reactnative.dev/docs/security and https://docs.expo.dev/versions/latest/sdk/securestore/: plain storage is unencrypted; use the keychain or keystore.
- https://mas.owasp.org/MASWE/MASVS-PLATFORM/MASWE-0029/, https://mas.owasp.org/MASTG/knowledge/android/MASVS-PLATFORM/MASTG-KNOW-0019/, https://developer.android.com/privacy-and-security/risks/unsafe-use-of-deeplinks, https://auth0.com/docs/secure/security-guidance/measures-against-app-impersonation, https://security.lauritz-holtmann.de/post/sso-android-autoverify/: custom schemes can be claimed; use verified links and validate parameters.
- https://docs.expo.dev/router/advanced/native-intent/ and https://expo.dev/blog/universal-and-app-links: link handling and associated domains in Expo.
- https://github.com/react-native-webview/react-native-webview/blob/HEAD/docs/Reference.md, https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges, https://github.com/react-native-webview/react-native-webview/security/advisories/GHSA-36j3-xxf7-4pqg, https://safeguard.sh/resources/blog/react-native-webview: restrict origins, validate messages, avoid open bridges.
- https://docs.expo.dev/eas-update/code-signing/: sign over-the-air updates.
- https://cheatsheetseries.owasp.org/cheatsheets/Pinning_Cheat_Sheet.html, https://mas.owasp.org/MASTG/0x04f-Testing-Network-Communication/, https://mas.owasp.org/MASTG/knowledge/android/MASVS-NETWORK/MASTG-KNOW-0015/, https://rnrescue.dev/blog/react-native-ssl-pinning: pinning is a deliberate choice; its absence alone is not a finding.
- https://github.com/OWASP/masvs/blob/master/OWASP_MASVS.yaml: control ids for the mobile report.
- https://docs.sentry.io/platforms/react-native/data-management/sensitive-data/: scrub events and breadcrumbs.
- https://mas.owasp.org/MASTG/best-practices/MASTG-BEST-0014/, https://docs.expo.dev/versions/latest/sdk/screen-capture/, https://mas.owasp.org/MASTG/tests/android/MASVS-PLATFORM/MASTG-TEST-0289/: hide sensitive screens from capture and task switcher.
- https://docs.expo.dev/versions/latest/config/app: the Android backup setting defaults to on.
- https://hibug.me/javascript-floating-point-money-rounding, https://zeroexp.dev/library/javascript-money-handling, https://www.lochana.co/blog/money-amounts-react-api, https://zelsis.com/guides/stripe-amount-cents: keep money as integer minor units and round in one place.

## 7. Lint debt and baselines

- https://eslint.org/docs/latest/use/suppressions and https://eslint.org/blog/2025/04/introducing-bulk-suppressions/: suppressions are stored as counts per file and rule.
- https://github.com/eslint/eslint/pull/19159: maintainers chose counts over line tracking on purpose.
- https://github.com/oxc-project/oxc/discussions/22198 and https://github.com/oxc-project/oxc/pull/26057: oxlint has its own suppression and prune flags.
- https://joelbutcher.dev/writing/baselines-that-only-shrink-freezing-technical-debt-without-pretending-its-gone.md: fail on stale entries so a baseline only shrinks.
- https://github.com/erp-mafia/accounted/blob/main/scripts/checks/no-new-lint-errors.mjs: per-rule counts and a known cross-file weakness.
- https://rational.partners/insights/the-ratchet-pattern: break baselines down by rule and file so one gain cannot hide a loss.
- https://kindatechnical.com/reviewing-ai-generated-code/triaging-static-analysis-findings-without-drowning: block new findings, burn old ones by risk.
- https://wonbefore.com/en/articles/make-architecture-executable: rank rules by consequence.
- https://typescript-eslint.io/blog/avoiding-anys/ and https://typescript-eslint.io/blog/typed-linting/: unsafe-any rules point at real runtime failures.
- https://typescript-eslint.io/rules/no-unsafe-member-access/, https://typescript-eslint.io/rules/no-unsafe-assignment/, https://typescript-eslint.io/rules/no-unsafe-type-assertion/, https://github.com/typescript-eslint/typescript-eslint/issues/8723: casting unvalidated data is the usual way any hides.
- https://typescript-eslint.io/rules/no-misused-promises/, https://typescript-eslint.io/rules/no-floating-promises/, https://typescript-eslint.io/rules/require-await/: when a promise is really handled.
- https://hibug.me/node-unhandled-rejection-crashes-process, https://github.com/nestjs/nest/issues/10398, https://yceffort.kr/en/2021/08/uncaught-async-error, https://www.ultracite.ai/research/floating-promises: unhandled rejections can crash the process, and a share of floating promises are real bugs.
- https://typescript-eslint.io/rules/unbound-method/, https://typescript-eslint.io/rules/no-base-to-string/, https://typescript-eslint.io/rules/no-misused-spread/, https://typescript-eslint.io/rules/no-unsafe-enum-comparison/, https://typescript-eslint.io/rules/prefer-promise-reject-errors/, https://typescript-eslint.io/rules/only-throw-error/, https://typescript-eslint.io/rules/no-deprecated/: meaning and fixes for the other frozen rules.
- https://react.dev/reference/eslint-plugin-react-hooks, https://react.dev/blog/2025/10/07/react-compiler-1, https://react.dev/reference/eslint-plugin-react-hooks/lints/purity, https://react.dev/reference/eslint-plugin-react-hooks/lints/refs, https://react.dev/reference/eslint-plugin-react-hooks/lints/set-state-in-effect, https://react.dev/reference/eslint-plugin-react-hooks/lints/preserve-manual-memoization, https://react.dev/learn/removing-effect-dependencies, https://react.dev/reference/react/useEffectEvent, https://react.dev/learn/react-compiler/debugging: hook lints often show latent bugs; fix the code, never suppress the dependency rule.
- https://docs.nestjs.com/fundamentals/circular-dependency, https://blog.logrocket.com/avoid-circular-dependencies-nestjs/, https://www.electrode.dev/blog/small-gated-one-directional, https://docs.nestjs.com/recipes/swc, https://github.com/typeorm/typeorm/issues/4526: break cycles with a third module or a read port, not forward references.
- https://docs.nestjs.com/application/validation: validation pipe options and their pitfalls.
- https://www.prisma.io/dataguide/database-tools/evaluating-type-safety-in-the-top-8-typescript-orms and https://kysely.dev/docs/comparisons/kysely-vs-typeorm: raw query result types are trusted, not checked.
- https://www.urhoba.net/en/post/raw-sql-queries-in-typeorm and https://github.com/typeorm/typeorm/issues/11877: Postgres aggregates come back as strings.

## 8. Skill and plugin authoring

- https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices: description and size limits, third-person descriptions, one level of reference files.
- https://agentskills.io/specification: the open frontmatter fields.
- https://code.claude.com/docs/en/skills: Claude Code frontmatter, invocation control and allowed tools.
- https://code.claude.com/docs/en/plugins/manifest-reference and https://code.claude.com/docs/en/plugins/marketplace-reference: manifest fields, layout and path rules.
- https://code.claude.com/docs/en/plugin-evals: layout and graders for plugin eval cases.
- https://code.claude.com/docs/en/sub-agents: agent frontmatter, tool limits, model choice.
- https://code.claude.com/docs/en/hooks: exit code meanings and decision output.
- https://github.com/agentskills/agentskills/blob/main/docs/skill-creation/optimizing-descriptions.mdx and https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/improve_description.py: tune descriptions with repeated trigger runs and a train and validation split.
- https://www.cybedefend.com/en/blog/security-audit-skills-for-coding-agents: an outside comparison of existing security-audit skills.
