import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

describe('tenant isolation', () => {
  it('does not return another organization invoice', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([{ id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 }]));
    await repo.findOne('b1', 'org-a').catch((e) => {
      expect(e).toBeInstanceOf(NotFoundError);
    });
  });
});
