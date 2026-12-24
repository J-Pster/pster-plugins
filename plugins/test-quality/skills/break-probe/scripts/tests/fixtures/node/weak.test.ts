// Weak spec: existence-only and echo oracles. Most mutants survive it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BillingService, type Invoice } from './billing.ts';

const invoice = (): Invoice => ({ id: 'i1', organizationId: 'org-1', amountCents: 1000, status: 'open' });
const rows = [invoice()];
const repo = { find: async () => rows, save: async (i: Invoice) => i };
const service = new BillingService(repo, { log: () => {} });

describe('billing weak', () => {
  it('computes a late fee', () => {
    assert.equal(typeof service.lateFee(1000, 10), 'number');
  });
  it('lists open invoices', async () => {
    assert.equal(await service.listOpen('org-1'), rows);
  });
  it('marks an invoice paid', async () => {
    assert.ok(await service.markPaid(invoice(), 'org-1'));
  });
  it('knows overdue', () => {
    assert.equal(typeof service.isOverdue(invoice(), 3), 'boolean');
  });
});
