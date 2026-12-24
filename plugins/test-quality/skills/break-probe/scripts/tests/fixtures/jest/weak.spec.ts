import { BillingService, Invoice } from './billing';

describe('billing weak', () => {
  const rows: Invoice[] = [{ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open' }];
  const service = new BillingService({ find: async () => rows, save: async (i: Invoice) => i }, { log: () => undefined });

  it('computes a late fee', () => {
    expect(service.lateFee(1000, 10)).toBeDefined();
  });
  it('lists open invoices', async () => {
    await expect(service.listOpen('org-1')).resolves.toBe(rows);
  });
  it('labels', () => {
    expect(service.label({ id: 'i1', organizationId: 'org-1', amountCents: 1, status: 'open' })).toBeTruthy();
  });
});
