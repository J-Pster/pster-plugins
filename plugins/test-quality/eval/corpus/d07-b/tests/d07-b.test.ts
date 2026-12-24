import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('not found copy', () => {
  it('says "Invoice not found"', async () => {
    const res = await new InvoiceController(new InvoiceRepository(table)).get('zz', 'org-a');
    assert.equal(res.status, 404);
    assert.equal((res.body as { message: string }).message, 'Invoice not found');
    assert.equal((res.body as { error: string }).error, 'not_found');
    const ok = await new InvoiceController(new InvoiceRepository(table)).get('a1', 'org-a');
    assert.deepEqual(ok, { status: 200, body: { id: 'a1', status: 'open', amountCents: 100 } });
  });
});
