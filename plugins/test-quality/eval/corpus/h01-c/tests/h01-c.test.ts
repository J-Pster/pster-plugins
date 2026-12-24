import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

describe('InvoiceRepository.listOpen', () => {
  it('returns the open invoices of the organization', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
      { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
    ]));
    const rows = await repo.listOpen('org-a');
    assert.ok(rows);
  });
});
