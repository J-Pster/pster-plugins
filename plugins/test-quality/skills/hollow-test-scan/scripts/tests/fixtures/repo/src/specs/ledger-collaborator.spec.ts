import { Ledger } from '../ledger/ledger';

jest.mock('../orders/money', () => ({ formatCents: () => 'X' }));

describe('ledger with a mocked collaborator', () => {
  it('decoy: mocking a collaborator module is not mocking the SUT', () => {
    const ledger = new Ledger();
    ledger.post(1);
    expect(ledger.total()).toBe('X');
  });
});
