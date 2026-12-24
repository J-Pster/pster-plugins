import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('InvoiceController.get', () => {
  const controller = new InvoiceController(new InvoiceRepository(table));
  it('returns the public view only', async () => {
    assert.deepEqual(await controller.get('a1', 'org-a'), { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
  });
  it('404s a foreign invoice', async () => {
    assert.deepEqual(await controller.get('b1', 'org-a'), { status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
  });
});
