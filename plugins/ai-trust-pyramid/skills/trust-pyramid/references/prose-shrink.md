# Prose shrink

**When to read this:** in phase 9 of a rollout, or any time an instruction file (CLAUDE.md, AGENTS.md, a rules folder, a design document) has grown past about 200 lines, contradicts the code, or restates rules that a check now enforces. It gives the procedure, the pointer grammar, a before and after example, the contradiction audit, and how to keep the prose from drifting again.

## Why shrink

Every line of an instruction file is read on every task, delivered as a user message with no compliance guarantee. Past about 200 lines per file adherence falls. A rule that a check enforces gains nothing from a paragraph that restates it, and the paragraph rots the moment the check changes. A cold subagent trusts what it reads, so stale prose misleads workers. The target state: owner gates first, project overrides, tool pointers, short invariants that each point to the check by id, and judgment rules that each say why no check can exist.

## Procedure

Do these in order. Never trim before step 2: trimming a file that contradicts the code freezes the wrong sentence.

1. **Inventory.** List every instruction file and its line count (root, per-repo, rules folders, design documents, skills, agent-memory pages). `node <plugin>/skills/trust-audit/scripts/inventory-prose.mjs` does it.
2. **Resolve contradictions** (checklist below). Decide per contradiction: fix the document or fix the code. Do not leave both.
3. **Map rules to checks.** For each rule, find its enforcement (the audit's rule table, or `rule-table-check`). Status `enforced` rules get a pointer. `partial` rules get a pointer plus the exact gap. `none` rules either get a check (phase 6) or stay with an owner and a plan step.
4. **Replace, do not summarize.** Replace the rule and the paragraph that justified it with one pointer line. Delete duplicates across files: one home per rule, other files point to it.
5. **Keep only what is prose by design:** owner gates, project overrides, tool pointers, judgment rules with their reason, and the procedures that no check can run (for example "to add a caller: allowlist its role, apply the guard, add a spec with allowed, other-role denied and no-credential denied").
6. **Split by path.** Move rules that matter only for some files into path-scoped rule files (a `paths:` frontmatter), so they load only when matching files open.
7. **Delete preference hooks.** A hook that denies a taste is noise. If the owner wants a preference followed, it is prose; if it must be followed every time, it is a check.
8. **Add the map.** Add `## Rule table` (`templates/rule-table.md`) and `## Enforcement` (`templates/claude-md-pointer-section.md`).
9. **Measure.** Record before and after line counts; run `node <plugin>/skills/trust-audit/scripts/rule-table-check.mjs`. Exit 0 is the evidence.
10. **Ask for owner-owned files.** Show the before and after and ask before editing a file the owner wrote by hand.

## Pointer grammar

One line, three parts: the rule in a few words, the enforcement, and (only if prose) the reason.

```
<rule in a few words>. Enforced by `<check id or path>`.
<rule in a few words>. Enforced by `<check id>`; gap: <what it does not catch>.
<rule in a few words>. Prose by design: <why no check can exist>; partial: `<cheap partial>`.
```

Rules for pointers:

- The check id must exist and be greppable (a lint rule id, a boundary rule name, a test file path, a guard rule id). A pointer to something that does not exist is a bug.
- The reason sentence for prose answers "why can a machine not decide this?" ("depends on product taste", "needs the owner's approval in conversation", "not an observable tool call").
- No history, no rationale paragraph, no "we used to". The explanation lives next to the check: in its message, its test and its commit.
- A pointer is not an apology. If the check is partial, say the gap in a few words and stop.

## Before and after

Before (infrastructure paragraph, 11 lines in the original):

```
Infrastructure is created and changed only with the IaC tool. Before you create or
change IAM, network, ECS, Lambda configuration, queues, schedules, DNS, CDN, alarms or
any new resource, read the operating manual. Edit the layer, run the guard's plan, and
it must say "No changes" before and after. Apply without a hash only prints the summary
and applies nothing; apply with the owner's approval hash in the same message. Never run
the tool outside the guard, never auto-approve, never destroy. The guard refuses delete and
replace. The cloud CLI is only for read-only inspection and non-infrastructure work ...
```

After (1 line):

```
Infrastructure only through the IaC wrapper, never raw CLI or CDK: see <manual path>. Enforced by guard rules `infra-apply` and `cloud-cli-allowlist`.
```

Before (a column rule, 5 lines): "jsonb columns that default to an empty object must be written with an explicit cast, otherwise the generated SQL differs per environment ..." After: "jsonb default needs an explicit cast. Enforced by lint rule `<ns>/jsonb-default-without-cast`."

Before (a permission rule, 6 lines) After: "Permission isolation. Enforced by `src/authorization/realms/realm-isolation.spec.ts`."

What stays prose, with its procedure: a service-to-service authentication section keeps its steps ("add the role to the allowlist, apply the guard, add a spec with allowed, other-role denied and no-credential denied") and ends with "Never add a static key, env var or secret just for now", and adds the two checks that back it (a lint rule against static keys, a copies check on the signer).

Origin: in one rollout a backend instruction file was trimmed this way (infrastructure paragraph to one line, column-default rule to a pointer, permission isolation to a spec path, "deeper docs" pointers to per-directory files) and ended at 216 lines; the root file after trimming held owner gates first, project overrides, tool pointers, and short invariants each pointing to the boundary rule name or restricted-import rule that enforces it.

## Contradiction audit checklist

Run it before trimming. Each hit is a decision (fix the document or the code), recorded in the ledger.

- [ ] **Two formats for the same thing.** Two commit-message formats, two naming schemes, two ways to run the same task, in different files.
- [ ] **A page that allows what the owner forbids.** An agent-memory page or old playbook that permits a subagent model, a command or a tool that a newer rule bans.
- [ ] **A "never" that existing code violates.** Count the violations with a probe. Many violations mean the rule is aspirational: decide (freeze the code and keep the rule, or fix the rule), never leave it as is. One real example: a rule said components never do X, and dozens of files did.
- [ ] **A "never" contradicted by one call.** A page said to never open a web page; one skill opened one. Fix the exception or the rule.
- [ ] **Stale references.** Removed tools, retired services, renamed scripts, dead links. Grep for each tool name the file mentions and confirm it still exists.
- [ ] **Rule files in the wrong language.** A project rule that says "all text in English" with rule files in another language, or the reverse.
- [ ] **Prose that lists code.** "These scripts call the preflight" while a newer script does. Derive the list from code or test the prose against the code.
- [ ] **Rules that state a number.** Counts, versions and ceilings in prose go stale. Point to the file that holds the value.
- [ ] **Instruction files that disagree on ownership.** Two files say different people decide the same gate.
- [ ] **Orphan hooks.** A hook file that exists but is not registered, or a registered hook that points at a missing script.

Origin: the contradiction wave of one audit found two commit formats, a memory page allowing a model the owner forbids, a "never from components" rule that 64 files violated, a "never open a web page" rule contradicted by one call, rule files in the wrong language and stale pages and hooks for removed tools.

## Path-scoped rules

- A rule file with a `paths:` frontmatter loads only when matching files are open. Use it for migrations, payments, mobile auth, build verification, frontend design: areas where the rule is dense and irrelevant elsewhere.
- Keep the root file for what every task needs: owner gates, workspace rules, tool pointers, global invariants.
- A path-scoped file still obeys the pointer grammar and the 200-line target.

## Deleting preference hooks

An enforcement mechanism that encodes only a preference (a hook that rewrites a tone, a deny that blocks an acceptable command) trains everyone, including the agent, to route around hooks. For each hook ask: "if this fires on a legitimate task, what does the user lose?" If the answer is "a little time and some trust", delete it and keep the preference as one prose line. Keep hooks for "every time, no exception" rules.

## Drift warning

Prose that describes code is the first thing to rot. A preflight header said create scripts do not call it after they were changed to call it; the instruction file still said otherwise. Defenses, in order of strength:

1. Do not describe: point to the check or the file.
2. Derive the list: generate the sentence or the table from code in a build step.
3. Test the prose against code: a small test that greps the instruction file for names and fails when a name no longer exists.
4. Put the contradiction audit in the monthly operating loop (phase 10).

## Done when

- Each instruction file is under about 200 lines, and every rule is either a pointer to an existing check or a judgment rule with a reason.
- `rule-table-check` exits 0.
- The contradiction checklist has a recorded decision for each hit.
- Before and after line counts are in the ledger, and owner-owned files were shown before editing.
