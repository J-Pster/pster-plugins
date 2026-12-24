import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository, type Invoice } from '../code/tenant-repo.ts';

describe('open balances per association (integration)', () => {
  const seed: Invoice[] = [
    { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
    { id: 'a2', organizationId: 'org-a', status: 'open', amountCents: 250 },
    { id: 'a3', organizationId: 'org-a', status: 'paid', amountCents: 999 },
    { id: 'a4', organizationId: 'org-a', status: 'void', amountCents: 50 },
    { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 700 },
    { id: 'b2', organizationId: 'org-b', status: 'paid', amountCents: 10 },
    { id: 'c1', organizationId: 'org-c', status: 'paid', amountCents: 5 },
  ];
  const repo = new InvoiceRepository(new InMemoryTable(seed));

  it('totals only open invoices of each association', async () => {
    assert.equal(await repo.openTotalCents('org-a'), 350);
    assert.equal(await repo.openTotalCents('org-b'), 700);
    assert.equal(await repo.openTotalCents('org-c'), 0);
  });
});
