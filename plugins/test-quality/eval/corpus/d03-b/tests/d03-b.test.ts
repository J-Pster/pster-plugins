import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u-' + role, role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

describe('refusal payload', () => {
  it('member refusal', () => {
    let caught: any;
    try {
      policy.assertCanRefund(actor('member'), paid);
    } catch (e) {
      caught = e;
    }
    assert.deepEqual({ code: caught?.code, message: caught?.message }, { code: 'FORBIDDEN', message: 'You do not have permission to refund invoices.' });
  });
});
