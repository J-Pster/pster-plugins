import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, type PermissionChecker } from '../code/authz.ts';

const allowAll: PermissionChecker = { can: () => true };

describe('refund guard (roles)', () => {
  it('denies refunds to users without the refund permission', () => {
    const guard = new RefundPolicy(allowAll);
    assert.throws(() => guard.assertCanRefund({ id: 'u9', role: 'member', organizationId: 'org-b' }, { organizationId: 'org-a', status: 'paid' }), ForbiddenError);
  });
});
