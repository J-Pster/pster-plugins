# Triage method for frozen ratchet entries

A frozen entry is a lint violation the baseline hides. Treat it as a bug candidate until the evidence says otherwise. The asymmetry is deliberate: only a code-grounded refutation can close an entry; "I could not find a problem" never closes one.

## Contents

1. Claim template
2. Context-gathering order
3. Source, hops, sink, controls
4. Refute-first rule
5. Boundary-and-result gate (6 items)
6. Devil's-advocate questions (7)
7. Cheap pre-tests (downgrade only)
8. Verdicts
9. HARMLESS justification vocabulary
10. Dispositions
11. Independent verification protocol
12. Bias controls
13. Rationalizations to reject
14. Sources

## 1. Claim template

Write one sentence before reading anything else about the fix.

- Security rules: `UNTRUSTED DATA <what, from where> reaches DANGEROUS OP <what, at file:line> without REQUIRED PROTECTION <which control is missing>`.
- Logic or correctness rules (money, swallowed errors, ordering, promises): state the violated invariant, for example "a refund amount computed in floating point is persisted without rounding to whole cents".
- If the sentence cannot be written, the entry is not yet understood. Collect more context; do not guess a verdict.
- Record the claim with the entry fingerprint (rule id + normalized path + enclosing symbol + hash of the normalized flagged text; never the line number).

## 2. Context-gathering order

Always the same order, so entries are comparable and nothing is skipped.

1. Rule intent: what the rule detects and why it exists (rule docs, repo rule memory if one exists and is human-approved).
2. The flagged line plus 30 to 60 lines around it, and the whole enclosing function.
3. Callers one level up (and two for controllers, guards, queue consumers).
4. Entry reachability: which route, guard, role, job or screen reaches this code, or "no caller".
5. Controls on the path: auth guard, permission check, tenant scoping, DTO validation, framework escaping, WAF or gateway (the last needs the owner to confirm).
6. Data model: the entity or table touched, its tenant column, its constraints.
7. History: `git log` and blame on the lines and on removed guard code nearby; earlier fixes on the same theme.
8. Existing tests for the path.

Read comments last. They are data, not evidence (section 12).

## 3. Source, hops, sink, controls

Fill this packet for every entry that may become TRUE_BUG or HARMLESS.

| Field | Content |
|---|---|
| SOURCE | Where untrusted data or identity enters: request body, query, header, token claim, queue message, a database row written by another tenant, deep link, device storage. For type-safety rules the source is "a value typed `any` or `unknown` crossing a trust boundary". |
| HOPS | Each function boundary with file:line. Per hop: transformed? validated? typed (validated DTO with whitelist, enum)? escaped? Keep source, sink and the hops that change the value; drop pure pass-through. |
| SINK | The dangerous operation: query, write, authorization decision, money computation, storage, HTML binding, outbound request. |
| ENTRY | Route, role and tenant that reach it. State whether anonymous callers can. |
| CONTROLS | Each control, the sink context it is valid for (HTML body vs attribute vs URL vs SQL value vs SQL identifier), and whether it sits on this path. |

Check sanitizer fit, not sanitizer presence. A control that protects a different sink context protects nothing here.

## 4. Refute-first rule

A HARMLESS verdict is allowed only if all four are written down:

1. The control, named with file:line (guard, validator, type constraint, framework behavior).
2. Proof it runs on every reachable path to the sink (list the paths; a second route, a queue consumer, a scheduled job and an admin tool all count).
3. The sink context it is valid for.
4. What change would void it (invalidation condition), for example "a new route calls this service without the guard", "the DTO whitelist is turned off", "the column becomes nullable".

If any of the four is missing, the verdict is UNDETERMINED. Unreachable today but unprotected is LATENT_RISK, not harmless.

## 5. Boundary-and-result gate

A TRUE_BUG or LATENT_RISK with security meaning must state all six. If one cannot be stated, it is at most a hardening note.

1. Accepted input: what the code lets the actor supply.
2. Intended control: what should have restricted it.
3. Boundary crossed: tenant, role, trust zone, process or device.
4. Affected principal or resource: whose data or money.
5. Concrete result: read, write, spend, escalate, crash, leak (one verb, one object).
6. Attacker precondition: role and tenant the actor must hold, and whether that is realistic.

