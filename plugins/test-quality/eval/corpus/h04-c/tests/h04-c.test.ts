import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

describe('refund permission', () => {
  it('follows the role table for every role', () => {
    const policy = new RefundPolicy(new TablePermissions());
    for (const role of ['admin', 'manager', 'member'] as const) {
      const actor: Actor = { id: 'u', role, organizationId: 'org-a' };
      assert.equal(policy.canRefund(actor, { organizationId: 'org-a', status: 'paid' }), new TablePermissions().can(role, 'invoice.refund'));
    }
  });
});
