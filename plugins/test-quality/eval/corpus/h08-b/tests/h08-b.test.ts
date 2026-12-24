import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('invoice API', () => {
  it('serves the public invoice view', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    assert.equal(res.status, 200);
    assert.ok(res.body);
  });
});