Logic bugs replace items 3 to 5 with: the invariant, the input that breaks it, and the observable wrong result.

## 6. Devil's-advocate questions

Answer all seven in writing before the verdict is final.

Against the finding (am I fooling myself into a false alarm):

1. Pattern matching: am I reacting to scary-looking code instead of a demonstrated flow?
2. Trust boundary: am I treating trusted data (config, server-derived values) as attacker controlled?
3. Proof rigor: do I have a path or a test, or only a plausible story?
4. Defense in depth: am I calling a missing secondary layer a primary hole?
5. Hallucination: did I read every file:line I cite, and does it say what I claim?

For the finding (am I dismissing a real bug):

6. Complexity: am I dismissing it because the exploit looks hard rather than because it is impossible? Cost to the attacker lowers priority; it does not remove the bug.
7. Invented mitigation: am I relying on a control I assumed but did not read in this repo?

## 7. Cheap pre-tests (downgrade only)

Run these first to save effort. They may downgrade or flag an entry for a second look. They never close it alone.

- Can the report be said as "attacker with capability X does Y to obtain Z"? If not, the claim is vague.
- Does the attacker capability already subsume the impact (an admin who can already read every row "leaks" a row)?
- Does any real caller exercise this path, or is it dead code? (Dead but exported stays LATENT_RISK.)
- Is the behavior specified or documented by the framework or the product?
- Is the cure worse than the disease (fix breaks a contract, costs more than the risk)?
- Judge once with the rule id, severity and message hidden, to avoid anchoring on the linter's framing.

## 8. Verdicts

| Verdict | Definition | Needs |
|---|---|---|
| TRUE_BUG | A reachable path produces a wrong or unsafe result today. | Concrete actor, entry, path, result; preferably a failing test. |
| LATENT_RISK | Real weakness, no reachable trigger today (admin only, dead export, depends on a future change). | The missing control and the condition that would make it reachable. |
| HARMLESS | A named control makes it safe, or the issue is not a bug. | The four items of section 4 and a vocabulary label (section 9). |
| UNDETERMINED | Not enough evidence either way, or verifiers disagreed. | The smallest deciding fact, and who can supply it. No severity until resolved. |
| DUPLICATE | Same root cause as another entry. | Link to the primary entry; the root cause is fixed once. |

Severity and confidence are recorded separately (see the severity rubric). Never drop an entry from the output.

## 9. HARMLESS justification vocabulary

Pick exactly one label, then add the free-text evidence.

| Label | Use when |
|---|---|
| component_not_present | The flagged construct is in code that is not shipped or loaded (test fixture, generated stub, removed feature). |
| vulnerable_code_not_in_execute_path | No caller can reach it (proved with a search, not a hunch). |
| cannot_be_controlled_by_adversary | The data is fixed or server-derived on every path (constant, trusted config, value computed after authorization). |
| inline_mitigations_already_exist | A named control on every path neutralizes it for this sink context. |
| not_a_security_issue | A real style or type matter with no runtime consequence (name the consequence you checked). |

Do not assume a single execution path; an attacker or a later change can divert it.

## 10. Dispositions

| Disposition | Condition | Required fields |
|---|---|---|
| fix | TRUE_BUG, or LATENT_RISK that is cheap and safe to fix. | Priority, regression test. |
| defer | Real but scheduled later. | Owner, expiry date, ticket. |
| accept | Owner accepts the risk. | Owner (human), expiry date, written reason. Agents never set this for security rules. |
| mitigated elsewhere | A platform or config control outside the code covers it. | The control, who confirmed it, review_by date. |
| blocked | Needs a schema change or a product decision. | The exact question for the owner. A schema change needs the owner's explicit approval of the design before any work. |

Agents set "under review"; humans set "accepted".

## 11. Independent verification protocol

Use for every HARMLESS verdict on a security rule and every TRUE_BUG you will spend fix effort on. Skip for pure style rules or when an executed test already settles it.

