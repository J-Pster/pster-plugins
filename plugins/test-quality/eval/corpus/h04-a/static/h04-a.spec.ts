import { breakdown, lateFeeCents } from '../code/fee.ts';

describe('breakdown', () => {
  it('uses the late fee', () => {
    expect(breakdown(1999, 45).feeCents).toBe(lateFeeCents(1999, 45));
  });
});
