import { breakdown } from '../code/fee.ts';

describe('breakdown invariants', () => {
  const amounts = [0, 1, 999, 1999, 123457];
  const lateness = [-1, 0, 1, 29, 30, 400];
  it.each(amounts.flatMap((a) => lateness.map((d) => [a, d])))('holds for %d cents, %d days', (amount, days) => {
    const b = breakdown(amount, days);
    expect(b.totalCents - b.feeCents).toBe(b.amountCents);
    expect(b.amountCents).toBe(amount);
    expect(b.feeCents * 10).toBeLessThanOrEqual(amount + 5);
    expect(days > 0 || b.feeCents === 0).toBe(true);
  });
});
