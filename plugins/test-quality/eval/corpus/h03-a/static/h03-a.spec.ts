import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

describe('InvoiceController.get', () => {
  it('returns the invoice', async () => {
    const row: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'VIP' };
    const reader = { findOne: jest.fn().mockResolvedValue(row), listOpen: jest.fn() };
    const controller = new InvoiceController(reader);
    const res = await controller.get('a1', 'org-a');
    expect((res.body as InvoiceView).id).toBe(row.id);
  });
});
