# Seed matrix for order-dependent tests

A test runner that shuffles test order makes an order-dependent test pass or fail by luck. Pin the seed, run a small
matrix of fixed seeds plus one random seed, print the replay command, and fix the leak (do not retry).

## 1. Make the runner take a seed from the environment

Pick the line for your runner and fail loudly on a bad value (a silently ignored seed is no seed):

| Runner | Seed control |
|---|---|
| Jasmine | `random: true, seed: <int>` in the config; read `JASMINE_SEED`, require a positive integer |
| Jest | `--randomize --seed=<int>` (Jest 29.2 and later) |
| pytest | `pytest -p randomly -p no:cacheprovider --randomly-seed=<int>` (pytest-randomly) |
| Go | `go test -shuffle=<int>` |
| JUnit 5 | `junit.jupiter.testmethod.order.default` with a random orderer seeded from a property |
| RSpec | `--order rand:<int>` |

Check the exact flag against your installed version before wiring it.

## 2. CI matrix

```yaml
test:
  strategy:
    fail-fast: false
    matrix:
      seed: ['11111', '22222', 'random']
  name: Test (seed ${{ matrix.seed }})
  runs-on: {{RUNNER_LABEL}}
  steps:
    - uses: actions/checkout@v4
    - run: {{INSTALL_COMMAND}}
    - name: Resolve the seed and print the replay command
      id: seed
      run: |
        if [ "${{ matrix.seed }}" = "random" ]; then SEED=$(( (RANDOM << 15) + RANDOM + 1 )); else SEED=${{ matrix.seed }}; fi
        echo "seed=$SEED" >> "$GITHUB_OUTPUT"
        echo "Replay locally: {{SEED_ENV_NAME}}=$SEED {{TEST_COMMAND}}"
    - run: {{TEST_COMMAND}}
      env:
        {{SEED_ENV_NAME}}: ${{ steps.seed.outputs.seed }}
```

Make each matrix leg a required status check in branch protection (names like `Test (seed 11111)`).

## 3. Fix the leak, not the order

A failing seed means one test leaves state behind (local storage, a module-level cache, an environment variable, a
database row, a fake clock). Find the writer, then add a suite-wide reset in the global setup (`beforeEach` that clears
storage, restores timers, truncates tables). Never add a retry and never pin one lucky seed.
