# Skill Evaluation and Testing Guide

Evaluate skills empirically before shipping or refactoring descriptions. Never rely on ad-hoc manual prompts or shared multi-turn chats.

## Table of Contents
- [1. Trigger Precision and Recall Evals](#1-trigger-precision-and-recall-evals)
- [2. Description Optimization Loop](#2-description-optimization-loop)
- [3. With-Skill vs. Without-Skill A/B Evaluation](#3-with-skill-vs-without-skill-ab-evaluation)
- [4. Multi-Tier Model Testing](#4-multi-tier-model-testing)
- [5. Deterministic Script Unit Tests and CI Gates](#5-deterministic-script-unit-tests-and-ci-gates)

## 1. Trigger Precision and Recall Evals

Treat skill activation as binary classification over labeled user queries (`evals.json`).

### Dataset Design
- **Size:** ~20 queries for rapid iteration (or ~25 positive + ~10 negative for CI confusion-matrix gates).
- **Positive set (`should_trigger: true`):** Realistic implicit and explicit user phrasing, including messy or indirect requests that do not repeat the skill name.
- **Negative set (`should_trigger: false`):** Domain-overlapping **near-misses** (e.g., for a DB migration skill, include read-only SQL queries and ERD design prompts). Never use blatantly unrelated negatives (like weather queries); they teach the classifier nothing and mask over-triggering.
- **Stratified holdout split:** Split 60% train / 40% held-out test (`--holdout 0.4`), stratified across positive and negative labels.

### Metrics (Confusion Matrix)
- **TP:** Should trigger and triggered.
- **FP:** Should not trigger but triggered (hijacking adjacent prompts).
- **FN:** Should trigger but missed (silent recall collapse).
- **TN:** Should not trigger and stayed inactive.
- Report `Precision = TP / (TP + FP)` and `Recall = TP / (TP + FN)` separately on train and held-out test splits.

## 2. Description Optimization Loop

Follow the Anthropic `skill-creator` loop (`run_eval.py` -> `improve_description.py` -> `run_loop.py`):

1. **Isolate every trial:** Run each query in a fresh, isolated subprocess (no shared history) for `--runs-per-query 3` to account for sampling variance.
2. **Threshold activation:** Count a query as triggered when activation rate meets `trigger_threshold` (e.g., >= 0.8 or 3/3 runs).
3. **Iterate on train failures only:** Run up to `--max-iterations 5`. Instruct the rewriter to generalize intent boundaries rather than stuffing failed training keywords into the description.
4. **Select strictly by held-out score:** Pick the description version with the highest held-out test precision/recall (not train score) to prevent overfitting.
5. **Re-run after model checkpoints:** Frontier model updates shift routing weights; re-run trigger evals when upgrading default models or shrinking descriptions.

## 3. With-Skill vs. Without-Skill A/B Evaluation

Proving a skill triggers is not enough; prove it improves task outcomes without regressions.

1. **Parallel isolated baselines:** Run each test task twice in clean, isolated contexts: once **with-skill** and once **without-skill** (no-skill baseline). Capture full transcripts, outputs, token usage, and wall-clock latency.
2. **Three-role separation of concerns:**
   - **Grader:** Checks each transcript/artifact against discrete binary assertions (`{ text, passed, evidence }`) written in `evals.json`.
   - **Blind Comparator:** Receives anonymized Output A vs. Output B (randomized order, skill identity stripped) and scores both on a **1-5 rubric** (`1=Poor, 3=Acceptable, 5=Excellent`) across **Content** and **Structure**.
   - **Analyzer:** Synthesizes win/loss root causes, token/latency deltas, and concrete instruction fixes into `benchmark.json`.
3. **Regression bar:** A skill that fails to beat the no-skill baseline (or adds heavy token cost for zero pass-rate gain) must be simplified, narrowed, or deleted.

## 4. Multi-Tier Model Testing

SkillsBench (`arXiv:2602.12670`) demonstrated that structured procedural skills partially substitute for model scale (e.g., Haiku 4.5 + curated skills outperformed unassisted Opus 4.5).

- Test every non-trivial skill on at least one **fast/mid-tier model** and one **frontier model**.
- Frontier models often mask ambiguous steps or missing error handling; testing on a smaller tier surfaces under-specified instructions immediately.

## 5. Deterministic Script Unit Tests and CI Gates

Every bundled script under `scripts/` must have automated tests (e.g., `node --test`) covering:
- **Pass case:** Valid inputs exit `0` with expected JSON/text output.
- **Warn case:** Soft-limit violations emit warnings (exit `0` normally, exit `1` under `--strict`).
- **Fail case:** Hard spec/path/syntax violations exit `1` with actionable file:line diagnostics.
- **Edge/usage case:** Invalid CLI flags exit `2` without stack traces.

Wire CI to run `skill-lint.mjs --dir <skills-root> --strict` plus script unit tests on every PR touching `**/SKILL.md` or `**/scripts/**`.
