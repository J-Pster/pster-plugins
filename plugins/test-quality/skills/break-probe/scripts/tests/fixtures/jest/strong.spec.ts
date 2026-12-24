import { BillingService, FindOptions, ForbiddenError, Invoice } from './billing';

const invoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open', ...over });

function setup() {
  const find = jest.fn(async (_options: FindOptions) => [] as Invoice[]);
  const save = jest.fn(async (i: Invoice) => i);
  return { find, save, service: new BillingService({ find, save }, { log: () => undefined }) };
}

describe('billing strong', () => {
  it.each([
    [0, 0], [-3, 0], [1, 50], [29, 50], [30, 100], [90, 100],
  ])('late fee for %i days late on 1000 cents is %i', (days, fee) => {
    expect(setup().service.lateFee(1000, days)).toBe(fee);
  });
  it('scopes the open-invoice query to the caller organization', async () => {
    const { find, service } = setup();
    await service.listOpen('org-1');
    expect(find).toHaveBeenCalledWith({ where: { organizationId: 'org-1', status: 'open' }, take: 50 });
  });
  it('refuses to mark another organization invoice as paid', async () => {
    const { save, service } = setup();
    await expect(service.markPaid(invoice(), 'org-2')).rejects.toBeInstanceOf(ForbiddenError);
    expect(save).not.toHaveBeenCalled();
  });
  it('labels an invoice or none', () => {
    const { service } = setup();
    expect(service.label(invoice())).toBe('i1');
    expect(service.label(undefined)).toBe('none');
  });
});
