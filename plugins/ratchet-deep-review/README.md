# ratchet-deep-review

A shrink-only lint baseline (a ratchet) stops new violations and hides the old ones. This plugin reviews what the
ratchet froze: every frozen entry is treated as a bug or vulnerability candidate, triaged with independent refuting
verifiers, recorded in a validated ledger, hunted for variants beyond the linters, and fixed at its root with a
regression test so the baseline shrinks as a consequence.

It complements the trust-pyramid kit: `ratchet-gate` installs the gate, `ratchet-burndown` pays down safe-fix and
style debt mechanically, and this plugin handles the entries that need judgment.

## Skills

| Skill | Invocation | What it does |
|---|---|---|
| `deep-review-frozen` | model or user | End-to-end orchestration across repos: measure, triage, variants, fix, shrink, report. |
| `triaging-frozen-entries` | model or user | Risk-tiered queue, per-entry verdicts with refuting verifiers, validated ledger. |
| `hunting-variants` | model or user | Siblings of a confirmed bug, route peer diff, baseline-blind sweep. |
| `fixing-at-the-root` | model or user | Regression test first, narrowest shared fix, fresh review, update mode. |

## Agents

| Agent | Role |
|---|---|
| `entry-triager` | Read-only triage of one entry or a small batch; returns ledger records. |
| `entry-verifier` | Gets only the claim and location; tries to refute it. |
| `variant-sweeper` | Two-pass sweep of one unit or axis; returns candidates. |
| `patch-reviewer` | Fresh read-only review of a root-cause patch. |

## Scripts (Node 20+, zero dependencies)

| Script | Purpose |
|---|---|
| `skills/triaging-frozen-entries/scripts/triage-queue.mjs` | Baseline JSON to risk tiers and review slices (`references/rule-tiers.json`). |
| `skills/triaging-frozen-entries/scripts/ledger.mjs` | Append, validate, stats, sample, coverage for the JSONL ledger. |
| `skills/hunting-variants/scripts/route-inventory.mjs` | NestJS routes, public routes, peer gaps, routes without authz decorators. |

## Install

```bash
/plugin install ratchet-deep-review --marketplace BidChex/bidchex-plugins
```

Or, from a clone, `node scripts/sync-local.mjs` at the repo root links every skill into the local agents.

## Tests

```bash
cd plugins/ratchet-deep-review && npm test && npm run validate
claude plugin validate plugins/ratchet-deep-review --strict
```

## Safety

Read-only by default; only `fixing-at-the-root` edits code, inside the per-task worktree. No database schema change
without the owner's explicit approval. Baselines shrink only through the kit's update mode. Nothing from the prior
art in `skills/deep-review-frozen/references/sources.md` was installed or executed.

## Origin

Built for the BidChex workspace (NestJS and TypeORM backend, Angular web, Expo mobile) after a web research pass over
existing security-review and triage skills; the first real run is in
`skills/deep-review-frozen/references/worked-example-bidchex.md`.
