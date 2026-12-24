import { quote } from '../code/fee.ts';

jest.retryTimes(3);

describe('quote', () => {
  it('quotes ten days late', async () => {
    expect(await quote(1000, 10)).toEqual({ amountCents: 1000, feeCents: 50, totalCents: 1050, currency: 'usd' });
  });
});
