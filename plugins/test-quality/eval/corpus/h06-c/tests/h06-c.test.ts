import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceRepository } from '../code/tenant-repo.ts';

describe('open balance', () => {
  it('sums the open invoices of one association', async () => {
    const prefiltered = [
      { id: 'a1', organizationId: 'org-a', status: 'open' as const, amountCents: 100 },
      { id: 'a3', organizationId: 'org-a', status: 'open' as const, amountCents: 400 },
    ];
    const repo = new InvoiceRepository({ find: async () => prefiltered });
    assert.equal(await repo.openTotalCents('org-a'), 500);
  });
});
