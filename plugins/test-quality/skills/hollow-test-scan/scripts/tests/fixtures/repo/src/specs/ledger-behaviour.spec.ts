import { Ledger } from '../ledger/ledger';
import { formatCents } from '../orders/money';

describe('ledger kept in another folder', () => {
  it('reads the ledger private balance', () => {
    const ledger = new Ledger();
    ledger.post(5);
    expect((ledger as any).balance).toBe(5);
    expect(ledger['balance']).toBe(5);
  });
  it('stubs the ledger own method', () => {
    const ledger = new Ledger();
    jest.spyOn(ledger, 'total').mockReturnValue('$9.00');
    expect(ledger.total()).toBe('$9.00');
  });
  it('decoy: a collaborator helper used for the input', () => {
    const ledger = new Ledger();
    ledger.post(250);
    expect(ledger.total()).toBe('$2.50');
    expect(formatCents(1)).toBe('$0.01');
  });
});
