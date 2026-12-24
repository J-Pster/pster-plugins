# StrykerJS for this stack

`[V]` verified in primary docs or the npm registry on 2026-12-10, `[U]` unverified or conflicting: resolve with a
one-file smoke run, never by assumption. Re-check versions before installing; this file ages.

## Version reality

| Item | Fact |
|---|---|
| StrykerJS | `@stryker-mutator/core`, `jest-runner`, `vitest-runner`, `typescript-checker` 10.1.1; every package must be the same version; Node >= 22. Stryker 9.6.x is the Node 20 fallback (owner decision) [V] |
| Stryker 10 changes | Babel 8 internally; mutant filtering added in 10.0 and per-mutant `duration` plus a `vitest.pool` option in 10.1. Read the changelog for the exact option names before using them [U names] |
| Jest runner | works with Jest 30; if Jest cannot find its environment in a hoisted install, add `jest-environment-node` as a direct devDependency [V issue] |
| Vitest runner | peer `vitest >= 2`; always per-test coverage; forces one worker per runner and bail [V] |
| Vitest browser mode | docs say unsupported, changelog says supported since 9.0 [U conflict] |
| Angular 20 | unit tests through `@angular/build:unit-test` are hard to mutate; workarounds are reported only on Angular 21 [U] |
| jest-expo SDK 54 | Jest 29 [V] |

## Common config rules

- Write the config by hand (`npm init stryker` is interactive). One config per module run:
  `stryker.<repo>.<module>.conf.json` in the audit folder, passed with `-c`.
- Mutate first-party source only. Exclude specs, fixtures, snapshots, generated code, `.d.ts`, build output,
  migrations, entities, DTOs, Nest modules, `main.ts`, barrels.
- `checkers: ["typescript"]` with a tsconfig whose `include` really covers the mutated files; check with
  `npx tsc --listFilesOnly -p <tsconfig> | grep <file>`, otherwise it silently checks nothing.
- `coverageAnalysis: "perTest"` (needs order-independent tests: run the random seeds first) and `disableBail: true`
  for any unique-kill analysis.
- `ignorePatterns`: `dist`, `coverage`, `reports`, `.angular`, `ios`, `android`, `.expo`, `.claude`, `.agents`,
  `.env*`, large assets. A careless sandbox copied 16,152 files instead of 338 in one public report.
- `ignoreStatic: true` makes runs much faster but drops static mutants (decorators, route and guard wiring,
  module-level constants). For Tier 0 files do one run per file with `ignoreStatic: false`.
- Gate on "tested mutants > 0 per file": when every mutant of a file is Ignored the score is NaN and a `break`
  threshold passes silently.
- No `thresholds.break` until a measured baseline exists. No dashboard reporter (it uploads source). No
  `// Stryker disable` to pass anything; record equivalent mutants by id with an argument instead.
- The repo's Jest config must ignore the sandbox: `testPathIgnorePatterns: ['<rootDir>/.stryker-tmp/']` in the
  Stryker-only Jest config, never in the committed one.
- `incremental: true` with an `incrementalFile` per module for wave runs. Incremental mode cannot see config, helper,
  fixture, snapshot or dependency changes: use `--force` whenever any of those changed since the last run.

## Templates

`../templates/stryker.backend.conf.json`, `stryker.frontend.conf.json`, `stryker.mobile.conf.json`. Replace
`<module>`; none of them has been run against our repos yet.

### Backend (Jest 30, ts-jest, NestJS)

- Use a separate `jest.stryker.config.cjs` in the audit folder: `testMatch` limited to the module's unit specs,
  `testPathIgnorePatterns` with `.stryker-tmp`, ts-jest with `isolatedModules: true` for speed (the TypeScript checker
  still rejects type-invalid mutants).
- The Jest runner runs only tests related to the mutated file (`enableFindRelatedTests`). A supertest e2e spec that
  boots `AppModule` relates to everything and makes runs slow; one that never imports the file never runs for it and
  its mutants "survive" falsely. Keep integration and e2e specs out of mutation runs; mutate services and domain logic
  with unit specs.
