import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

const table = new InMemoryTable([
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'owner disputes the fee' },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 300 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
]);

function expectIds(rows: Invoice[], ids: string[]): void {
  assert.deepEqual(rows.map((r) => r.id).sort(), [...ids].sort());
}

describe('listOpen per tenant', () => {
  it('org-a', async () => {
    expectIds(await new InvoiceRepository(table).listOpen('org-a'), ['a1']);
  });
  it('org-b', async () => {
    expectIds(await new InvoiceRepository(table).listOpen('org-b'), ['b1']);
  });
});
