import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('open balance', () => {
  it('sums the open invoices of one association', async () => {
    const prefiltered = [
      { id: 'a1', organizationId: 'org-a', status: 'open' as const, amountCents: 100 },
      { id: 'a3', organizationId: 'org-a', status: 'open' as const, amountCents: 400 },
    ];
    const table = { find: jest.fn().mockResolvedValue(prefiltered) };
    const repo = new InvoiceRepository(table);
    expect(await repo.openTotalCents('org-a')).toBe(500);
  });
});
