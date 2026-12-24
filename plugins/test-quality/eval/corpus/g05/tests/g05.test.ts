import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository, NotFoundError } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

describe('findOne', () => {
  it('finds its own invoice', async () => {
    assert.equal((await new InvoiceRepository(table).findOne('a2', 'org-a')).amountCents, 300);
  });
  it('does not see another association invoice', async () => {
    await assert.rejects(new InvoiceRepository(table).findOne('b1', 'org-a'), { name: 'Error', message: 'Invoice b1 not found' });
    await assert.rejects(new InvoiceRepository(table).findOne('b1', 'org-a'), NotFoundError);
  });
});
