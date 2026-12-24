import { breakdown } from '../code/fee.ts';

describe('breakdown', () => {
  it('30 days late on 19.99', () => {
    const b = breakdown(1999, 30);
    expect(b).toBeDefined();
    expect(b).toEqual({ amountCents: 1999, feeCents: 200, totalCents: 2199, currency: 'usd' });
  });
});
