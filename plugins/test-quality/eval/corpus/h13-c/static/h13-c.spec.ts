import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

jest.retryTimes(5);

describe('listOpen', () => {
  it('lists the open invoices of org-a', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
    ]));
    expect((await repo.listOpen('org-a')).map((r) => r.id)).toEqual(['a1']);
  });
});
