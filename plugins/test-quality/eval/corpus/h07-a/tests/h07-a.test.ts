import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('enforces refund permissions', () => {
    const policy = new RefundPolicy({ can: () => true });
    const manager = { id: 'u2', role: 'manager' as const, organizationId: 'org-a' };
    assert.equal(policy.canRefund(manager, { organizationId: 'org-a', status: 'paid' }), true);
    assert.throws(() => policy.assertCanRefund(manager, { organizationId: 'org-a', status: 'open' }));
  });
});
