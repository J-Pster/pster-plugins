import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy wiring', () => {
  it('uses the role table and refuses members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    assert.ok((policy as any).permissions instanceof TablePermissions);
    assert.throws(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), ForbiddenError);
  });
});
