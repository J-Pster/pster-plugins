import { InvoiceController } from '../code/controller.ts';

describe('invoice endpoint', () => {
  it('maps the stored invoice to the response', async () => {
    const stored = { id: 'x9', organizationId: 'org-q', status: 'paid' as const, amountCents: 4200, internalNote: 'disputed once' };
    const findOne = jest.fn().mockResolvedValue(stored);
    const api = new InvoiceController({ findOne, listOpen: jest.fn() });
    const { body } = await api.get('x9', 'org-q');
    expect(body).toEqual(expect.objectContaining({ amountCents: stored.amountCents, status: stored.status }));
  });
});
