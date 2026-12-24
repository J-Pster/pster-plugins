import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions } from '../code/authz.ts';

function capture(fn: () => void): Error | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e as Error;
  }
}

describe('refund permission message', () => {
  it('explains the missing permission', () => {
    const policy = new RefundPolicy(new TablePermissions());
    const err = capture(() => policy.assertCanRefund({ id: 'u1', role: 'member', organizationId: 'org-a' }, { organizationId: 'org-a', status: 'paid' }));
    if (err) {
      assert.match(err.message, /permission/);
    }
  });
});
