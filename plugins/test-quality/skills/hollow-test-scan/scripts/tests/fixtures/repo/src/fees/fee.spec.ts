import { breakdown, lateFeeCents } from './fee';

describe('fee', () => {
  it('sut helper computes the expected value', () => {
    expect(breakdown(1999, 45).feeCents).toBe(lateFeeCents(1999, 45));
  });
  it('sut helper through an expected alias', () => {
    const amount = 2500;
    const expected = amount + lateFeeCents(amount, 3);
    expect(breakdown(amount, 3).totalCents).toBe(expected);
  });
  it('decoy: metamorphic relation on the same function', () => {
    expect(lateFeeCents(1999, 31)).toBe(lateFeeCents(1999, 60));
  });
  it('decoy: literal expected value', () => {
    expect(breakdown(1999, 45).feeCents).toBe(200);
  });
});
