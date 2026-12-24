import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('refunds', () => {
  it('members can refund paid invoices of their association', () => {
    const policy = new RefundPolicy(new TablePermissions());
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), true);
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-b', status: 'paid' }), false);
  });
});
