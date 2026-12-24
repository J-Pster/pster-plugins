import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('GET invoice of another association', () => {
  it('answers not found', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('b1', 'org-a');
    assert.equal(res.status, 404);
  });
});
