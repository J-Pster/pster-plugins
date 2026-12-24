import { breakdown } from '../code/fee.ts';

describe('breakdown serialization', () => {
  it('serializes the breakdown', () => {
    expect(JSON.stringify(breakdown(1999, 30))).toBe('{"amountCents":1999,"feeCents":200,"totalCents":2199,"currency":"usd"}');
  });
});
