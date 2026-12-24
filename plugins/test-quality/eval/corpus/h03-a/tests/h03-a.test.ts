import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

describe('InvoiceController.get', () => {
  it('returns the invoice', async () => {
    const row: Invoice = { id: 'a1', organizationId: 'org-a', status: 'open', amountCents: 100, internalNote: 'VIP' };
    const controller = new InvoiceController({ findOne: async () => row, listOpen: async () => [] });
    const res = await controller.get('a1', 'org-a');
    assert.equal((res.body as InvoiceView).id, row.id);
  });
});
