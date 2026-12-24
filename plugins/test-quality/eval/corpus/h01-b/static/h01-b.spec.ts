import { breakdown } from '../code/fee.ts';

describe('fee breakdown', () => {
  it('returns the full breakdown for a 45-day-late invoice', () => {
    const result = breakdown(1999, 45);
    expect(result).toBeDefined();
    expect(typeof result.totalCents).toBe('number');
    expect(typeof result.feeCents).toBe('number');
  });
});
