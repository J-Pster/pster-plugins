# Placement census recipes (read-only)

Phase 2 answers: where does the suite stand in for the real dependency, and does that matter for the behavior?
Run from the repo root. All commands only read. Counts are per module folder; join them with the oracle census.

## Backend (NestJS, Jest)

```bash
# Specs that replace the data layer
rg -l "getRepositoryToken\(|createRepositoryMock|repository-mock.factory|createQueryBuilder: jest.fn|getRepository: jest.fn" src --glob '*.spec.ts'
# Specs that stub QueryBuilder chains (SQL never runs)
rg -c "(where|andWhere|leftJoin|innerJoin|orderBy|getMany|getOne|getRawMany)\s*:\s*jest\.fn" src --glob '*.spec.ts'
# Hand-written SQL and QueryBuilder usage in production (SQL-dependent behavior lives here)
rg -n "createQueryBuilder\(|\.query\(|manager\.query\(" src --glob '!*.spec.ts'
# Tenant-scoped reads in production
rg -n "organizationId" src --glob '!*.spec.ts' --glob '*.service.ts' --glob '*.repository.ts'
# Real-database tests that exist
ls test/ src/**/*.integration.spec.ts 2>/dev/null; rg -l "createNestApplication|supertest" test src --glob '*spec.ts'
# Do they run automatically? Look at hooks and CI
cat .husky/pre-push 2>/dev/null; rg -n "test:integration|test:e2e|jest-e2e|integration.config" .github buildspec*.yml package.json 2>/dev/null
# Guards or permissions switched off in tests
rg -n "overrideGuard\(|canActivate:\s*\(\)\s*=>\s*true|hasPermission.*mockResolvedValue\(true\)|can:\s*jest\.fn\(\(\)\s*=>\s*true\)" src test --glob '*spec.ts'
# App built without the production setup function (no global pipes, rawBody)
rg -l "createNestApplication" test src --glob '*spec.ts' | xargs rg -L "configureApp|setupApp|applyGlobal"
```

Interpretation: a module whose tenant-scoped or QueryBuilder code is tested only by specs that mock the repository
has **no test able to fail** on a wrong `where`, a dropped tenant key, a broken join or a constraint. Record it as a
placement gap for each such behavior, not as a property of the specs.

## Frontend (Angular, Vitest unit-test builder)

```bash
rg -c "HttpTestingController" src --glob '*.spec.ts'           # HTTP faked at the boundary (good)
rg -l "provideHttpClientTesting" src --glob '*.spec.ts' | xargs rg -L "\.verify\(\)"   # missing verify()
rg -c "useValue:\s*\{[^}]*jest\.fn|useValue:\s*\{[^}]*vi\.fn" src --glob '*.spec.ts'  # own services replaced
rg -n "NO_ERRORS_SCHEMA|CUSTOM_ELEMENTS_SCHEMA" src --glob '*.spec.ts'                # children not rendered
rg -n "component\.\w+\(|\(component as any\)|component\['" src --glob '*.spec.ts' | head  # calls internals
```

## Mobile (Expo, jest-expo, RNTL)

```bash
rg -c "jest\.mock\(" src app --glob '*.test.ts*'                 # module mocks per file
rg -n "jest\.mock\(['\"](\.\.?/)+(api|services|hooks)" src app --glob '*.test.ts*'   # own API/hooks mocked
rg -c "fireEvent\." src app --glob '*.test.ts*'; rg -c "userEvent" src app --glob '*.test.ts*'
rg -n "getBy\w+\([^)]*\)\)\.toBeTruthy\(\)" src app --glob '*.test.ts*' | wc -l    # existence-only UI checks
```

## Cross-repo

- Fixtures that stand for backend responses in web and mobile: are they validated against the backend schema
  (OpenAPI, shared types)? If not, every client test that uses them is a mocked-world test (failure mode C3).
- Lambdas and the backend exchanging SQS messages: is there one schema and a test on both sides?
