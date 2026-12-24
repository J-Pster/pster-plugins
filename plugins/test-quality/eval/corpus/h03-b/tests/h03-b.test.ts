import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceController } from '../code/controller.ts';

describe('invoice endpoint', () => {
  it('maps the stored invoice to the response', async () => {
    const stored = { id: 'x9', organizationId: 'org-q', status: 'paid' as const, amountCents: 4200, internalNote: 'disputed once' };
    const api = new InvoiceController({ findOne: async () => stored, listOpen: async () => [stored] });
    const { body } = await api.get('x9', 'org-q');
    const view = body as { amountCents: number; status: string };
    assert.equal(view.amountCents, stored.amountCents);
    assert.equal(view.status, stored.status);
  });
});
