# Type probe: prove that the type system rejects the mistake

When you fix a mistake class by making it unrepresentable (a union instead of a string, a branded type, a private
constructor, a narrower API), ship a probe that fails the build if the wrong code ever compiles again. The probe is the
"this check can fail" proof for level 1 of the pyramid.

## TypeScript: `@ts-expect-error`

`@ts-expect-error` makes the compiler fail when the next line does NOT error. Put the probe in a spec file that is
type-checked by `tsc --noEmit` (and by the test runner if it type-checks).

```ts
// src/payments/pay-rail.probe.spec.ts
import type { PayRail } from './pay-rail';
import { payDues } from './pay-dues';

// The valid forms must compile.
const ok: PayRail = 'CARD';
payDues({ rail: 'ACH_STRIPE', amountCents: 100 });

// The mistake must NOT compile. If someone widens PayRail to string, these lines stop erroring and the build fails.
// @ts-expect-error legacy bank rail is not a valid rail for this flow
payDues({ rail: 'ACH_LEGACY', amountCents: 100 });

// @ts-expect-error amounts are integer cents in a branded type, not a plain number
payDues({ rail: 'CARD', amountCents: 1.5 });

export { ok };
```

Rules for probes:
- One mistake per `@ts-expect-error`, with the reason after it (the reason is documentation and shows in the diff).
- Keep the file in the type-checked set; a probe that is excluded from `tsconfig` proves nothing.
- Use `expectTypeOf` (vitest) or `tsd` when you need to assert an exact type rather than an error.

## Other languages

| Language | Probe technique |
|---|---|
| Python | `mypy --warn-unused-ignores` (or pyright `reportUnnecessaryTypeIgnoreComment`): a `# type: ignore[arg-type]` on the bad call fails when the error disappears |
| Rust | `trybuild` compile-fail tests, or a `compile_fail` doctest on the public API |
| Go | a fixture package that must fail `go build`; the test shells out and asserts a non-zero exit and the message |
| Java, Kotlin | an ArchUnit rule, or a compile test with the compiler API; sealed types and package-private constructors remove the mistake by design |
| C# | Roslyn analyzer tests, or `internal` visibility plus an InternalsVisibleTo-free test project |

## Checklist
1. The valid forms compile.
2. Each forbidden form carries an expect-error with its reason.
3. The probe lives where the type-check job runs (CI and the pre-push hook).
4. Mutation check: widen the type on purpose, confirm the build fails, revert.
