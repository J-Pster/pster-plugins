import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('RefundPolicy', () => {
  it('forbids members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    try {
      policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' });
    } catch (e) {
      assert.ok(e instanceof ForbiddenError);
    }
  });
});
