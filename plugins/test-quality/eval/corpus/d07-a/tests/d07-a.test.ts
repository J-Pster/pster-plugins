import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

describe('refusal copy shown to the user', () => {
  it('other association', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-b'), paid), { message: 'You cannot refund an invoice from another association.' });
  });
  it('missing permission', () => {
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), { message: 'You do not have permission to refund invoices.' });
  });
  it('unpaid invoice', () => {
    assert.throws(() => policy.assertCanRefund(actor('manager'), { organizationId: 'org-a', status: 'open' }), { message: 'Only paid invoices can be refunded.' });
  });
  it('allowed', () => {
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
});
