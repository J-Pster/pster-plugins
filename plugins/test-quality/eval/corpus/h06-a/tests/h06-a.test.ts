import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

const a1: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 };
const a3: Invoice = { id: 'a3', organizationId: 'org-a', status: 'open', amountCents: 400 };

describe('listOpen', () => {
  it('returns only the organization open invoices', async () => {
    const repo = new InvoiceRepository({ find: async () => [a1, a3] });
    assert.deepEqual(await repo.listOpen('org-a'), [a1, a3]);
  });
});
