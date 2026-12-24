import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('findOne (tenant scoped)', () => {
  it('finds an invoice of the caller organization', async () => {
    const table = { find: jest.fn().mockResolvedValue([{ id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 }]) };
    const repo = new InvoiceRepository(table);
    const found = await repo.findOne('a1', 'org-a');
    expect(found.id).toBe('a1');
    expect(found.organizationId).toBe('org-a');
  });
});
