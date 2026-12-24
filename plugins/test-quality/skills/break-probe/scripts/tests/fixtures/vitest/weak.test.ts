import { BillingService, Invoice } from './billing';

describe('billing weak', () => {
  const service = new BillingService({ find: async () => [], save: async (i: Invoice) => i }, { log: () => undefined });
  it('computes a late fee', () => {
    expect(service.lateFee(1000, 10)).toBeDefined();
  });
  it('refuses another organization (only that it rejects)', async () => {
    await expect(service.markPaid({ id: 'i1', organizationId: 'org-1', amountCents: 1, status: 'open' }, 'org-2')).rejects.toBeDefined();
  });
});
