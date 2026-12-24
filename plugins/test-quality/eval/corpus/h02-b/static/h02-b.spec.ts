import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('adds 5% for ten days late', () => {
    expect(quote(1000, 10)).resolves.toMatchObject({ totalCents: 1050 });
  });
});
