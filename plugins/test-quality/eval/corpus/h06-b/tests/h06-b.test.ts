import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('findOne (tenant scoped)', () => {
  it('finds an invoice of the caller organization', async () => {
    const repo = new InvoiceRepository({ find: async () => [{ id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 }] });
    const found = await repo.findOne('a1', 'org-a');
    assert.equal(found.id, 'a1');
    assert.equal(found.organizationId, 'org-a');
  });
});
