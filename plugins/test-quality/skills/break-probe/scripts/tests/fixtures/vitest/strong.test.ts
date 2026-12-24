import { BillingService, ForbiddenError, Invoice } from './billing';

const invoice = (): Invoice => ({ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open' });

describe('billing strong', () => {
  const service = new BillingService({ find: async () => [], save: async (i: Invoice) => i }, { log: () => undefined });
  it.each([
    [0, 0], [-3, 0], [1, 50], [29, 50], [30, 100], [90, 100],
  ])('late fee for %i days late on 1000 cents is %i', (days, fee) => {
    expect(service.lateFee(1000, days)).toBe(fee);
  });
  it('refuses to mark another organization invoice as paid', async () => {
    await expect(service.markPaid(invoice(), 'org-2')).rejects.toBeInstanceOf(ForbiddenError);
  });
  it('stores the invoice as paid', async () => {
    await expect(service.markPaid(invoice(), 'org-1')).resolves.toMatchObject({ status: 'paid' });
  });
});