- "Cannot use the decorators and decorators-legacy plugin together": set `"mutator": { "plugins": [] }` [V
  troubleshooting]. Re-check after the Babel 8 move in Stryker 10.

### Frontend (Vitest 3, Angular 20)

Feasibility spike first, on one pure-logic file (service, pipe, validator, guard, interceptor, mapper):
1. If unit specs can run through a plain `vitest.config.*` with jsdom or happy-dom, use the Vitest runner on pure logic
   with `ignorers: ["angular"]` and `vitest.related: true` (set `false` when specs do not import their subject).
2. If they only run through the Angular builder, try one documented workaround in a scratch copy [U]. If it fails,
   mutation is unavailable for that repo; use static, flake and probe evidence instead and say so in the report.
3. `@vitest/browser` projects: point Stryker at a Node project of a multi-project setup or skip.
Cypress and Playwright are out of Stryker's scope.

### Mobile (jest-expo, RN)

Mutate logic only (reducers, policies, validators, mappers, money and date formatting, token handling, offline queue);
exclude screens, navigation and native adapters. Known trap: a file-level `'worklet'` directive makes Stryker's
injected helpers fail ("stryNS_... is read-only"). The fix reported by one author on Stryker 10.0 [U on 10.1] is a Babel
override that, only under `STRYKER_MUTATOR_WORKER`, uses `babel-preset-expo` with `{ worklets: false, reanimated: false }`
for files containing `stryNS_9fa48`. Put it in a separate `babel.stryker.config.js` referenced by the Stryker-only Jest
config's `transform` (`['babel-jest', { configFile: './babel.stryker.config.js' }]`), never in the committed
`babel.config.js` [U wiring]. Map workspace packages to `src` with `moduleNameMapper` so tests exercise the mutated copy.

## Pilot protocol

```bash
npx stryker run -c <conf> --dryRunOnly --mutate '<one small file>'      # harness smoke test
npx stryker run -c <conf> --mutate '<one small file>'                   # real run on one file
node ${CLAUDE_SKILL_DIR}/scripts/kill-matrix.mjs reports/stryker/<module>.json --markdown
```

Read `performance.initialRun` and `performance.mutation` from the JSON to get seconds per mutant, then estimate the
module. Public numbers: about 2 to 3 core-seconds per mutant for in-memory unit tests, several seconds when tests boot
Nest. The whole backend is days of CPU: waves only.

## Scoping ladder (never full-repo by default)

1. Changed file: `--mutate src/x/y.ts --incremental`.
2. Changed lines: `--mutate 'src/x/y.ts:42-57'` built from `git diff -U0 base...HEAD`. One entry cannot mix a range
   and a glob; reject file names containing commas.
3. Module waves in risk order (Tier 0 first), sharing one `incrementalFile`.
4. Own-spec attribution: `--testFiles <spec> --mutate <its subject>` shows whether a unit's own spec protects it or
   only distant tests do.
Attention filter, in the spirit of Google's arid-node suppression: ignore mutants in logger, metrics and console calls,
retry and timeout constants, log and error message strings, Swagger decorators and validator messages
(`mutator.excludedMutations`, or the 10.x filter). That is a cost filter, not statistics.

## Security mutants by hand (what Stryker cannot mutate)

For Tier 0 files, in the task workspace with a clean tree: apply one patch, run the covering spec, restore, prove
restore with `git diff --exit-code`. Use a recorded file list and restore in a `finally`/`trap`. Patches:
- remove the tenant predicate from a query, or take `organizationId` from the body instead of the token;
- delete `@UseGuards`/`@Roles`/the permission check, or return before it;
- flip `>=` in a permission or amount threshold;
- skip JWT `iss`/`aud`/`client_id`/`token_use` checks or accept any `kid`;
- skip webhook signature verification, or pass tolerance `0` to Stripe `constructEvent` (disables the recency check);
- remove an idempotency check.
The test must go red for the semantic reason (the authorization or comparison), not because of an early crash.
"Replace the function with `throw`" proves nothing.
