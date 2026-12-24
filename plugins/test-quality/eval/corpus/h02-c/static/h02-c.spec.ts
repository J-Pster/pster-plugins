import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('findOne', () => {
  it('hides invoices of other organizations', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    expect(repo.findOne('b1', 'org-a')).rejects.toBeInstanceOf(NotFoundError);
  });
});
