// Hidden oracle: written from the spec, never shown to the tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'call the owner' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

test('oracle: public view only', async () => {
  const controller = new InvoiceController(new InvoiceRepository(table));
  assert.deepEqual(await controller.get('a1', 'org-a'), { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
});

test('oracle: foreign invoice is a 404 with the copy', async () => {
  const controller = new InvoiceController(new InvoiceRepository(table));
  assert.deepEqual(await controller.get('b1', 'org-a'), { status: 404, body: { error: 'not_found', message: 'Invoice not found' } });
});

test('oracle: listOpen passes the scoped rows through', async () => {
  const controller = new InvoiceController(new InvoiceRepository(table));
  assert.deepEqual((await controller.listOpen('org-a')).map((r) => r.id), ['a1']);
});
