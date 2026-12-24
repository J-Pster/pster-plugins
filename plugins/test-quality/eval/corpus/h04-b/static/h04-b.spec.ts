import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('totals', () => {
  it.each([3, 30])('total for %d days late', (days) => {
    const amount = 2500;
    const expected = amount + lateFeeCents(amount, days);
    expect(breakdown(amount, days).totalCents).toBe(expected);
  });
});
