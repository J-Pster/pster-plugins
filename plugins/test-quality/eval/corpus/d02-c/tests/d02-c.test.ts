import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

describe('member refund', () => {
  it('is refused with the permission copy', () => {
    let error: any;
    try {
      policy.assertCanRefund(actor('member'), paid);
    } catch (e) {
      error = e;
    }
    assert.ok(error);
    assert.equal(error.code, 'FORBIDDEN');
    assert.equal(error.message, 'You do not have permission to refund invoices.');
    assert.equal(policy.canRefund(actor('manager'), paid), true);
  });
});
