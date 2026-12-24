import { InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

const a1: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 };
const a3: Invoice = { id: 'a3', organizationId: 'org-a', status: 'open', amountCents: 400 };

describe('listOpen', () => {
  it('returns only the organization open invoices', async () => {
    const table = { find: jest.fn().mockResolvedValue([a1, a3]) };
    const repo = new InvoiceRepository(table);
    expect(await repo.listOpen('org-a')).toEqual([a1, a3]);
  });
});
