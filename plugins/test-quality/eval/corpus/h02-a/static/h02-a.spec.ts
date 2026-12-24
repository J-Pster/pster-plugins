import { quote } from '../code/fee.ts';

describe('quote', () => {
  it('refuses a negative amount', () => {
    expect(quote(-1, 3)).rejects.toThrow(RangeError);
  });
});
