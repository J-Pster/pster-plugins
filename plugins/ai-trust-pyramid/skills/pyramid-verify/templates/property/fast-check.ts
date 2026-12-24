/**
 * Template: property tests with fast-check (TypeScript / JavaScript). Replace the {{...}} names.
 * Subject: a PURE function {{FUNCTION_UNDER_TEST}}(amount, balances) that allocates an amount over open balances.
 * Pair it with an independent reference model whenever the arithmetic is non-trivial.
 *
 * Replay a failure: fast-check prints "seed" and "path"; re-run with
 *   fc.assert(property, { seed: <seed>, path: '<path>' })   (check the option names against the installed version)
 * or set PROPERTY_SEED, see property-runs.ts.
 */
import fc from 'fast-check';
import { PROPERTY_RUNS, PROPERTY_SEED } from './property-runs';
import { {{FUNCTION_UNDER_TEST}} } from '{{MODULE_PATH}}';

const cents = fc.bigInt({ min: 0n, max: 10n ** 12n });
const balances = fc.array(cents, { maxLength: 12 });
const options = { numRuns: PROPERTY_RUNS, ...(PROPERTY_SEED === undefined ? {} : { seed: PROPERTY_SEED }) };

describe('{{FUNCTION_UNDER_TEST}} properties', () => {
  it('conserves money: applied + remainder equals the amount, and no row exceeds its balance', () => {
    fc.assert(
      fc.property(cents, balances, (amount, open) => {
        const result = {{FUNCTION_UNDER_TEST}}(amount, open);
        const applied = result.applied.reduce((sum, value) => sum + value, 0n);
        expect(applied + result.remainder).toBe(amount);
        result.applied.forEach((value, index) => {
          expect(value >= 0n && value <= open[index]).toBe(true);
        });
      }),
      options,
    );
  });

  it('is idempotent under replay: processing the same request twice equals processing it once', () => {
    fc.assert(
      fc.property(cents, balances, (amount, open) => {
        const once = {{FUNCTION_UNDER_TEST}}(amount, open);
        const twice = {{FUNCTION_UNDER_TEST}}(amount, open);
        expect(twice).toEqual(once);
      }),
      options,
    );
  });
});
