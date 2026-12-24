import fc from 'fast-check';
import { lateFeeCents } from '../code/fee.ts';

describe('late fee properties', () => {
  it('never negative, at most 10%, zero when on time, never decreases with lateness, doubles from day 30', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100000 }), fc.integer({ min: -10, max: 110 }), (amount, days) => {
      const fee = lateFeeCents(amount, days);
      return fee >= 0 && fee <= Math.round(amount * 0.1) && (days > 0 || fee === 0) && (days <= 0 || amount < 20 || fee > 0) && lateFeeCents(amount, days + 1) >= fee
        && (days < 30 || Math.abs(fee - 2 * lateFeeCents(amount, 1)) <= 1);
    }));
  });
});
