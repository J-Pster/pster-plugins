# Commands per stack

All commands are read-only on the source (they write only to an audit folder) and use the repo's own installed
binaries. Check the installed major before using a flag: `node -p "require('jest/package.json').version"`, same for
`vitest`, `@playwright/test`, `@testing-library/react-native`. `[U]` marks what was not verified on our repos.

## Backend: Jest 30 (ts-jest, supertest)

The backend has several configs (`jest.config.cjs`, `jest.unit.config.cjs`, `jest.integration.config.cjs`,
`jest.push.config.cjs`, `test/jest-e2e.json`). List with each and take the union.

```bash
npx jest -c <config> --listTests --json --outputFile=$AUDIT/be-list-<config>.json
npx jest -c <config> --ci --json --testLocationInResults --outputFile=$AUDIT/be-results.json
npx jest -c <config> --ci --randomize --seed=<n> --json --outputFile=$AUDIT/be-seed-<n>.json   # 3 seeds
npx jest -c <e2e config> --runInBand --detectOpenHandles                                     # leaks, unclosed apps and pools
npx jest --coverage --coverageReporters=json --coverageReporters=json-summary --runTestsByPath <spec>   # per spec
npx jest --coverage --coverageReporters=json --runTestsByPath <spec> -t '^<exact full name>$'           # per test, suspects only
```

- Jest 30 renamed `--testPathPattern` to `--testPathPatterns`. `--collectTests` (names without running) exists only
  from 30.4.
- Result JSON per test: `testResults[].assertionResults[]` with `fullName`, `ancestorTitles`, `title`, `status`,
  `duration`, `location`, `failureMessages`. Obsolete snapshots: `snapshot.unchecked` and `uncheckedKeysByFile`
  (no flag fails on them; read the JSON).
- `--findRelatedTests` is a static import graph: good for scoping, not proof that a test reaches a line.
- The repo's `test:affected` tooling (`tools/lint-kit/src/affected`) already maps changes to tests; reuse it for
  scoping instead of rebuilding a map.

## Mobile: jest-expo (Expo SDK 54, so Jest 29)

Same flags as the backend except Jest 29 uses `--testPathPattern` (singular) and has no `--collectTests`.
`--randomize` exists since Jest 29.5. The preset `jest-expo/universal` runs every test once per platform, so counts
from `--listTests` multiply; check `jest.config.js` before counting. RNTL 13: `render` is synchronous; `userEvent`,
`findBy*` and `waitFor` still need `await`. Never copy RNTL 14 snippets (async `render`) into this repo.

## Frontend: Vitest 3 (Angular 20), Cypress, Playwright

First find how unit tests run: `package.json` `test` script (here `scripts/run-unit-tests.mjs`), `angular.json`
builder (`@angular/build:unit-test` or not) and any `vitest.config.*`. Specs that run in `@vitest/browser` change what
mutation can do.

```bash
npx vitest list --json=$AUDIT/fe-list.json                       # Vitest 3 executes files to collect; slow but exact
npx vitest run --reporter=json --outputFile=$AUDIT/fe-results.json
npx vitest run --sequence.shuffle --sequence.seed=<n>            # 3 seeds
npx vitest run --allowOnly=false                                  # fails on a committed .only
npx vitest run --coverage.enabled --coverage.reporter=json
npx playwright test --list --reporter=json > $AUDIT/pw-list.json
npx playwright test --repeat-each=5 --fail-on-flaky-tests --reporter=json   # PLAYWRIGHT_JSON_OUTPUT_NAME for a file
```

Cypress has no list command: enumerate by the `specPattern` glob. Its `.only`/`.skip` are Mocha style; `smell-scan.mjs`
reports them. If unit tests run through the Angular builder, verify flags with `ng test --help` first [U].

## Audit-only ESLint config (report, never committed)

Only after the owner approved the plugins (they are not installed in our repos today). Pass the config with `-c`;
never edit the repo's config. Typed rules (`jest/no-unnecessary-assertion`, `jest/valid-expect-with-promise`,
`@typescript-eslint/no-floating-promises`) silently do nothing without `parserOptions.projectService`; confirm each
rule actually ran (a rule with 0 hits on 1,700 files is suspicious, test it on one known bad file first).

```bash
npx eslint -c $AUDIT/eslint.audit.config.mjs --format json -o $AUDIT/lint.json '<spec globs>'
```

Rules worth reporting:
- `eslint-plugin-jest` (set `settings.jest.version`: 30 backend, 29 mobile): `expect-expect` (with
  `assertFunctionNames: ['expect', 'request.**.expect', 'assert*', 'verify*', 'fc.assert']`), `no-conditional-expect`,
  `no-conditional-in-test`, `valid-expect`, `valid-expect-in-promise`, `no-standalone-expect`, `no-focused-tests`,
  `no-disabled-tests`, `no-identical-title`, `no-commented-out-tests`, `no-done-callback`, `no-alias-methods` (Jest 30
  removed the aliases), `prefer-called-with`, `no-large-snapshots`, `no-restricted-matchers` (ban sole `toBeTruthy`,
  `toBeDefined`, `not.toThrow`), `require-to-throw-message`, `valid-mock-module-path`.
- `@vitest/eslint-plugin`: the same names where they exist; many rules are only in `all`, so list them explicitly.
- `eslint-plugin-testing-library`: `flat/angular` for the frontend, `flat/react` for mobile (works for
  `@testing-library/react-native` imports): `await-async-queries`, `await-async-events`, `await-async-utils`,
  `prefer-presence-queries`, `no-node-access`, `no-wait-for-multiple-assertions`.
- `eslint-plugin-playwright` on `e2e/**`: `missing-playwright-await`, `no-wait-for-timeout`, `no-networkidle`,
  `prefer-web-first-assertions`, `no-skipped-test`, `no-focused-test`.

## Flake runs

- 5 runs for new or rewritten tests, up to 20 for suspects, same SHA. Add 3 random seeds and one `--runInBand` run.
- Integration specs that share Postgres: reset or use a dedicated database between repeats; otherwise state leaks look
  like flakes.
- Never fix a flake with retries. Root causes to look for first: async waits, shared state, order dependence, time
  (`new Date()` without fake timers), real network, resource leaks.

## Git and CI history

- `git-cochange.mjs` for churn, co-change and bug-fix links.
- Pickaxe for a test title or subject symbol: `git log -S'<symbol>' --oneline -- <paths>`.
- CI history (only if per-test results are stored): a fail followed by green where production changed and the test
  did not is a caught regression; only test files changed is maintenance; green on rerun with no change is a flake.
  Fewer than 90 days of history means "not measured".
