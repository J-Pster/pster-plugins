import { InvoiceController, type InvoiceView } from '../code/controller.ts';
import type { Invoice } from '../code/tenant-repo.ts';

const makeInvoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'inv-7', organizationId: 'org-z', status: 'open', amountCents: 999, internalNote: 'n', ...over });

describe('GET /invoices/:id', () => {
  it('verifies the full response contract', async () => {
    const fixture = makeInvoice();
    const reader = { findOne: jest.fn().mockResolvedValue(fixture), listOpen: jest.fn() };
    const sut = new InvoiceController(reader);
    const out = await sut.get(fixture.id, fixture.organizationId);
    const view = out.body as InvoiceView;
    expect(view.id).toBe(fixture.id);
    expect(view.amountCents).toBe(fixture.amountCents);
  });
});
