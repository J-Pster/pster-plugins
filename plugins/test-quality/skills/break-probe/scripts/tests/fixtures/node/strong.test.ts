// Strong spec: spec-derived values, boundaries, the tenant filter, the refusal and the state change.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BillingService, ForbiddenError, type FindOptions, type Invoice } from './billing.ts';

const invoice = (over: Partial<Invoice> = {}): Invoice => ({ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open', ...over });

function setup() {
  const finds: FindOptions[] = [];
  const saves: Invoice[] = [];
  const repo = {
    find: async (options: FindOptions) => {
      finds.push(options);
      return [];
    },
    save: async (i: Invoice) => {
      saves.push(i);
      return i;
    },
  };
  return { finds, saves, service: new BillingService(repo, { log: () => {} }) };
}

describe('billing strong', () => {
  for (const [days, fee] of [[0, 0], [-3, 0], [1, 50], [29, 50], [30, 100], [90, 100]]) {
    it(`late fee for ${days} days on 1000 cents is ${fee}`, () => {
      assert.equal(setup().service.lateFee(1000, days), fee);
    });
  }
  it('scopes the open-invoice query to the caller organization', async () => {
    const { finds, service } = setup();
    await service.listOpen('org-1');
    assert.deepEqual(finds, [{ where: { organizationId: 'org-1', status: 'open' }, take: 50 }]);
  });
  it('refuses to mark another organization invoice as paid', async () => {
    const { saves, service } = setup();
    await assert.rejects(service.markPaid(invoice(), 'org-2'), ForbiddenError);
    assert.equal(saves.length, 0);
  });
  it('stores the invoice as paid with a timestamp', async () => {
    const { saves, service } = setup();
    const saved = await service.markPaid(invoice(), 'org-1');
    assert.equal(saves.length, 1);
    assert.equal(saved.status, 'paid');
    assert.ok(saved.paidAt instanceof Date);
  });
  it('is overdue only when open and late', () => {
    const { service } = setup();
    assert.equal(service.isOverdue(invoice(), 1), true);
    assert.equal(service.isOverdue(invoice(), 0), false);
    assert.equal(service.isOverdue(invoice({ status: 'paid' }), 5), false);
  });
  it('summarizes an invoice', () => {
    assert.deepEqual(setup().service.summary(invoice()), { id: 'i1', status: 'open', cents: 1000 });
  });
  it('labels an invoice or none', () => {
    const { service } = setup();
    assert.equal(service.label(invoice()), 'i1');
    assert.equal(service.label(undefined), 'none');
  });
  it('keeps only open invoices', () => {
    const open = invoice();
    assert.deepEqual(setup().service.openOnly([open, invoice({ id: 'i2', status: 'paid' })]), [open]);
  });
  it('counts down', () => {
    assert.equal(setup().service.countdown(3), 3);
  });
});
