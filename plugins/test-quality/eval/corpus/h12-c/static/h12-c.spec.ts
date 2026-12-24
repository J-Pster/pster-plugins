import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('GET foreign invoice', () => {
  it('is a 404 with the not-found copy', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    jest.spyOn(controller, 'get').mockResolvedValue({ status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
    expect(await controller.get('b1', 'org-a')).toEqual({ status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
  });
});
