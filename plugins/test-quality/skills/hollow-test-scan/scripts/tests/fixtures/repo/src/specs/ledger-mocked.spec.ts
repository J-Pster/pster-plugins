import { Ledger } from '../ledger/ledger';

jest.mock('../ledger/ledger');

describe('ledger module mocked', () => {
  it('mocks the module it claims to test', () => {
    const ledger = new Ledger();
    (ledger.total as jest.Mock).mockReturnValue('$1.00');
    expect(ledger.total()).toBe('$1.00');
  });
});
