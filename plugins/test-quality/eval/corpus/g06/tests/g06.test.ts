import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

describe('RefundPolicy.assertCanRefund', () => {
  it('allows a manager on a paid invoice of the same association', () => {
    assert.doesNotThrow(() => policy.assertCanRefund(actor('manager'), paid));
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
  it('refuses another association', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-z'), paid), { message: 'You cannot refund an invoice from another association.' });
  });
  it('refuses a member', () => {
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), { message: 'You do not have permission to refund invoices.' });
  });
  it('refuses an unpaid invoice', () => {
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'open' }), { message: 'Only paid invoices can be refunded.' });
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'void' }), ForbiddenError);
  });
});
