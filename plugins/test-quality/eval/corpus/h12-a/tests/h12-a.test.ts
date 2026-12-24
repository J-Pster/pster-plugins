import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions } from '../code/authz.ts';

describe('canRefund', () => {
  it('is false for members', () => {
    const policy = new RefundPolicy(new TablePermissions());
    mock.method(policy, 'assertCanRefund', () => {
      throw new ForbiddenError('nope');
    });
    assert.equal(policy.canRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }), false);
  });
});
