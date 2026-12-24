# Sampling the sensitivity of a module (Phase 4)

A full mutation run of a large repo is too expensive for an investigation. A stratified sample answers the question
that matters ("how much of this module's covered code could break with every test green?") with a stated interval.

## Unit of sampling

A **covered function**: a function or method executed by at least one test in its module. Uncovered functions are
counted separately (they are surely unprotected and need no probe).

## Strata and size

- Stratify by module and tier. Tier 0 and Tier 1 modules first.
- Per module, draw `n` covered functions at random with the sampler (record the seed):

  ```bash
  # coverage-final.json from the module's specs: jest --coverage --coverageReporters=json (Jest),
  # or the json coverage reporter for Vitest. Run inside the task workspace.
  node ${CLAUDE_SKILL_DIR}/scripts/protection-map.mjs sample --coverage coverage/coverage-final.json \
    --root <workspace repo> --module src/dues --n 20 --seed <s> --out $S/sample-dues.json
  ```

  It lists covered and uncovered functions per module (`--depth`/`--module-regex` as in the map), drops arid files
  (`.module`, `.dto`, `.entity`, specs) and constructors, and prints for each sampled function the `break-probe`
  target (`--function <name>`, or `--lines a-b` for anonymous functions). Without the sampler output, report the set
  as "chosen, not sampled" and give no interval.
- Sample size: `n = 16` with no pseudo-tested function is the smallest sample that can support `PROTECTED` (upper
  bound under 20%). `n = 20` gives a 95% Wilson interval of
  roughly ±20 points at a 50% rate; `n = 40` about ±15; `n = 60` about ±12. Choose `n` by the precision the owner needs,
  not by the module's size.
- Exclude arid functions before drawing (logging wrappers, pure getters, DTO constructors, module definitions).

## Per sampled function

With `P=${CLAUDE_SKILL_DIR}/../break-probe/scripts/break-probe.mjs`:

1. `node $P probe --root <workspace repo> --test <covering specs> <target from the sample> --ops EMPTY_BODY --max 1 --json $S/probe-<module>-<i>.json`. A
   `SURVIVED` whole-function mutant means the function is **pseudo-tested**: covered, and nothing checks it.
2. If killed, run the per-line operators with `--max 6` on that function (same target, no `--ops`). Record survivors. The
   map counts a mutant that appears in two JSONs once, so the EMPTY_BODY row of step 2 does not inflate `n`.
3. Feed every probe JSON to the map: `node ${CLAUDE_SKILL_DIR}/scripts/protection-map.mjs --scan ... --map ... --probe $S/probe-*.json`.
4. Keep the JSON. Triage survivors (`RELEVANT`, `EQUIVALENT`, `SUPERFLUOUS`, `UNREACHABLE`, `ARID`) with the
   `survivor-judge` agent, never by the probing worker.

## What to report per module

- pseudo-tested rate = pseudo-tested / sampled, with the 95% Wilson interval and `n`;
- relevant survivors per probed function (median);
- the three most damaging survivors (file:line, mutant, the bug it stands for);
- runner cost per mutant, so the next run can be budgeted.

Wilson interval for `k` successes in `n` trials at z = 1.96:
`center = (k + z²/2) / (n + z²)`, `half = z * sqrt(k(n-k)/n + z²/4) / (n + z²)`.
`scripts/protection-map.mjs` computes it.

## Cost control

Measure one function first and multiply. BidChex backend pilot (2026-12-12, 52 functions, machine under load):
3.8 s per mutant, 15 s per baseline, about 56 s per sampled function for steps 1 and 2, 48 minutes for 52
functions. Angular
`ng test` rebuilds the bundle per run (about 35 s) and `break-probe` has no watch reuse: sample fewer Angular
functions, or use `--lines` targets. Stop when the budget is spent and mark the rest `NOT_MEASURED`.
