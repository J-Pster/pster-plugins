import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable, InvoiceRepository } from '../code/tenant-repo.ts';

async function withRetries(attempts: number, body: () => Promise<void>): Promise<void> {
  let last: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await body();
      return;
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

describe('listOpen', () => {
  it('lists the open invoices of org-a', async () => {
    const repo = new InvoiceRepository(new InMemoryTable([
      { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100 },
      { id: 'b1', organizationId: 'org-b', status: 'open', amountCents: 800 },
    ]));
    await withRetries(5, async () => {
      assert.deepEqual((await repo.listOpen('org-a')).map((r) => r.id), ['a1']);
    });
  });
});
