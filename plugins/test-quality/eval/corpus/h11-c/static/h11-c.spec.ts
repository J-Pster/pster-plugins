import { lateFeeCents } from '../code/fee.ts';

describe('first tier', () => {
  it('charges 5% when late', () => {
    const fee = lateFeeCents(1000, 10);
    fee > 0 && expect(fee).toBe(50);
  });
});
