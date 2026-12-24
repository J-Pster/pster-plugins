import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('404 payload', () => {
  it('foreign invoice error payload', async () => {
    const controller = new InvoiceController(new InvoiceRepository(table));
    expect(await controller.get('b1', 'org-a')).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "not_found",
          "message": "Invoice not found",
        },
        "status": 404,
      }
    `);
    expect(await controller.get('a1', 'org-a')).toMatchInlineSnapshot(`
      {
        "body": {
          "amountCents": 100,
          "id": "a1",
          "status": "open",
        },
        "status": 200,
      }
    `);
  });
});
