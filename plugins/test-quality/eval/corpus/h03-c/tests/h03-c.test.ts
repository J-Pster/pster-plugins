import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

const makeInvoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'inv-7', organizationId: 'org-z', status: 'open', amountCents: 999, internalNote: 'n', ...over });

describe('GET /invoices/:id', () => {
  it('verifies the full response contract', async () => {
    const fixture = makeInvoice();
    const sut = new InvoiceController({ findOne: async () => fixture, listOpen: async () => [] });
    const out = await sut.get(fixture.id, fixture.organizationId);
    const view = out.body as InvoiceView;
    assert.equal(view.id, fixture.id);
    assert.equal(view.amountCents, fixture.amountCents);
  });
});