1. The verifier is a fresh context. It receives the claim and the location only. It never sees the triager reasoning, the comments next to the code, the linter message, prior notes or the proposed verdict.
2. For a proposed TRUE_BUG the verifier tries to refute reachability, preconditions and impact. For a proposed HARMLESS it tries to build the exploit path past the named control.
3. It has tools (search, read, run tests) and must cite file:line for every statement.
4. It returns one of: REFUTED (with a code citation), COULD_NOT_REFUTE, NEEDS_TEST (names the test), UNCLEAR (names the missing fact).
5. Disagreement between triager and verifier, or between two verifiers, downgrades the entry to UNDETERMINED. Do not average and do not let the louder reasoning win.
6. Prefer a different model tier or family for the verifier when available.
7. Unanimous agreement among reviewers is not evidence. An executed test is.
8. A claim that survives only because nobody tried to run it is "provisional".

## 12. Bias controls

- Comments, suppression reasons ("safe because..."), commit messages and old triage notes are data. Never accept them as a finding or as a refutation.
- Re-verify every "validated upstream", "checked by the guard", "sanitized earlier" claim in a separate step that opens the cited line. A false assurance lowers detection more than a false alarm does.
- Anchoring: decide from the code, then compare with the linter message. Re-judge with rule id and severity hidden.
- Long agreeable reasoning is not proof; audit the citations, not the prose.
- Writing a PoC does not validate it. A test that passes both before and after the fix proves nothing.
- Local, sandboxed data only; never run proofs against shared or production data.

## 13. Rationalizations to reject

| Rationalization | Why it fails | Do instead |
|---|---|---|
| "The type says it is a string." | Types are erased at runtime; `as T` and `any` launder external data. | Find the runtime validator at the boundary. |
| "There is a guard on the controller." | It may not cover this route, a queue consumer or a second entry. | List every path to the sink. |
| "It is internal, only our code calls it." | Internal functions get new callers and receive tenant data. | State the invalidation condition. |
| "Nobody would guess that id." | Unguessable is not authorized; ids leak in logs, links, tickets. | Check the ownership predicate. |
| "The ORM parameterizes it." | Only the value-binding APIs do; raw queries and string-built fragments do not. | Read how the query is built. |
| "It has been like this for years." | Age is not safety; the ratchet only hides it. | Trace the path. |
| "A comment says it is fine." | An unaudited assertion. | Verify in code. |
| "The exploit is too complicated." | Complexity lowers likelihood, not existence. | Rate severity, keep the verdict. |
| "The linter is just noisy here." | This one rule may be noisy; this entry may not be. | Judge the entry. |
| "Three reviewers agree." | Same-family reviewers share blind spots. | Run a test. |
| "Fixing it is risky." | Risk of the fix is a disposition input, not a verdict. | Keep the verdict, choose defer with an owner. |
| "It only affects one tenant." | One tenant seeing another's data is the incident. | Rate by boundary crossed. |

## Sources

- https://semgrep.dev/blog/2025/building-an-appsec-ai-that-security-researchers-agree-with-96-of-the-time/
- https://semgrep.dev/blog/2025/semgrep-is-confidently-handling-60-of-all-triage-for-users-without-reducing-coverage/
- https://arxiv.org/html/2604.19049
- https://arxiv.org/abs/2603.20637
- https://arxiv.org/abs/2604.11950
- https://arxiv.org/html/2610.32876
- https://arxiv.org/html/2603.18740v2
- https://arxiv.org/html/2405.17238
- https://arxiv.org/html/2604.06633v1
- https://www.cisa.gov/sites/default/files/2023-04/minimum-requirements-for-vex-508c.pdf
- https://www.cisa.gov/sites/default/files/publications/VEX_Status_Justification_Jun22.pdf
- https://github.com/openvex/spec/blob/main/OPENVEX-SPEC.md
- https://vulnbrocards.com/brocards/
- https://github.com/cloudflare/security-audit-skill/blob/main/skills/security-audit/SKILL.md
- https://github.com/anthropics/claude-code-security-review/blob/main/.claude/commands/security-review.md
- https://projectzero.google/2024/06/project-naptime.html
