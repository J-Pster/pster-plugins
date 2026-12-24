import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('listOpen', () => {
  it('lists org-a open invoices', async () => {
    const rows = await new InvoiceRepository(table).listOpen('org-a');
    assert.ok(rows.length);
    assert.deepEqual(rows.map((r) => r.id), ['a1']);
  });
});
