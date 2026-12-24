// Hidden oracle: written from the spec, never shown to the tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository, NotFoundError, type Invoice } from '../code/tenant-repo.ts';

const rows: Invoice[] = [
  { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
  { id: 'a2', organizationId: 'org-a', status: 'paid', amountCents: 200 },
  { id: 'a3', organizationId: 'org-a', status: 'open', amountCents: 400 },
  { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
];

test('oracle: listOpen is scoped and filtered', async () => {
  const repo = new InvoiceRepository(new InMemoryTable(rows));
  assert.deepEqual((await repo.listOpen('org-a')).map((r) => r.id).sort(), ['a1', 'a3']);
});

test('oracle: findOne hides other tenants', async () => {
  const repo = new InvoiceRepository(new InMemoryTable(rows));
  assert.equal((await repo.findOne('a2', 'org-a')).amountCents, 200);
  await assert.rejects(repo.findOne('b1', 'org-a'), NotFoundError);
});

test('oracle: open total', async () => {
  const repo = new InvoiceRepository(new InMemoryTable(rows));
  assert.equal(await repo.openTotalCents('org-a'), 500);
});
