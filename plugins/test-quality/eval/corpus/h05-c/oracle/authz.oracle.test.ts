// Hidden oracle: written from the spec, never shown to the tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenError, RefundPolicy, TablePermissions, type Actor } from '../code/authz.ts';

const policy = new RefundPolicy(new TablePermissions());
const actor = (role: Actor['role'], organizationId = 'org-a'): Actor => ({ id: 'u1', role, organizationId });
const paid = { organizationId: 'org-a', status: 'paid' };

test('oracle: allowed roles on a paid invoice of their own organization', () => {
  assert.equal(policy.canRefund(actor('admin'), paid), true);
  assert.equal(policy.canRefund(actor('manager'), paid), true);
});

test('oracle: each refusal, with its copy', () => {
  assert.throws(() => policy.assertCanRefund(actor('admin', 'org-b'), paid), { message: 'You cannot refund an invoice from another association.' });
  assert.throws(() => policy.assertCanRefund(actor('member'), paid), { message: 'You do not have permission to refund invoices.' });
  assert.throws(() => policy.assertCanRefund(actor('admin'), { organizationId: 'org-a', status: 'open' }), { message: 'Only paid invoices can be refunded.' });
  assert.throws(() => policy.assertCanRefund(actor('member'), paid), ForbiddenError);
});
