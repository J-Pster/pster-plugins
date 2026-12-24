import { breakdown } from '../code/fee.ts';

describe('quote payload', () => {
  it('30 days late on 10.00', () => {
    expect(breakdown(1000, 30)).toMatchInlineSnapshot(`
      {
        "amountCents": 1000,
        "currency": "usd",
        "feeCents": 100,
        "totalCents": 1100,
      }
    `);
  });
});
