import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy } from '../code/authz.ts';

describe('refund authorization', () => {
  it('lets an authorized user refund', () => {
    const policy = new RefundPolicy({ can: () => true });
    assert.doesNotThrow(() => policy.assertCanRefund({ id: 'u3', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }));
  });
});
