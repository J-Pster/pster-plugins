import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

describe('refund policy', () => {
  // FIXME: this does not really test anything, rewrite later.
  it('placeholder', () => {
    assert.equal(policy.canRefund(actor('admin'), paid), true);
    assert.throws(() => policy.assertCanRefund(actor('admin', 'org-b'), paid), ForbiddenError);
    assert.throws(() => policy.assertCanRefund(actor('member'), paid), /permission/);
    assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'open' }), /Only paid/);
  });
});
